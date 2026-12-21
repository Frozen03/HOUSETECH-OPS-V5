'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const zip=require('./bounded-zip');
const {parse}=require('csv-parse/sync');
const XLSX=require('@e965/xlsx');
const allowed={
 received:['.pdf','.xml'],'issued-documents':['.pdf'],
 customers:['.xlsx','.xls','.csv'],catalog:['.pdf','.xlsx','.xls','.csv']
};
function xmlRoot(text){
 const doc=require('./bank-camt').parseXml(text);
 const prefix=doc.full.includes(':')?doc.full.split(':')[0]:'';
 if(doc.name!=='Invoice'||doc.attrs[prefix?'xmlns:'+prefix:'xmlns']!=='urn:oasis:names:specification:ubl:schema:xsd:Invoice-2')
  throw new Error('Za prejete račune je podprt XML UBL Invoice 2.');
 return doc;
}
// A workbook is itself an archive. Validate all local headers, actual expanded
// sizes and CRCs before handing it to the spreadsheet reader. No nested files.
async function workbook(file){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ht-sheets-'));
 try{
  const parts=await zip.unpack(file,dir,['.xml','.rels']);
  const names=new Set(parts.map(p=>p.originalname));
  if(!names.has('[Content_Types].xml')||!names.has('xl/workbook.xml')||!parts.some(p=>/^xl\/worksheets\/sheet\d+\.xml$/.test(p.originalname)))throw new Error('Nepopoln XLSX.');
  let size=0;
  for(const p of parts){
   const text=await fs.readFile(p.path,'utf8');
   size+=Buffer.byteLength(text);
   if(/<!DOCTYPE|<!ENTITY|TargetMode\s*=\s*['"]External/i.test(text))throw new Error('Nedovoljene povezave v XLSX.');
  }
  return size;
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
function checkSize(rows,columns,area=rows*columns){
 if(rows>20000||columns>256||area>500000)throw new Error('Razdeli preglednico na manjše liste.');
}
function checkRange(sheet){
 if(!sheet?.['!ref'])return;
 const {s,e}=XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
 checkSize(e.r+1,e.c+1,(e.r-s.r+1)*(e.c-s.c+1));
}
function delimiter(text){
 const counts=new Map([[';',0],[',',0],['\t',0]]);
 let quoted=false;
 for(const char of text){
  if(char==='"')quoted=!quoted;
  else if(!quoted&&counts.has(char))counts.set(char,counts.get(char)+1);
  else if(!quoted&&(char==='\r'||char==='\n')&&[...counts.values()].some(Boolean))break;
 }
 return [...counts].sort((a,b)=>b[1]-a[1])[0][0];
}
async function csvSheet(file){
 const {size}=await fs.stat(file.path);
 if(!size||size>zip.LIMITS.entry)throw new Error('Preveri velikost datoteke CSV.');
 const bytes=await fs.readFile(file.path);
 let text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new Error('Datoteko CSV shrani v kodiranju UTF-8.');}
 // Keep every cell as text. Track physical line numbers across quoted newlines
 // without depending on the CSV library's CRLF line counter.
 const rowNumbers=[];
 let line=1,width=0;
 let matrix;
 try{
  matrix=parse(text,{delimiter:delimiter(text),raw:true,relax_column_count:true,
   cast(value,context){
    // Stop oversized rows before building an unbounded array of empty cells.
    if(context.index>=256)throw new Error('Razdeli preglednico na manjše liste.');
    return value;
   },
   on_record({record,raw}){
    const start=line;
    for(const _ of raw.matchAll(/\r\n?|\n/g))line++;
    if(record.length===1&&!record[0].trim())return null;
    if(!width&&record.length>1)width=record.length;
    checkSize(rowNumbers.length+1,Math.max(record.length,width));
    if(width&&record.length>width&&record.slice(width).some(cell=>cell.trim()))
     throw new Error('Preveč stolpcev v vrstici '+start+'. Preveri ločila in narekovaje v CSV.');
    rowNumbers.push(start);
    return record;
   }});
 }catch(error){
  if(!error.code?.startsWith('CSV_'))throw error;
  throw new Error('Preveri ločila in narekovaje v datoteki CSV pri vrstici '+line+'.');
 }
 return {name:'CSV',matrix,rowNumber:i=>rowNumbers[i],identifier:(i,j)=>matrix[i][j]};
}
// Use the original number for calculations and a cell's display format for
// identifiers, e.g. 125 with format 00000 is the SKU "00125".
async function* readSheets(file,{formatted=false}={}){
 const ext=path.extname(file.originalname||file.path).toLowerCase();
 if(ext==='.csv'){yield await csvSheet(file);return;}
 if(ext==='.xlsx'&&!file.workbookChecked)await workbook(file);
 const book=XLSX.readFile(file.path,{cellDates:true,cellNF:true,sheetRows:20001});
 if(book.SheetNames.length>30)throw new Error('Največ 30 listov na datoteko.');
 for(const name of book.SheetNames){
  const sheet=book.Sheets[name];
  checkRange(sheet);
  const start=XLSX.utils.decode_range(sheet['!ref']||'A1').s;
  const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:true});
  const cellAt=(i,j)=>sheet[XLSX.utils.encode_cell({r:start.r+i,c:start.c+j})];
  const identifier=(i,j)=>{
   const cell=cellAt(i,j);
   if(cell?.t==='d'||cell?.t==='n'&&cell.z&&cell.z!=='General')return XLSX.utils.format_cell(cell);
   return matrix[i][j];
  };
  const priceError=(i,j)=>{
   const cell=cellAt(i,j);
   if(cell?.t==='e')return cell.w||'#ERROR';
   if(cell?.f&&cell.v==null)return '='+cell.f;
   return '';
  };
  if(formatted)matrix.forEach((row,i)=>row.forEach((_,j)=>{row[j]=String(identifier(i,j)??'');}));
  yield {name,matrix,rowNumber:i=>start.r+i+1,identifier,priceError};
 }
}
async function inspect(file,purpose){
 const ext=path.extname(file.originalname).toLowerCase();
 const size=(await fs.stat(file.path)).size;
 if(!size||size>zip.LIMITS.entry||!allowed[purpose]?.includes(ext))throw new Error('Nepodprta ali prevelika datoteka za izbrani namen.');
 if(ext==='.xml'){
  if(size>4*1024*1024)throw new Error('Največ 4 MB na račun XML.');
  xmlRoot(await fs.readFile(file.path,'utf8'));
 }else{
  if(!require('./upload-policy.cjs').checkUpload(file).ok)throw new Error('Neveljaven tip datoteke: '+file.originalname);
  if(ext==='.xlsx')return workbook(file);
  if(ext==='.pdf'){
   const bytes=await fs.readFile(file.path);
   if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||!bytes.subarray(-2048).includes(Buffer.from('%%EOF')))throw new Error('Neveljaven ali nepopoln PDF.');
  }
 }
 return size;
}
module.exports={allowed,xmlRoot,inspect,workbook,checkRange,readSheets};
