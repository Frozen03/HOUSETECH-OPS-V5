const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {jsPDF}=require('jspdf'),autoTable=require('jspdf-autotable').autoTable;
const folders={invoice:'Izdani računi',proforma:'Predračuni',offer:'Ponudbe',advance:'Avansni računi',credit:'Dobropisi',internal:'Obračuni'};
const labels={invoice:'RAČUN',proforma:'PREDRAČUN',offer:'PONUDBA',advance:'AVANSNI RAČUN',credit:'DOBROPIS',internal:'INTERNI OBRAČUN'};
const safe=s=>String(s||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,100);
function pdfLineNet(i){const net=Math.round(Number(i.qty)*Number(i.price)*(1-Number(i.discount||0)/100)*100)/100;return Number.isFinite(net)?net:0;}
function pdfBody(d,sign,eur){
  const body=[], items=d.items||[];
  let title='', bucket=[], started=false, zap=0;
  const flush=()=>{
    if(title) body.push([{content:title, colSpan:7, styles:{fontStyle:'bold', fillColor:[238,243,248], textColor:[15,23,42]}}]);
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
function documentPdf(d,font,logo){const sign=d.type==='credit'?-1:1;const s=d.settingsSnapshot||{},doc=new jsPDF({unit:'mm',format:'a4',compress:true});doc.addFileToVFS('DejaVuSans.ttf',font);doc.addFont('DejaVuSans.ttf','Report','normal');doc.setFont('Report');const eur=n=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(n)||0)+' EUR';doc.setTextColor(36,63,100);doc.setFontSize(23);doc.text('HOUSETECH',12,19);doc.setTextColor(30);doc.setFontSize(9);doc.setFontSize(8);doc.text(['Dobrodošli v prihodnosti,','Dobrodošli v HOUSETECH'],12,25);if(logo)doc.addImage(logo,'PNG',84,12,21,21);doc.setFontSize(9);doc.text([s.companyName||'HOUSETECH',s.address||'',s.post||'',s.companyVat||'',s.email||''].filter(Boolean),12,37);doc.setTextColor(110);doc.setFontSize(20);doc.text(labels[d.type]||'DOKUMENT',198,19,{align:'right'});doc.setFontSize(11);doc.text(d.no||'',198,27,{align:'right'});doc.setTextColor(25);doc.setFontSize(10);doc.text(doc.splitTextToSize([d.customer?.name,d.customer?.address,d.customer?.post,d.customer?.vatId].filter(Boolean).join('\n'),105),12,63);doc.setFontSize(9);doc.text(['Datum: '+(d.date||''),'Zapadlost: '+(d.dueDate||''),'TRR: '+(s.iban||''),'Projekt: '+(d.project||'')],198,63,{align:'right'});
 autoTable(doc,{startY:98,margin:{top:18,bottom:22,left:12,right:12},head:[['Opis','Količina','EM','Cena/enoto','Popust','DDV','Vrednost']],body:pdfBody(d,sign,eur),styles:{font:'Report',fontStyle:'normal',fontSize:8,overflow:'linebreak'},headStyles:{fillColor:[36,63,100],fontStyle:'normal'},columnStyles:{0:{cellWidth:70}},rowPageBreak:'avoid'});
 let y=doc.lastAutoTable.finalY+10;if(y>245){doc.addPage();y=20;}doc.setFontSize(10);doc.text(['Osnova: '+eur(sign*Number(d.totals?.net)),'DDV: '+eur(sign*Number(d.totals?.vat)),'SKUPAJ: '+eur(sign*Number(d.totals?.gross))],198,y,{align:'right'});y+=22;const notes=[d.ddvClause,d.notes,s.note].filter(Boolean).join('\n');if(notes){const lines=doc.splitTextToSize(notes,185);for(const line of lines){if(y>275){doc.addPage();y=20;}doc.setFontSize(8);doc.text(line,12,y);y+=4;}}for(let n=1;n<=doc.getNumberOfPages();n++){doc.setPage(n);doc.setFontSize(8);doc.setTextColor(110);doc.text((s.email||'')+' | '+(s.footer||'Hvala za sodelovanje.'),12,287);doc.text(n+' / '+doc.getNumberOfPages(),198,287,{align:'right'});}return doc;
}
function create({dataDir,webDir,drive}){const font=fs.readFileSync(path.join(webDir,'vendor/fonts/DejaVuSans.ttf')).toString('base64'),logoPath=path.join(webDir,'img/logo.png'),logo=fs.existsSync(logoPath)?fs.readFileSync(logoPath).toString('base64'):null;
 async function prepare(kind,record){if(kind!=='settlement'&&(!record.totals||['net','vat','gross'].some(k=>record.totals[k]==null||!Number.isFinite(Number(record.totals[k])))||!Array.isArray(record.items)||record.items.some(i=>i.type!=='section'&&(i.qty==null||i.price==null||i.vat==null||![i.qty,i.price,i.vat].every(v=>Number.isFinite(Number(v)))))))throw new Error('Dokument nima popolnih zneskov ali postavk za PDF. Preveri izvorne podatke.');const type=kind==='settlement'?'internal':record.type||'invoice',draft=kind!=='settlement'&&String(record.status||'Osnutek').toLowerCase()==='osnutek',copy={...record};delete copy.pdfArchive;const hash=crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex'),year=String(record.date||record.from||'').slice(0,4)||String(new Date().getFullYear()),filename=safe((labels[type]||'Obračun')+' '+(record.no||record.number||record.id))+(record.no||record.number?' - '+safe(record.id):'')+'.pdf';
  const relative=path.posix.join('generated',kind,safe(record.id),hash+'.pdf'),file=path.join(dataDir,'uploads',relative);fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file)){const doc=kind==='settlement'?require('../web/settlement-pdf').create(record,{jsPDF,autoTable,fontBase64:font}):documentPdf(record,font,logo);fs.writeFileSync(file,Buffer.from(doc.output('arraybuffer')));}
  let meta={hash,url:'/uploads/'+relative,filename,status:'pending',folder:'',updatedAt:Date.now()};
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

const downloadLabels={invoice:'Racun',proforma:'Predracun',offer:'Ponudba',advance:'Avans',credit:'Dobropis',internal:'Obracun'};
function asciiPart(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40);}
function downloadName(record){
  const type=downloadLabels[record.type]||'Dokument';
  const no=String(record.no||record.number||'brez-stevilke').replace(/\//g,'-').replace(/[^A-Za-z0-9._-]+/g,'');
  const customer=asciiPart(record.customer?.name||record.title||'Stranka')||'Stranka';
  return type+'_'+no+'_'+customer+'.pdf';
}
function contentDisposition(name){
  const ascii=String(name).replace(/[^\x20-\x7E]/g,'_').replace(/"/g,'');
  return 'inline; filename="'+ascii+'"; filename*=UTF-8\'\''+encodeURIComponent(name);
}
module.exports={create,documentPdf,downloadName,contentDisposition};

