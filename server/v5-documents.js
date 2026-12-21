'use strict';
const path=require('node:path');
const imports=require('./import-core'),core=require('./v5-core');
const {readSheets}=require('./import-files');
function kind(name){return /monta|vezav|vrtan|izved|merit|program|priklop|nastavit|demonta|prevoz|izdelav|dolblj/i.test(name)?'STORITVE':'MATERIAL';}

function columns(row){
 const h=row.map(core.norm);
 const find=(...names)=>h.findIndex(x=>names.includes(x));
 let name=find('postavka','naziv','material','name');
 if(name<0)name=h.findIndex(x=>['opis','description'].includes(x)||x.startsWith('opis ')||x.startsWith('naziv '));
 const uom=find('em','enota','unit'),price=h.findIndex(x=>/^cena|^price/.test(x)),qty=find('kolicina','qty','quantity');
 if(name<0||uom<0||(price<0&&qty<0))return null;
 return {name,uom,price,qty,stock:find('zaloga','stock'),discount:find('popust'),kind:find('vrsta'),
  category:find('skupina blaga','kategorija'),description:find('opis','description'),
  sku:find('sku','sifra','sifra artikla','article number','part number'),
  brand:find('znamka','proizvajalec','brand','manufacturer'),model:find('model','tip modela','model number'),
  gtin:find('ean','gtin','barcode')};
}

async function extract(file){
 const ext=path.extname(file.originalname||file.path).toLowerCase(),rows=[];
 if(['.xlsx','.xls','.csv'].includes(ext)){
  for await(const {name:sheetName,matrix,rowNumber,identifier,priceError} of readSheets(file)){
   if(/strank/i.test(sheetName))continue;
   let cols;
   for(let i=0;i<matrix.length;i++){
    const row=matrix[i],header=columns(row);
    if(header){cols=header;continue;}
    if(!cols)continue;
    const title=String(row[cols.name]??'').replace(/\s+/g,' ').trim();
    if(!title||title==='0'||!row[cols.uom]||/^(vsota|skupaj|ddv|prejemnik)\b/i.test(title))continue;
    const rawPrice=cols.price<0?'':priceError?.(i,cols.price)||row[cols.price];
    const attributes={};
    for(const key of ['sku','brand','model','gtin']){
     if(cols[key]<0)continue;
     const value=String(identifier(i,cols[key])??'').trim();
     if(value)attributes[key]=value;
    }
    const discount=cols.discount<0?0:typeof row[cols.discount]==='number'?row[cols.discount]*100:imports.money(String(row[cols.discount]).replace('%',''));
    const explicit=String(row[cols.kind]||'').trim().toUpperCase();
    rows.push({
     name:title,description:cols.description>=0&&cols.description!==cols.name?String(row[cols.description]??''):'',
     kind:imports.kinds.includes(explicit)?explicit:/cenik storitev/i.test(sheetName)?'STORITVE':/cenik material/i.test(sheetName)?'MATERIAL':kind(title),
     uom:core.unit(row[cols.uom]),...imports.catalogPrice(rawPrice),sourcePrice:String(rawPrice??''),
     qty:cols.qty>=0?core.amount(row[cols.qty]):null,
     ...(cols.stock>=0?{sourceStock:String(row[cols.stock]??'')}:{}),
     discount:discount||0,category:cols.category>=0?String(row[cols.category]??''):'',...attributes,
     sourceFile:file.originalname,sourceSheet:sheetName,sourceRow:rowNumber(i),
     referenceCatalog:/cenik/i.test(sheetName),confidence:'structured'
    });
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
