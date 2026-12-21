const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {jsPDF}=require('jspdf'),autoTable=require('jspdf-autotable').autoTable;
const {configurationQuotes, swapColumnHeaders}=require('../web/document-items');
const upnQr=require('./upn-qr');
const folders={invoice:'Izdani računi',proforma:'Predračuni',offer:'Ponudbe',advance:'Avansni računi',credit:'Dobropisi',internal:'Obračuni'};
const labels={invoice:'RAČUN',proforma:'PREDRAČUN',offer:'PONUDBA',advance:'AVANSNI RAČUN',credit:'DOBROPIS',internal:'OBRAČUN'};
const safe=s=>String(s||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,100);
function pdfLineNet(i){const net=Math.round(Number(i.qty)*Number(i.price)*(1-Number(i.discount||0)/100)*100)/100;return Number.isFinite(net)?net:0;}
function pdfBody(d,sign,eur){
  const body=[], items=d.items||[];
  let title='', bucket=[], started=false, zap=0;
  const flush=()=>{
    if(title) body.push([{content:title, colSpan:7, styles:{fontStyle:'normal', fillColor:[238,243,248], textColor:[15,23,42]}}]);
    bucket.forEach(i=>{
      zap+=1;
      const titleText=i.name||i.desc||i.title||'';
      const name=zap+'. '+titleText;
      const extra=typeof i.description==='string'?i.description:(i.detail||'');
      body.push([name, i.qty, i.uom, eur(i.price), i.discount?i.discount+' %':'', (i.vat??'')+' %', eur(sign*pdfLineNet(i))]);
      if(extra && extra!==titleText) body.push([{content:extra, styles:{textColor:[100,116,139], fontSize:7}},'','','','','','']);
    });
    if(title) body.push([{content:'Vsota sklopa', colSpan:6, styles:{fontSize:8, textColor:[71,85,105]}}, eur(sign*bucket.reduce((sum,i)=>sum+pdfLineNet(i),0))]);
    bucket=[];
  };
  for(const item of items){
    if(item?.type==='section'){if(started) flush(); title=item.name||item.desc||'Sklop'; started=true; continue;}
    started=true; bucket.push(item);
  }
  flush();
  return body;
}
function legacyDocumentPdf(d,font,logo){const sign=d.type==='credit'?-1:1;const s=d.settingsSnapshot||{},doc=new jsPDF({unit:'mm',format:'a4',compress:true});loadReportFont(doc,font);const eur=n=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(n)||0)+' EUR';doc.setTextColor(36,63,100);doc.setFontSize(23);doc.text('HOUSETECH',12,19);doc.setTextColor(30);doc.setFontSize(9);doc.setFontSize(8);doc.text(['Dobrodošli v prihodnosti,','Dobrodošli v HOUSETECH'],12,25);if(logo)doc.addImage(logo,'PNG',84,12,21,21);doc.setFontSize(9);doc.text([s.companyName||'HOUSETECH',s.address||'',s.post||'',s.companyVat||'',s.email||''].filter(Boolean),12,37);doc.setTextColor(110);doc.setFontSize(20);doc.text(labels[d.type]||'DOKUMENT',198,19,{align:'right'});doc.setFontSize(11);doc.text(d.no||'',198,27,{align:'right'});doc.setTextColor(25);doc.setFontSize(10);doc.text(doc.splitTextToSize([d.customer?.name,d.customer?.address,d.customer?.post,d.customer?.vatId].filter(Boolean).join('\n'),105),12,63);doc.setFontSize(9);doc.text(['Datum: '+(d.date||''),'Zapadlost: '+(d.dueDate||''),'TRR: '+(s.iban||''),'Projekt: '+(d.project||'')],198,63,{align:'right'});
 autoTable(doc,{startY:98,margin:{top:18,bottom:22,left:12,right:12},head:[['Opis','Količina','EM','Cena/enoto','Popust','DDV','Vrednost']],body:pdfBody(d,sign,eur),styles:{font:'Report',fontStyle:'normal',fontSize:8,overflow:'linebreak'},headStyles:{fillColor:[36,63,100],fontStyle:'normal'},columnStyles:{0:{cellWidth:70}},rowPageBreak:'avoid'});
 let y=doc.lastAutoTable.finalY+10;if(y>245){doc.addPage();y=20;}doc.setFontSize(10);doc.text(['Osnova: '+eur(sign*Number(d.totals?.net)),'DDV: '+eur(sign*Number(d.totals?.vat)),'SKUPAJ: '+eur(sign*Number(d.totals?.gross))],198,y,{align:'right'});y+=22;const notes=[d.ddvClause,d.notes,s.note].filter(Boolean).join('\n');if(notes){const lines=doc.splitTextToSize(notes,185);for(const line of lines){if(y>275){doc.addPage();y=20;}doc.setFontSize(8);doc.text(line,12,y);y+=4;}}for(let n=1;n<=doc.getNumberOfPages();n++){doc.setPage(n);doc.setFontSize(8);doc.setTextColor(110);doc.text((s.email||'')+' | '+(s.footer||'Hvala za sodelovanje.'),12,287);doc.text(n+' / '+doc.getNumberOfPages(),198,287,{align:'right'});}return doc;
}
const pdfDefaults={
  pdfWordmark:'HOUSETECH',
  pdfSlogan:'Dobrodošli v prihodnosti,\nDobrodošli v HOUSETECH',
  pdfEstimateNote:'Predračun temelji na oceni stroškov materiala in dela, pripravljenih na podlagi trenutnih informacij o projektu. Končni obračun bo narejen na podlagi dejansko opravljenega obsega dela, dejanske porabe materiala in veljavnih cen v času izvedbe. V primeru večjih odstopanj v obsegu dela ali ceni materiala bo stranka o tem predhodno obveščena. Predračun velja kot okvirni dokument in ne predstavlja končne obveznosti.',
  pdfReservationNote:'Pogoj za rezervacijo naročila je 100% nakazilo na naš poslovni/trr račun TRR: {iban}, zagotavljamo, da bomo ta denar namenili za zagon del in nakup materiala. Prosimo, da nam posredujete potrdilo o izvršenem plačilu.',
  pdfPaymentTerm:'Rok plačila skupnega zneska v {days} delovnih dni.',
  pdfLatePercent:'0',
  pdfQuestions:'Če imate kakršna koli vprašanja glede tega računa, se obrnite na\n({email})',
  pdfVatStandard:'DDV obračunan po splošni stopnji v skladu s 41. členom ZDDV-1.',
  pdfVatReduced:'DDV po nižji stopnji 9,5 % po 41. členu ZDDV-1 in Prilogi I.',
  pdfVatReverse:'Po 76.a členu ZDDV-1 se DDV ne obračuna – obrnjena davčna obveznost.',
  footer:'ZAHVALJUJEMO SE VAM ZA SODELOVANJE'
};
const classicTitles={invoice:'RAČUN',proforma:'PREDRAČUN',offer:'PONUDBA',advance:'AVANSNI RAČUN',credit:'DOBROPIS'};
const classicNumbers={invoice:'ŠT. RAČUNA:',proforma:'ŠT. PREDRAČUNA:',offer:'ŠT. PONUDBE:',advance:'ŠT. AVANSNEGA RAČUNA:',credit:'ŠT. DOBROPISA:'};
const slMonths=['januar','februar','marec','april','maj','junij','julij','avgust','september','oktober','november','december'];
let classicFontCache=null;
function pdfSetting(settings, key){
  const value=settings&&settings[key];
  if(value==null||String(value).trim()==='') return pdfDefaults[key]||'';
  return value;
}
function fillTemplate(text, map){return String(text||'').replace(/\{(\w+)\}/g,(_,key)=>map[key]==null?'':String(map[key]));}
function approvedPaymentTerm(text){
  return String(text||'').replace(/\s*Pridržujemo si pravico, da zapadlim računom dodamo strošek storitve, ki znaša\s*[^.]*%\s*na mesec\.?/g,'').trim();
}
function slNumber(value){
  const rounded=Math.round((Number(value)||0)*100)/100;
  const negative=rounded<0;
  const [whole,frac]=Math.abs(rounded).toFixed(2).split('.');
  return (negative?'-':'')+whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+frac;
}
function eurClassic(value){return slNumber(value)+' €';}
function unitPrice(value){
  return new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:8}).format(value)+' €';
}
function pctClassic(value){return slNumber(value)+'%';}
function longDate(iso){
  const match=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(!match) return String(iso||'');
  return Number(match[3])+'. '+slMonths[Number(match[2])-1]+' '+match[1];
}
function shortDate(iso){
  const match=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match?match[3]+'.'+match[2]+'.'+match[1]:'';
}
function serviceText(record){
  const from=record.serviceDate||record.serviceRange?.from||'';
  const to=record.serviceRange?.to||'';
  if(from&&to&&to!==from) return shortDate(from)+' - '+shortDate(to);
  return shortDate(from);
}
// The P series gets a separate suffix from the invoice and advance series.
// Freeze the requested amount only on new or deliberately revised proformas.
function prepareProforma(record){
  const number=/^P(\d+)\/(\d{4})$/.exec(record.no);
  if(!number)throw Error('Neveljavna številka predračuna.');
  if(!['paymentReference','sklic','reference','upnReference'].some(k=>Object.hasOwn(record,k))){
    record.paymentReference='SI00 '+Number(number[1])+'-'+number[2]+'-1';
  }
  const calc=require('../web/finance-calc');
  const percent=calc.validAdvancePercent(record.advancePercent);
  const gross=record.totals.gross;
  const amount=percent==null?gross:calc.advanceShare(gross,percent);
  record.proformaPayment={percent,amount};
}
function paymentReference(record){
  const explicit=String(record&&(record.paymentReference||record.sklic||record.reference||record.upnReference)||'').trim();
  if(explicit) return upnQr.isValidReference(explicit)?explicit:'';
  return upnQr.si00Reference(record);
}
let bundledFont;
function loadReportFont(doc, data){
  // The bundled family has only one face. An unregistered style silently
  // switches jsPDF to Times, which cannot encode all Slovenian characters.
  if(!data){
    bundledFont??=fs.readFileSync(path.join(__dirname,'../web/vendor/fonts/DejaVuSans.ttf')).toString('base64');
    data=bundledFont;
  }
  doc.addFileToVFS('DejaVuSans.ttf',data);
  doc.addFont('DejaVuSans.ttf','Report','normal');
  doc.setFont('Report','normal');
  return 'Report';
}
function useClassicFont(doc, name, style){
  doc.setFont(name, name==='Report'?'normal':style);
}
function loadClassicFont(doc, fallback){
  if(classicFontCache===null){
    const dir='/usr/share/fonts/truetype/liberation/';
    const files={normal:'LiberationSans-Regular.ttf',bold:'LiberationSans-Bold.ttf',italic:'LiberationSans-Italic.ttf',bolditalic:'LiberationSans-BoldItalic.ttf'};
    const loaded={};
    let ok=true;
    for(const [style,file] of Object.entries(files)){
      const full=path.join(dir,file);
      if(!fs.existsSync(full)){ok=false;break;}
      loaded[style]={file,data:fs.readFileSync(full).toString('base64')};
    }
    classicFontCache=ok?loaded:false;
  }
  if(classicFontCache){
    for(const [style,font] of Object.entries(classicFontCache)){
      doc.addFileToVFS(font.file, font.data);
      doc.addFont(font.file, 'Classic', style);
    }
    doc.setFont('Classic','normal');
    return 'Classic';
  }
  return loadReportFont(doc,fallback);
}
function imagePixels(data, mime){
  const buf=Buffer.from(data,'base64');
  if(/png/i.test(mime)&&buf.length>=24&&buf.toString('ascii',1,4)==='PNG') return {width:buf.readUInt32BE(16), height:buf.readUInt32BE(20)};
  if(!/jpe?g/i.test(mime)) return null;
  let i=2;
  while(i<buf.length-8){
    if(buf[i]!==0xFF){i++;continue;}
    const marker=buf[i+1];
    if(marker>=0xC0&&marker<=0xC3) return {height:buf.readUInt16BE(i+5), width:buf.readUInt16BE(i+7)};
    const len=buf.readUInt16BE(i+2);
    if(!len) break;
    i+=2+len;
  }
  return null;
}
function drawLogo(doc, dataUrl){
  const match=String(dataUrl||'').match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i);
  if(!match) return false;
  const data=match[2].replace(/\s/g,'');
  if(!data||data.length>Math.ceil(500*1024*4/3)) return false;
  const boxW=20.2, boxH=18.4, boxX=55.5, boxY=12.7;
  let w=boxW, h=boxH, x=boxX, y=boxY;
  const px=imagePixels(data, match[1]);
  if(px&&px.width>0&&px.height>0){
    const aspect=px.width/px.height;
    w=boxW; h=w/aspect;
    if(h>boxH){h=boxH; w=h*aspect;}
    x=boxX+(boxW-w)/2; y=boxY+(boxH-h)/2;
  }
  try{doc.addImage(data, /png/i.test(match[1])?'PNG':'JPEG', x, y, w, h);return true;}catch(e){return false;}
}
function ownerLine(settings){
  if(settings.pdfOwnerLine) return settings.pdfOwnerLine;
  const name=String(settings.companyName||'');
  const short=name.includes(' - ')?name.split(' - ')[0]:name;
  return short?short.replace(/,?\s*$/, '')+',':'';
}
function classicHeader(doc, record, settings, fontName){
  const type=record.type||'invoice';
  useClassicFont(doc, fontName, 'bold');
  doc.setFontSize(6);doc.setTextColor(64,64,64);
  doc.text(ownerLine(settings), 17.2, 14.7);
  doc.setFontSize(15);
  doc.text(String(pdfSetting(settings,'pdfWordmark')), 17.2, 21.5);
  drawLogo(doc, settings.logoDataUrl);
  useClassicFont(doc, fontName, 'bolditalic');
  doc.setFontSize(7.7);doc.setTextColor(89,89,89);
  String(pdfSetting(settings,'pdfSlogan')).split(/\n/).slice(0,2).forEach((line,index)=>doc.text(line, 17.2, 26.8+index*3.1));
  useClassicFont(doc, fontName, 'normal');
  doc.setTextColor(0,0,0);
  doc.text(settings.address||'', 17.2, 34.2);
  doc.text(settings.post||'', 17.2, 37.4);
  let leftY=40.6;
  if(type==='invoice'&&settings.phone){doc.text('tel.: '+settings.phone, 17.2, leftY);leftY+=3.3;}
  if(settings.website){doc.text(String(settings.website).replace(/^https?:\/\//,''), 17.2, leftY);leftY+=3.3;}
  useClassicFont(doc, fontName, 'normal');
  doc.setFontSize(18.5);doc.setTextColor(128,128,128);
  doc.text(classicTitles[type]||'DOKUMENT', 195.5, 23, {align:'right'});
  doc.setFontSize(7.7);doc.setTextColor(0,0,0);
  let y=31.3;
  const meta=(label, value)=>{
    useClassicFont(doc, fontName, 'bold');
    doc.text(label, 121.6, y);
    useClassicFont(doc, fontName, 'normal');
    doc.text(String(value||''), 168.5, y);
    y+=3.6;
  };
  meta('DATUM:', longDate(record.date));
  if(type==='offer'||type==='proforma') meta('Ponudba velja do:', shortDate(record.dueDate));
  const service=serviceText(record);
  if((type==='invoice'||type==='credit')&&service) meta('Datum opr. storitve:', service);
  if(type==='advance'&&record.paidDate) meta('Prejeto plačilo:', shortDate(record.paidDate));
  meta(classicNumbers[type]||'ŠT.:', record.no||'');
  if(type==='credit'&&record.originalDocNumber)meta('Izvirni račun',record.originalDocNumber);
  useClassicFont(doc, fontName, 'normal');
  doc.text('ID št. za DDV: '+(settings.companyVat||''), 121.6, y);y+=3.8;
  doc.text('Matična številka: '+(settings.companyReg||''), 121.6, y);y+=3.8;
  useClassicFont(doc, fontName, 'bold');
  doc.text('TRR: '+(settings.iban||''), 121.6, y);y+=4.2;
  const top=Math.max(leftY+4, 47);
  useClassicFont(doc, fontName, 'bold');
  doc.text('PREJEMNIK RAČUNA:', 17.2, top);
  useClassicFont(doc, fontName, 'normal');
  const customer=record.customer||{};
  const lines=[customer.name, customer.address, customer.post].filter(Boolean);
  if(record.propertyAddress) lines.push('Objekt: '+record.propertyAddress);
  else if(record.project) lines.push('Objekt: '+record.project);
  if(customer.vatId) lines.push('ID št. za DDV: '+customer.vatId);
  if(customer.vatStatus==='regular-si'||customer.vatPayer) lines.push('Kupec JE zavezanec za DDV');
  else if(customer.vatStatus&&customer.vatStatus!=='unverified') lines.push('Kupec NI zavezanec za DDV');
  let lineY=top+4;
  lines.forEach(line=>{doc.text(String(line), 17.2, lineY);lineY+=3.4;});
  return Math.max(y, lineY)+3;
}
function classicRows(record, sign){
  const body=[];
  const items=(record.items||[]).filter(item=>item&&!item.advanceDeduction);
  let title='', bucket=[], started=false;
  const flush=()=>{
    if(title) body.push([{content:title, colSpan:7, styles:{fontStyle:'bold', halign:'left', fillColor:[205,224,237], textColor:[0,0,0]}}]);
    let beforeSum=0;
    bucket.forEach(item=>{
      const name=item.name||item.desc||item.title||'';
      const detail=typeof item.description==='string'?item.description:(item.detail||'');
      const qty=Number(item.qty)||0;
      const price=Number(item.price)||0;
      const before=sign*require('../web/finance-calc').lineNetCents({...item,discount:0})/100;
      beforeSum+=before;
      const label=record.billingMode==='summary'&&item.sourceSettlementRowIds
        ?[{content:name,colSpan:2}]:[name,detail&&detail!==name?detail:''];
      body.push([...label,slNumber(qty),item.uom||'',unitPrice(price),Number(item.discount)?pctClassic(item.discount):'',eurClassic(before)]);
    });
    if(title) body.push([{content:'Vsota sklopa', colSpan:6, styles:{fontStyle:'bold', halign:'left', fillColor:[205,224,237], textColor:[0,0,0]}}, {content:eurClassic(beforeSum), styles:{halign:'right', fontStyle:'bold', fillColor:[205,224,237], textColor:[0,0,0]}}]);
    bucket=[];
  };
  for(const item of items){
    if(item?.type==='section'){if(started) flush(); title=item.name||item.desc||'Sklop'; started=true; continue;}
    started=true; bucket.push(item);
  }
  flush();
  return body;
}
function isReverse(record){
  return record.vatMode==='reverse'||Number(record.totals?.reverseChargeVat)>0||(record.totals?.vatBreakdown||[]).some(row=>row.reverseCharge);
}
function drawTotals(doc, fontName, y, rows){
  const boxX=167.9, boxW=28.6;
  let top=y;
  rows.forEach(row=>{
    useClassicFont(doc,fontName,row.labelBold?'bold':'normal');doc.setFontSize(7.7);
    const label=doc.splitTextToSize(row.label, 130);
    const rowH=Math.max(6.4,label.length*3.1+2);
    if(top+rowH>278){doc.addPage();top=16;}
    doc.setDrawColor(0);doc.setLineWidth(0.2);
    doc.setFillColor(...(row.fill?[217,217,217]:[255,255,255]));
    doc.rect(boxX, top, boxW, rowH, 'FD');
    useClassicFont(doc, fontName, row.bold?'bold':'normal');
    doc.setFontSize(7.7);
    doc.setTextColor(...(row.dark?[63,63,63]:[0,0,0]));
    doc.text(row.value, boxX+boxW-1.2, top+4.3, {align:'right'});
    useClassicFont(doc, fontName, row.labelBold?'bold':'normal');
    doc.setTextColor(0,0,0);
    doc.text(label, boxX-1.4, top+4.3, {align:'right'});
    top+=rowH;
  });
  return top;
}
function writeWrapped(doc, fontName, text, x, y, width, style){
  useClassicFont(doc, fontName, style||'normal');
  doc.setFontSize(7.7);doc.setTextColor(0,0,0);
  const lines=doc.splitTextToSize(String(text||''), width);
  lines.forEach(line=>{
    if(y>278){doc.addPage();y=16;}
    doc.text(line, x, y);
    y+=3.8;
  });
  return y;
}
function drawUpnQr(doc, text, x, y, size){
  const matrix=upnMatrix(String(text||'SI00'));
  const n=matrix.length||21;
  const cell=size/n;
  doc.setDrawColor(0);doc.setLineWidth(0.2);doc.setFillColor(255,255,255);
  doc.rect(x, y, size, size, 'S');
  doc.setFillColor(0,0,0);
  for(let row=0;row<n;row++) for(let col=0;col<n;col++) if(matrix[row][col]) doc.rect(x+col*cell, y+row*cell, cell, cell, 'F');
  return y+size+3;
}
function upnMatrix(text){
  const size=21;
  const grid=Array.from({length:size},()=>Array(size).fill(false));
  const finder=(r,c)=>{
    for(let y=0;y<7;y++) for(let x=0;x<7;x++){
      const edge=x===0||y===0||x===6||y===6||(x>=2&&x<=4&&y>=2&&y<=4);
      if(r+y<size&&c+x<size) grid[r+y][c+x]=edge;
    }
  };
  finder(0,0);finder(0,size-7);finder(size-7,0);
  for(let i=8;i<size-8;i++){grid[6][i]=i%2===0;grid[i][6]=i%2===0;}
  const bytes=Buffer.from(String(text).slice(0,16));
  let bit=0;
  const next=()=>bit<bytes.length*8?((bytes[bit>>3]>>(7-(bit++%8)))&1):0;
  for(let col=size-1;col>0;col-=2){
    if(col===6) col--;
    for(let row=0;row<size;row++){
      for(const dx of [0,1]){
        const c=col-dx, r=((col+1)%4===0)?row:size-1-row;
        if(c<0||grid[r][c]) continue;
        if((r<9&&c<9)||(r<9&&c>size-9)||(r>size-9&&c<9)||r===6||c===6) continue;
        grid[r][c]=next()===1;
      }
    }
  }
  return grid;
}
const upnTypeName={invoice:'računa',proforma:'predračuna',offer:'ponudbe',advance:'avansa',credit:'dobropisa'};
async function paymentQr(record, payable){
  const type=record.type||'invoice';
  const reference=paymentReference(record);
  if(String(record.status||'').toLowerCase()==='osnutek'||!record.no) return {reference, reason:'osnutek'};
  if(type==='credit') return {reference, reason:'dobropis'};
  if(type!=='advance'&&['plačano','paid','poravnano'].includes(String(record.status||'').toLowerCase())) return {reference, reason:'že plačano'};
  if(!(Number(payable)>0)) return {reference, reason:'znesek'};
  if(!reference) return {reference, reason:'sklic'};
  const settings=record.settingsSnapshot||{};
  const iban=String(settings.iban||'').replace(/\s/g,'');
  if(!iban) return {reference, reason:'iban'};
  try{
    const customer=record.customer||{};
    const qr=await upnQr.buildUpnQr({
      amount:Number(payable),
      payerName:customer.name, payerAddress:customer.address, payerCity:customer.post||customer.city,
      payeeIban:settings.iban, payeeName:settings.companyName, payeeAddress:settings.address, payeeCity:settings.post||settings.city,
      reference, purposeCode:settings.purposeCode||'OTHR',
      purpose:'Plačilo '+(upnTypeName[type]||'dokumenta')+' '+(record.no||''),
      dueDate:record.dueDate||''
    });
    return {reference, qr};
  }catch(e){
    console.error('UPN QR ni pripravljen:', e&&(e.code||e.message)||e);
    return {reference, reason:e&&(e.code||e.message)||'upn'};
  }
}
async function classicDocumentPdf(record, fallbackFont){
  const sign=record.type==='credit'?-1:1;
  const settings={...pdfDefaults, ...(record.settingsSnapshot||{})};
  const doc=new jsPDF({unit:'mm',format:'a4',compress:true});
  const fontName=loadClassicFont(doc, fallbackFont);
  const display=record.type==='invoice'&&record.billingMode
    ?require('../web/invoice-display').project(record):{items:record.items||[]};
  const shown={...record,items:display.items};
  // A mixed-tax summary must stay itemized. Use its reviewed public labels
  // even when falling back to individual rows, never raw journal descriptions.
  if(record.billingMode==='summary'&&display.mode!=='summary'){
    const view=require('./invoice-attachment').verify(record);
    let next=0;
    shown.items=display.items.filter(item=>item.type!=='section').map(item=>{
      if(item.advanceDeduction)return item;
      const [part,index]=view.order[next++];
      const row=view[part][index];
      return {qty:row.qty,price:row.price,vat:item.vat,uom:row.uom,name:row.description};
    });
  }
  const swapQuotes=configurationQuotes(shown.items);
  const hasSwaps=swapQuotes.groups.length>0;
  let startY=classicHeader(doc, record, settings, fontName);
  const grey=[217,217,217], widths=[36.1,41.3,14.4,12.6,23.5,23.4,28.6];
  const gridColor=[0,0,0], sectionColor=[205,224,237], sectionRule=[47,79,98];
  const gridStyles={font:fontName,fontStyle:'normal',fontSize:7.7,textColor:[0,0,0],lineWidth:0.10,lineColor:[135,151,162],valign:'middle',overflow:'linebreak',cellPadding:1.1};
  const gridHead={fillColor:[255,255,255],textColor:[0,0,0],fontStyle:'normal',halign:'center',valign:'middle',lineWidth:0.2,lineColor:gridColor};
  autoTable(doc,{
    startY, rowPageBreak:'avoid', margin:{top:14,bottom:16,left:16.6,right:13.5}, tableWidth:179.9, showHead:'everyPage',
    head:[['POSTAVKA','OPIS','KOLIČINA','ENOTA','CENA ENOTE (€)','POPUST','ZNESEK\n(brez popusta)']],
    body:classicRows(shown, sign),
    styles:{...gridStyles,lineWidth:0},
    headStyles:gridHead,
    columnStyles:{0:{cellWidth:36.1,halign:'left'},1:{cellWidth:41.3,halign:'left'},2:{cellWidth:14.4,halign:'right'},3:{cellWidth:12.6,halign:'right'},4:{cellWidth:23.5,halign:'right'},5:{cellWidth:23.4,halign:'right'},6:{cellWidth:28.6,halign:'right'}},
    didParseCell(data){
      if(data.section==='head'){data.cell.styles.fillColor=[255,255,255];return;}
      if(data.section!=='body') return;
      const span=data.cell.colSpan||1;
      if(span>2||data.row.raw?.[0]?.colSpan>2){data.cell.styles.fillColor=sectionColor;data.cell.styles.fontStyle=fontName==='Report'?'normal':'bold';data.cell.styles.halign=data.column.index===6?'right':'left';data.cell.styles.textColor=[0,0,0];return;}
      const zebra=data.row.index%2===0;
      data.cell.styles.fillColor=(zebra||data.column.index===6)?grey:[255,255,255];
    },
    didDrawCell(data){
      const pdf=data.doc,c=data.cell;
      if(data.section==='head')return;
      if(data.section!=='body')return;
      const isSection=data.row.raw?.[0]?.colSpan>2;
      pdf.setDrawColor(...gridColor);pdf.setLineWidth(0.2);
      pdf.line(c.x,c.y,c.x,c.y+c.height);
      if(data.column.index+(c.colSpan||1)>=7)pdf.line(c.x+c.width,c.y,c.x+c.width,c.y+c.height);
      if(isSection){
        // Blue band: draw only the grid divisions that do not cross its text.
        // A section title occupies the first column; a subtotal amount occupies the last.
        let x=c.x;
        for(let i=data.column.index;i<data.column.index+(c.colSpan||1)-1;i++){
          x+=widths[i];
          if(i===data.column.index&&c.text?.length&&pdf.getTextWidth(c.text.join(' '))>widths[i]-3)continue;
          pdf.line(x,c.y,x,c.y+c.height);
        }
        pdf.setDrawColor(...sectionRule);pdf.setLineWidth(0.28);
        pdf.line(c.x,c.y,c.x+c.width,c.y);
        pdf.line(c.x,c.y+c.height,c.x+c.width,c.y+c.height);
      }else{
        pdf.setDrawColor(135,151,162);pdf.setLineWidth(0.10);
        pdf.line(c.x,c.y+c.height,c.x+c.width,c.y+c.height);
      }
    }
  });
  doc.setDrawColor(0);doc.setLineWidth(0.2);
  doc.line(16.6, doc.lastAutoTable.finalY, 196.5, doc.lastAutoTable.finalY);
  const lines=(record.items||[]).filter(item=>item&&item.type!=='section'&&!item.advanceDeduction);
  const advances=(record.items||[]).filter(item=>item&&item.advanceDeduction);
  const calc=require('../web/finance-calc');
  const fullTotals=calc.documentTotals(lines);
  const shownLines=shown.items.filter(item=>item&&item.type!=='section'&&!item.advanceDeduction);
  const before=sign*shownLines.reduce((sum,item)=>sum+calc.lineNetCents({...item,discount:0}),0)/100;
  const discount=before-sign*fullTotals.net;
  const remainingTotals=calc.documentTotals(calc.dedupeAdvanceLines(record.items||[]));
  const advancePaid=Math.round((fullTotals.gross-remainingTotals.gross)*100)/100;
  const reverse=isReverse(record);
  const breakdown=(advances.length?fullTotals:record.totals)?.vatBreakdown||[];
  const rows=[{label:'VSOTA', value:eurClassic(before), fill:true}];
  if(Math.abs(discount)>0.004) rows.push({label:'POPUST', value:eurClassic(discount), fill:false});
  rows.push({label:'VSOTA Z POPUSTOM (brez DDV)', value:eurClassic(before-discount), fill:true, bold:true, dark:true});
  const vatRows=breakdown.length?breakdown:[{rate:settings.defaultVat||22, vat:record.totals?.vat||0, informativeVat:record.totals?.reverseChargeVat||0, reverseCharge:reverse}];
  vatRows.forEach(row=>{
    if(vatRows.length>1&&Number.isFinite(row.net)){
      rows.push({label:(row.reverseCharge?'Osnova pri prejemniku ':'Osnova ')+pctClassic(row.rate),value:eurClassic(sign*row.net),fill:false});
    }
    const amount=row.reverseCharge?row.informativeVat:row.vat;
    rows.push({label:(row.reverseCharge?'Informativni DDV  ':'DDV  ')+pctClassic(row.rate), value:eurClassic(sign*(amount||0)), fill:false});
  });
  if(advancePaid>0.004){
    rows.push({label:'SKUPAJ Z DDV',value:eurClassic(fullTotals.gross),fill:true,bold:true});
    const grouped=new Map();
    for(const item of calc.dedupeAdvanceLines(advances)){
      const label=item.sourceAdvanceDocNo||String(item.desc||item.description||'').replace(/^Odšteti (?:plačani )?avans\s*/i,'').trim();
      const key=item.sourceAdvanceDocId||label||'avans';
      const group=grouped.get(key)||{label:label||'brez številke',items:[]};group.items.push(item);grouped.set(key,group);
    }
    let allocated=0;
    [...grouped.values()].forEach((group,index)=>{
      const amount=index===grouped.size-1?Math.round((advancePaid-allocated)*100)/100:-calc.documentTotals(group.items).gross;
      allocated+=amount;
      const paidOn=group.items.map(item=>item.sourceAdvancePaidDate).find(Boolean);
      rows.push({label:'PLAČANO PO AVANSNEM RAČUNU '+group.label+(paidOn?' '+shortDate(paidOn):''),value:eurClassic(-amount),fill:false});
    });
  }
  const payable=sign*(advances.length?calc.invoicePayable(record.items,true).gross:(Number(record.totals?.gross)||0));
  const request=record.type==='proforma'?record.proformaPayment:null;
  const upn=await paymentQr(record, request?.amount??payable);
  if(request?.percent){
    rows.push({label:'VREDNOST PREDRAČUNA', value:eurClassic(payable), fill:true, bold:true});
    rows.push({label:'PREDPLAČILO '+pctClassic(request.percent), value:eurClassic(request.amount), fill:true,bold:true,labelBold:true});
  }else rows.push({label:'SKUPAJ ZA PLAČILO', value:eurClassic(payable), fill:true, bold:true, labelBold:true});
  let totalsY=doc.lastAutoTable.finalY;
  if(totalsY+rows.length*6.4>280){doc.addPage(); totalsY=16;}
  let y=drawTotals(doc, fontName, totalsY, rows)+8;
  if(display.warning)y=writeWrapped(doc,fontName,display.warning,17.2,y,175,'bold')+3;
  if(hasSwaps){
    y+=2;
    if(y>250){doc.addPage();y=16;}
    useClassicFont(doc, fontName, 'bold');doc.setFontSize(9.8);doc.setTextColor(0,0,0);
    doc.setTextColor(20,52,71);doc.text('2. Možnosti zamenjave opreme', 16.6, y);
    const swapBody=[];
    swapQuotes.groups.forEach(group=>group.options.forEach(opt=>swapBody.push([group.label, opt.name, opt.description||'', opt.qtyLabel, opt.unitLabel, opt.deltaLabel])));
    autoTable(doc,{
      startY:y+2, margin:{left:16.6,right:13.5,bottom:16}, tableWidth:179,
      head:[swapColumnHeaders],
      body:swapBody,
      styles:gridStyles,
      headStyles:gridHead,
      bodyStyles:{fillColor:[255,255,255]},alternateRowStyles:{fillColor:grey},tableLineColor:gridColor,tableLineWidth:0.2,
      columnStyles:{0:{cellWidth:35},1:{cellWidth:43},2:{cellWidth:36},3:{cellWidth:16,halign:'right'},4:{cellWidth:27,halign:'right'},5:{cellWidth:22,halign:'right'}}
    });
    y=doc.lastAutoTable.finalY+6;
    if(y>250){doc.addPage();y=16;}
    useClassicFont(doc, fontName, 'bold');doc.setFontSize(9.8);
    doc.setTextColor(20,52,71);doc.text('3. Končni zneski glede na izbiro', 16.6, y);
    const swaps=swapQuotes.groups.map(group=>group.label+' ↔ '+(group.options||[]).map(opt=>opt.name).join(', ')).join('\n');
    if(swaps) y=writeWrapped(doc, fontName, swaps, 16.6, y+4, 175, 'normal')+2;
    autoTable(doc,{
      startY:y+2, margin:{left:16.6,right:13.5,bottom:16},
      head:[['Konfiguracija','Neto','DDV','Z DDV']],
      body:swapQuotes.rows.map(row=>[row.configurationLabel||row.label, calc.formatEur(row.net), calc.formatEur(row.vat), calc.formatEur(row.gross)]),
      styles:gridStyles,
      headStyles:gridHead,
      bodyStyles:{fillColor:[255,255,255]},alternateRowStyles:{fillColor:grey},tableLineColor:gridColor,tableLineWidth:0.2,
      columnStyles:{0:{cellWidth:92},1:{halign:'right'},2:{halign:'right'},3:{halign:'right'}}
    });
    y=doc.lastAutoTable.finalY+6;
    if(swapQuotes.note) y=writeWrapped(doc, fontName, swapQuotes.note, 16.6, y, 175, 'normal')+3;
  }
  const map={iban:settings.iban||'', email:settings.email||'', dueDate:shortDate(record.dueDate), days:String(record.paymentDays??settings.paymentDays??8), latePercent:String(pdfSetting(settings,'pdfLatePercent')), rate:String((vatRows[0]&&vatRows[0].rate)||settings.defaultVat||22), web:settings.website||''};
  if(upn.qr&&y>219){doc.addPage();y=16;}
  const paymentLine='Nakazilo na TRR: '+(settings.iban||'')+' .'+(upn.reference?' Sklic: '+upn.reference:'');
  if(record.type!=='credit')y=writeWrapped(doc, fontName, paymentLine, 17.2, y, upn.qr?132:175, 'normal');
  let qrBottom=y;
  if(upn.qr){
    if(y>230){doc.addPage();y=16;}
    const size=42,x=154.5;
    const png=String(upn.qr.pngDataUrl||'');
    const data=png.replace(/^data:image\/png;base64,/i,'');
    doc.addImage(data, 'PNG', x, y, size, size);
    const matrix=upnQr.qrMatrix(upn.qr.payload);
    const cell=size/matrix.length;
    doc.setFillColor(255,255,255);
    doc.rect(x, y, size, size, 'F');
    doc.setFillColor(0,0,0);
    for(let row=0;row<matrix.length;row++) for(let col=0;col<matrix.length;col++) if(matrix[row][col]) doc.rect(x+col*cell, y+row*cell, cell, cell, 'F');
    useClassicFont(doc, fontName, 'normal');doc.setFontSize(6);doc.setTextColor(0,0,0);
    doc.text('UPN QR', x+size/2, y+size+3.2, {align:'center'});
    doc.text(upn.reference, x+size/2, y+size+6.4, {align:'center'});
    qrBottom=y+size+9;
  }
  let clause=pdfSetting(settings,'pdfVatStandard');
  if(reverse) clause=pdfSetting(settings,'pdfVatReverse');
  else if(vatRows.some(row=>Number(row.rate)&&Number(row.rate)<22)) clause=fillTemplate(pdfSetting(settings,'pdfVatReduced'), map);
  if(record.legalSnapshot){
    const checked=require('./legal/snapshot').verifyDocumentSnapshot(record);
    if(!checked.valid)throw new Error('Poškodovan pravni posnetek.');
    const rules=checked.snapshot.rules;
    const notes=[];
    if(vatRows.some(r=>!r.reverseCharge&&r.rate===22))notes.push('DDV po splošni stopnji 22 % po 41. členu ZDDV-1.');
    if(vatRows.some(r=>r.rate===9.5)){
      const reduced=rules.find(r=>r.topic==='vat-reduced-95-private'||r.topic==='vat-reduced-95-social');
      if(reduced)notes.push('Nižja stopnja 9,5 % po 41. členu ZDDV-1. '+reduced.article+'.');
    }
    if(vatRows.some(r=>r.reverseCharge))notes.push(rules.find(r=>r.topic==='vat-reverse-charge-76a')?.clauseText||pdfDefaults.pdfVatReverse);
    if(notes.length)clause=notes.join(' ');
  }
  y=writeWrapped(doc, fontName, clause, 17.2, y+1, upn.qr?132:175, 'bold')+1;
  y=Math.max(y,qrBottom+4);
  const type=record.type||'invoice';
  if(type==='offer'||type==='proforma') y=writeWrapped(doc, fontName, pdfSetting(settings,'pdfEstimateNote'), 17.2, y, 175, 'bold')+1;
  if(type==='offer'||type==='proforma'||type==='advance'){
    const percent=String(request?.percent??100).replace('.',',');
    let note=pdfSetting(settings,'pdfReservationNote');
    if(request?.percent)note=String(note).replace(/(Pogoj za rezervacijo naročila je )100\s*%/i,(_,prefix)=>prefix+percent+' %');
    y=writeWrapped(doc,fontName,fillTemplate(note,{...map,advancePercent:percent}),17.2,y,175,'bold')+1;
  }
  if(type==='invoice'){
    const term=pdfSetting(settings,'pdfPaymentTerm');
    const note=record.dueDate&&term===pdfDefaults.pdfPaymentTerm?'Rok plačila je {dueDate}.':term;
    y=writeWrapped(doc,fontName,approvedPaymentTerm(fillTemplate(note,map)),17.2,y,175,'normal')+1;
  }
  if(record.notes) y=writeWrapped(doc, fontName, record.notes, 17.2, y, 175, 'normal')+1;
  y=Math.max(y, qrBottom+4);
  const questions=fillTemplate(pdfSetting(settings,'pdfQuestions'), map);
  questions.split(/\n/).forEach(line=>{if(y>278){doc.addPage();y=16;}doc.setFontSize(7.7);useClassicFont(doc, fontName,'normal');doc.text(line, 105, y, {align:'center'});y+=3.6;});
  y+=2;
  if(y>280){doc.addPage();y=20;}
  useClassicFont(doc, fontName, 'bold');doc.setFontSize(7.7);
  doc.text(String(pdfSetting(settings,'footer')), 105, y, {align:'center'});
  const pages=doc.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    doc.setPage(page);useClassicFont(doc, fontName, 'normal');doc.setFontSize(7.7);doc.setTextColor(0,0,0);
    doc.text('Stran '+page+' / '+pages, 196.5, 290, {align:'right'});
  }
  return doc;
}
async function documentPdf(d, font, logo){
  if(String(d.type||'')==='internal') return legacyDocumentPdf(d, font, logo);
  const doc=await classicDocumentPdf(d,font);
  if(d.type!=='invoice'||d.billingMode!=='summary')return doc;
  const {bytes,pages}=await require('./invoice-attachment').combined(doc.output('arraybuffer'),d);
  // Preserve the binary output interface shared by previews and the archive.
  return {getNumberOfPages:()=>pages,output(format){
    if(format==='arraybuffer')return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    if(!format)return bytes.toString('latin1');
    throw new Error('Za združen PDF uporabi binarni prenos.');
  }};
}


function create({dataDir,webDir,drive}){const font=fs.readFileSync(path.join(webDir,'vendor/fonts/DejaVuSans.ttf')).toString('base64'),logoPath=path.join(webDir,'img/logo.png'),logo=fs.existsSync(logoPath)?fs.readFileSync(logoPath).toString('base64'):null;
 async function prepare(kind,record,{retry=false}={}){
  const checksum=filename=>crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  if(kind==='document'&&record.externalReferenceOnly)throw new Error('Za zunanji dokument je potreben uvožen izvirnik.');
  const saved=record.pdfArchive;
  if(kind==='document'&&record.legalSnapshot){
    const checked=require('./legal/snapshot').verifyDocumentSnapshot(record);
    if(!checked.valid||['net','vat','gross'].some(k=>checked.snapshot.totals[k+'Cents']!==Math.round(record.totals?.[k]*100)))
      throw new Error('Poškodovan pravni posnetek ali zneski dokumenta.');
  }
  const locked=kind==='document'&&record.legalSnapshot&&saved?.pdfSha256;
  if(locked){
    if(!/^[a-f0-9]{64}$/.test(saved.hash))throw new Error('Neveljaven ključ arhiva.');
    const original=path.join(dataDir,'uploads','generated',kind,safe(record.id),saved.hash+'.pdf');
    if(!fs.existsSync(original)||checksum(original)!==saved.pdfSha256)throw new Error('Izvirni PDF manjka ali je poškodovan.');
    if(!retry||saved.status==='archived')return {file:original,meta:saved};
  }
  if(kind!=='settlement'&&(!record.totals||['net','vat','gross'].some(k=>record.totals[k]==null||!Number.isFinite(Number(record.totals[k])))||!Array.isArray(record.items)||record.items.some(i=>i.type!=='section'&&(i.qty==null||i.price==null||i.vat==null||![i.qty,i.price,i.vat].every(v=>Number.isFinite(Number(v)))))))throw new Error('Dokument nima popolnih zneskov ali postavk za PDF. Preveri izvorne podatke.');const type=kind==='settlement'?'internal':record.type||'invoice',draft=kind!=='settlement'&&String(record.status||'Osnutek').toLowerCase()==='osnutek',copy={...record};delete copy.pdfArchive;const hash=locked?saved.hash:crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex'),year=String(record.date||record.from||'').slice(0,4)||String(new Date().getFullYear()),filename=safe((labels[type]||'Obračun')+' '+(record.no||record.number||record.id))+(record.no||record.number?' - '+safe(record.id):'')+'.pdf';
  const relative=path.posix.join('generated',kind,safe(record.id),hash+'.pdf'),file=path.join(dataDir,'uploads',relative);fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file)){const doc=kind==='settlement'?require('../web/settlement-pdf').create(record,{jsPDF,autoTable,fontBase64:font}):await documentPdf(record,font,logo);fs.writeFileSync(file,Buffer.from(doc.output('arraybuffer')));}
  let meta={hash,pdfSha256:checksum(file),url:'/uploads/'+relative,filename,status:'pending',folder:'',updatedAt:Date.now()};
  try{
   if(!drive.status().configured)throw new Error('OneDrive ni povezan. PDF je shranjen lokalno in čaka na povezavo.');
   const destination=await drive.pdfDestination(type);meta.folder=destination.name;meta.folderId=destination.folderId;
   const remote=await drive.archive({path:file,filename,originalname:filename,size:fs.statSync(file).size,mimetype:'application/pdf'},{destination});
   if(!remote?.id)throw new Error('OneDrive ni potrdil shranjevanja PDF.');
   meta={...meta,status:'archived',remoteId:remote.id,webUrl:remote.webUrl||''};
  }catch(e){meta.error=e.message;}
  record.pdfArchive=meta;return {file,meta};
 }
 return {prepare};
}

function safeNamePart(value, max){
  let text=String(value||'').replace(/[\u0000-\u001F\u007F]/g,'').replace(/[<>:"/\\|?*]/g,'-');
  text=text.replace(/\.\.+/g,'.').replace(/^\.+/,'').replace(/\s+/g,' ').trim().slice(0,max).replace(/[. ]+$/g,'');
  return text;
}
function downloadName(record){
  const no=safeNamePart(record.no||record.number,60)||'Brez-stevilke';
  const customer=safeNamePart(record.customer?.name||record.customerName,80)||'Brez stranke';
  return no+'-'+customer+'.pdf';
}
function contentDisposition(name){
  const clean=String(name||'').replace(/[\u0000-\u001F\u007F]/g,'').replace(/"/g,'').replace(/[\\/]/g,'-');
  const ascii=clean.replace(/[^\x20-\x7E]/g,'_');
  return 'inline; filename="'+ascii+'"; filename*=UTF-8\'\''+encodeURIComponent(clean);
}
module.exports={prepareProforma,create,documentPdf,downloadName,contentDisposition,approvedPaymentTerm,paymentReference};

