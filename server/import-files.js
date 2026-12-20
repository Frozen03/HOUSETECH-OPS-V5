'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const zip=require('./bounded-zip');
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
function checkRange(sheet){
 if(!sheet?.['!ref'])return;
 const {s,e}=require('@e965/xlsx').utils.decode_range(sheet['!ref']);
 if(e.r>=20000||e.c>=256||(e.r-s.r+1)*(e.c-s.c+1)>500000)throw new Error('Razdeli preglednico na manjše liste.');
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
module.exports={allowed,xmlRoot,inspect,workbook,checkRange};
