const fs=require('fs'),path=require('path');
const documentCheck=require('./legal/document-check');
const types=['invoice','proforma','advance','credit','offer','internal'];
function validateFiles(files){
 if(files.length>5)throw new Error('Izberi največ 5 datotek na pripravo.');
 let total=0;
 return files.map(file=>{
  const bytes=fs.readFileSync(file.path),ext=path.extname(file.originalname||'').toLowerCase();total+=bytes.length;
  if(bytes.length>25*1024*1024||total>50*1024*1024)throw new Error('Največ 25 MB na datoteko in 50 MB skupaj.');
  const mime=ext==='.pdf'&&bytes.subarray(0,5).toString()==='%PDF-'?'application/pdf':ext==='.png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':['.jpg','.jpeg'].includes(ext)&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':null;
  if(!mime)throw new Error('Izberi veljaven PDF, PNG ali JPG: '+file.originalname);
  return {file,bytes,mime};
 });
}
async function prepare(){
 throw new Error('Funkcija ni na voljo brez zunanje AI.');
}
function assessDocument(document){
 return documentCheck.checkDocument(document,{purpose:'preview'});
}
function assertCanIssue(document){
 return documentCheck.assertDocumentCanIssue(document);
}
module.exports={prepare,validateFiles,types,assessDocument,assertCanIssue};
