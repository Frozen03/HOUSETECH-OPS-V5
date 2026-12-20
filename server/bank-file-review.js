'use strict';
const fs=require('node:fs'),path=require('node:path'),zip=require('./bounded-zip');
function files(file,root){
 const ext=path.extname(file.originalname).toLowerCase(),allowed=['.xml','.csv','.xlsx','.xls','.pdf'];
 if(ext==='.zip')return zip.unpack(file,root,allowed);
 if(!allowed.includes(ext)||fs.statSync(file.path).size>zip.LIMITS.entry)throw new Error('Nepodprt ali prevelik bančni izpisek; največ 8 MB na datoteko.');
 return [file];
}
async function analyze(file,fallback){
 const ext=path.extname(file.originalname).toLowerCase(),bank=require('./bank-import');
 if(ext==='.xml'){
  const parsed=require('./bank-camt').parseCamt(fs.readFileSync(file.path,'utf8'));
  return bank.collect(parsed.transactions,parsed.accounts,file.originalname,fallback);
 }
 if(ext==='.pdf'){const parsed=require('./bank-dh-pdf').parse(await require('./pdf-layout').read(file));return bank.collect(parsed.transactions,parsed.accounts,file.originalname,fallback);}
 if(!require('./upload-policy.cjs').checkUpload(file).ok)throw new Error('Vsebina datoteke ne ustreza formatu izpiska.');
 if(ext==='.xlsx')await require('./import-files').workbook(file);
 const imports=require('./import-core'),transactions=ext==='.csv'?imports.csvTransactions(fs.readFileSync(file.path,'utf8')):imports.spreadsheetTransactions(file);
 return bank.collect(transactions,[],file.originalname,fallback);
}
module.exports={files,analyze};
