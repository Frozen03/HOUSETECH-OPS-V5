'use strict';
const X=require('@e965/xlsx');
const metadata=['SKU','Znamka','Model','GTIN','Opis'];
const attributes=x=>[x.sku,x.brand,x.model,x.gtin,x.description];
function workbook(kind,c){
 let headers,rows,name;
 if(kind==='customers'){
  name='Stranke';headers=['Naziv','Davčna številka','Naslov','Pošta','Email','Telefon'];
  rows=c.customers().map(x=>[x.name,x.vatId,x.address,x.post,x.email,x.phone]);
 }else if(kind==='materials'){
  name='Cenik materiala';headers=['Naziv','Kategorija','Enota','Zaloga','Cena brez DDV',...metadata];
  const prices=c.materialPrices?.()||{};
  rows=c.materials().filter(x=>!x.mergedInto&&!x.archivedAt).map(x=>[x.name,x.category,x.uom,x.qty,x.price??prices[x.id],...attributes(x)]);
 }else if(kind==='catalog'){
  name='Cenik';headers=['Naziv','Vrsta','Kategorija','Enota','Cena brez DDV','DDV',...metadata];
  rows=c.catalog().items.filter(x=>x.active!==false&&!x.archivedAt&&!x.archived).map(x=>[x.name,x.kind,x.category,x.uom,x.activePrice,x.vat,...attributes(x)]);
 }else throw Error('Neznan seznam za izvoz.');
 if(rows.length>5000)throw Error('Za Excel razdeli seznam nad 5000 vrstic ali uporabi CSV.');
 const book=X.utils.book_new();
 // Restrict cells to values. Never interpret a user-supplied object as a workbook cell.
 // Numeric-looking IDs (including historical numeric values) must stay text.
 const numeric=new Set(['Zaloga','Cena brez DDV','DDV']);
 const data=rows.map(row=>row.map((v,i)=>{
  if(typeof v==='number'&&Number.isFinite(v))return numeric.has(headers[i])?v:String(v);
  return typeof v==='string'?v:'';
 }));
 const sheet=X.utils.aoa_to_sheet([headers,...data]);
 sheet['!cols']=headers.map((h,i)=>({wch:i===0?36:20}));
 X.utils.book_append_sheet(book,sheet,name);
 return X.write(book,{type:'buffer',bookType:'xlsx',compression:true});
}
module.exports={workbook};
