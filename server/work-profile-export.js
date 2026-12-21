'use strict';

const {jsPDF}=require('jspdf');
const {autoTable}=require('jspdf-autotable');
const {plain}=require('./settlement-excel');
const ExcelJS=require('exceljs');
const font=require('node:fs').readFileSync(require('node:path').join(__dirname,'../web/vendor/fonts/DejaVuSans.ttf'),'base64');
const labels={
  date:'Datum',person:'Oseba',project:'Projekt',object:'Objekt',section:'Sklop',description:'Opis',
  qty:'Količina',uom:'Enota',price:'Cena na enoto',value:'Znesek',included:'V izplačilu',
  key:'Skupina',hours:'Ure',labour:'Delo',material:'Material',adjustments:'Dodatki in odbitki',total:'Skupaj'
};
const numbers=new Set(['qty','price','value','hours','labour','material','adjustments','total']);
const precision=new Intl.NumberFormat('sl-SI',{maximumFractionDigits:6});
const money=new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2});
const sums=['hours','labour','material','adjustments','total'];

// Both renderers take only the already projected view. Neither can reach the
// source report, its workbook, hidden sheets, permissions or linked documents.
function tables(view){
  const result=[];
  const totalRows=sums.filter(key=>Object.hasOwn(view.totals,key))
    .map(key=>[labels[key],view.totals[key],key==='hours'?'h':'EUR']);
  if(totalRows.length)result.push({title:'Povzetek',headers:['Postavka','Vrednost','Enota'],keys:['description','value','uom'],rows:totalRows});
  function add(title,list,fields){
    if(!list?.length)return;
    const keys=fields.filter(key=>list.some(row=>Object.hasOwn(row,key)&&row[key]!==''));
    if(!keys.length)return;
    const rows=list.map(row=>keys.map(key=>{
      if(!Object.hasOwn(row,key))return '';
      if(key==='included')return row[key]?'Da':'Ne';
      return row[key];
    }));
    result.push({title,headers:keys.map(key=>labels[key]),keys,rows});
  }
  add('Po osebah',view.byPerson,['key',...sums]);
  add('Skupine',view.groups,['key',...sums]);
  const fields=['date','person','project','object','section','description','qty','uom','price','value','included'];
  add('Delo',view.work,fields);
  add('Material',view.material,fields);
  add('Dodatki',view.adjustments,fields);
  if(view.notes)result.push({title:'Opombe',headers:['Opombe'],keys:['description'],rows:[[view.notes]]});
  return result;
}
function identity(view){
  return [view.title,
    [view.number||'Predogled','Različica '+view.version,view.status,view.from+' – '+view.to].filter(Boolean).join('   ·   '),
    view.recipient?'Prejemnik   '+view.recipient:''].filter(Boolean);
}
function format(value,key){
  if(value===null)return '—';
  if(typeof value!=='number')return value;
  return (key==='qty'||key==='hours'||key==='price'?precision:money).format(value);
}
async function pdf(view){
  const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
  doc.addFileToVFS('DejaVuSans.ttf',font);
  doc.addFont('DejaVuSans.ttf','Report','normal');
  doc.setFont('Report','normal');
  doc.setProperties({title:'Obračun',author:'HOUSETECH'});
  const navy=[21,43,66],teal=[13,120,110];
  let y=22;
  identity(view).forEach((value,i)=>{
    doc.setFontSize(i?10:16);
    doc.setTextColor(...(i?navy:teal));
    const lines=doc.splitTextToSize(value,272);
    doc.text(lines,12,y);
    y+=lines.length*(i?4.5:7)+2;
  });
  for(const {title,headers,keys,rows} of tables(view)){
    if(y>168){doc.addPage();y=22;}
    doc.setFont('Report','normal').setFontSize(11).setTextColor(...teal);
    doc.text(title+(keys.some(key=>['price','total','value'].includes(key))&&title!=='Povzetek'?'   ·   EUR':''),12,y+3);
    const columnStyles={};
    keys.forEach((key,i)=>{if(numbers.has(key))columnStyles[i]={halign:'right'};});
    autoTable(doc,{
      startY:y+5,margin:{left:12,right:12,top:18,bottom:17},
      head:[headers],body:rows.map(row=>row.map((v,i)=>format(v,keys[i]))),
      styles:{font:'Report',fontStyle:'normal',fontSize:8,textColor:navy,cellPadding:1.75,overflow:'linebreak'},
      headStyles:{fontStyle:'normal',fillColor:navy,textColor:[255,255,255]},
      alternateRowStyles:{fillColor:[240,247,247]},columnStyles,rowPageBreak:'avoid'
    });
    y=doc.lastAutoTable.finalY+6;
  }
  const pages=doc.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    doc.setPage(page).setDrawColor(...teal).setLineWidth(0.7).line(12,5,285,5);
    doc.setFont('Report','normal').setFontSize(9).setTextColor(...navy);
    doc.text(view.company,12,12);
    doc.text(view.number||'Predogled',285,12,{align:'right'});
    doc.text('Stran '+page+' / '+pages,285,202,{align:'right'});
  }
  return Buffer.from(doc.output('arraybuffer'));
}
async function excel(view){
  const book=new ExcelJS.Workbook();
  book.creator='HOUSETECH';
  const lines=[view.company,...identity(view)];
  for(const {title,headers,keys,rows} of tables(view)){
    const sheet=book.addWorksheet(title,{pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0},
      views:[{state:'frozen',ySplit:lines.length+1}]});
    sheet.columns=keys.map(key=>({width:keys.length===1?110:(key==='description'?48:numbers.has(key)?19:23)}));
    for(const [index,line] of lines.entries()){
      const row=sheet.addRow([plain(line)]);
      if(keys.length>1)sheet.mergeCells(row.number,1,row.number,keys.length);
      row.font={name:'Aptos',size:index===1?14:11,bold:index<2,color:{argb:index===1?'FF0D786E':'FF152B42'}};
      row.alignment={wrapText:true,vertical:'middle'};
      row.height=Math.max(24,18*Math.ceil(line.length/70));
    }
    const head=sheet.addRow(headers);
    head.height=24;
    head.font={bold:true,color:{argb:'FFFFFFFF'}};
    head.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF152B42'}};
    sheet.pageSetup.printTitlesRow='1:'+head.number;
    for(const values of rows){
      const row=sheet.addRow(values.map(value=>value==null?'—':typeof value==='number'?value:plain(value)));
      row.alignment={vertical:'top',wrapText:true};
      row.height=Math.min(409,Math.max(22,...values.map((v,i)=>18*Math.ceil(String(v).length/(sheet.getColumn(i+1).width-3)))));
      if(row.number%2===0)row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F7F7'}};
      row.eachCell((cell,col)=>{
        if(typeof cell.value!=='number')return;
        const key=keys[col-1];
        if(['qty','hours'].includes(key)||values[2]==='h')cell.numFmt='#,##0.00####';
        else cell.numFmt=key==='price'?'#,##0.00#### "€"':'#,##0.00 "€"';
      });
    }
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
module.exports={pdf,excel};
