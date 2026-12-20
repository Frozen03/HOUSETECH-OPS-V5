const fs=require('fs'),path=require('path'),XLSX=require('@e965/xlsx');
const imports=require('./import-core'),core=require('./v5-core');
function kind(name){return /monta|vezav|vrtan|izved|merit|program|priklop|nastavit|demonta|prevoz|izdelav|dolblj/i.test(name)?'STORITVE':'MATERIAL';}
async function extract(file){
 const ext=path.extname(file.originalname||file.path).toLowerCase(),rows=[];
 if(['.xlsx','.xls','.csv'].includes(ext)){
  if(ext==='.xlsx'&&!file.workbookChecked)await require('./import-files').workbook(file);
  const wb=XLSX.readFile(file.path,{cellDates:true,sheetRows:20001});

  for(const sheetName of wb.SheetNames){
   if(/strank/i.test(sheetName))continue;
   require("./import-files").checkRange(wb.Sheets[sheetName]);
   const matrix=XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{header:1,defval:''});let cols;
   for(let i=0;i<matrix.length;i++){
    const row=matrix[i],h=row.map(core.norm);
    const name=h.findIndex(x=>['postavka','naziv','material','opis','description'].includes(x)||x.startsWith('opis ')||x.startsWith('naziv ')),uom=h.findIndex(x=>['em','enota','unit'].includes(x)),price=h.findIndex(x=>/^cena|^price/.test(x)),qty=h.findIndex(x=>['kolicina','qty','quantity'].includes(x));
    if(name>=0&&uom>=0&&(price>=0||qty>=0)){cols={name,uom,price,qty,discount:h.findIndex(x=>x==='popust'),kind:h.indexOf('vrsta'),category:h.findIndex(x=>x==='skupina blaga'||x==='kategorija'),description:h.indexOf('opis'),sku:h.findIndex(x=>['sku','sifra','sifra artikla','article number','part number'].includes(x)),brand:h.findIndex(x=>['znamka','proizvajalec','brand','manufacturer'].includes(x)),model:h.findIndex(x=>['model','tip modela','model number'].includes(x)),gtin:h.findIndex(x=>['ean','gtin','barcode'].includes(x))};continue;}
    if(!cols)continue;const title=String(row[cols.name]||'').replace(/\s+/g,' ').trim(),p=cols.price<0||row[cols.price]==null||String(row[cols.price]).trim()===''?null:imports.money(row[cols.price]),u=core.unit(row[cols.uom]);
    if(!title||title==='0'||!row[cols.uom]||row[cols.uom]===0||(p!=null&&(!Number.isFinite(p)||p<0))||/vsota|skupaj|ddv|prejemnik/i.test(title))continue;
    const discount=cols.discount<0?0:typeof row[cols.discount]==='number'?row[cols.discount]*100:imports.money(String(row[cols.discount]).replace('%',''));
    const explicit=String(row[cols.kind]||'').trim().toUpperCase();
    const known=['MATERIAL','STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ','OSTALO'];
    rows.push({name:title,description:cols.description>=0&&cols.description!==cols.name?String(row[cols.description]||''):'',kind:known.includes(explicit)?explicit:/cenik storitev/i.test(sheetName)?'STORITVE':/cenik material/i.test(sheetName)?'MATERIAL':kind(title),uom:u,price:p,qty:cols.qty>=0?core.amount(row[cols.qty]):null,discount:discount||0,category:cols.category>=0?String(row[cols.category]||''):'',...Object.fromEntries(['sku','brand','model','gtin'].filter(k=>cols[k]>=0&&String(row[cols[k]]??'').trim()).map(k=>[k,String(row[cols[k]]).trim()])),sourceFile:file.originalname,sourceSheet:sheetName,sourceRow:i+1,referenceCatalog:/cenik/i.test(sheetName),confidence:'structured'});
   }
  }
 }else{
  const text=await imports.documentText(file),lines=text.split(/\r?\n/);let active=false,pending=[];
  for(let i=0;i<lines.length;i++){
   const line=lines[i].trim();if(/(?:POSTAVKA|OPIS|NAZIV).*?(?:KOLIČINA|ENOTA|\bEM\b)/i.test(line)){active=true;continue;}if(!active)continue;if(/^VSOTA|^SKUPAJ|^DDV\b/i.test(line)){active=false;continue;}
   const m=line.match(/^(.*?)\s*(\d+(?:[.,]\d+)?)\s+(kos|kom|kpl|m²|m2|m|h|km|kg)(?=\s|$)(?:\s+([\d.,]+)\s*(?:€|EUR)?)?(?:\s+(\d+(?:[.,]\d+)?)\s*%)?/i);
   if(m){const title=[...pending,m[1]].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();pending=[];if(!title)continue;
    const p=m[4]===undefined?null:imports.money(m[4]);if(p!=null&&!Number.isFinite(p))continue;
    rows.push({name:title,description:'',kind:kind(title),uom:core.unit(m[3]),price:p,qty:imports.money(m[2]),discount:m[5]?imports.money(m[5]):0,sourceFile:file.originalname,sourceRow:i+1,referenceCatalog:false,confidence:'review'});
   }else if(line&&!/^Stran\b|^\d+\s*\/\s*\d+$/.test(line))pending.push(line);
  }
 }
 return rows;
}
const {catalogProposal}=require('./catalog-review-core');
function previewDocument(document){
 return require('./legal/document-check').checkDocument(document,{purpose:'preview'});
}
module.exports={extract,catalogProposal,previewDocument};
