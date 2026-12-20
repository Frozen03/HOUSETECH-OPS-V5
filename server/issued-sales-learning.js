'use strict';
// Only confirmed, non-cancelled issued invoices may contribute sale-price proposals.
const identity=require('./item-identity');
function saleRows(document,catalog=[]){
 if(document?.type!=='invoice'||!['Izdano','Plačano'].includes(document.status)||!Array.isArray(document.items))return [];
 return document.items.filter(i=>i.type==='item'&&String(i.desc||i.name||'').trim()&&String(i.uom||'').trim()&&Number.isFinite(i.price)&&i.price>=0&&Number.isFinite(i.qty)&&i.qty>0).map(i=>{
  const name=String(i.desc||i.name).trim(),service=/^(?:h|ura|ur)$/i.test(i.uom)||/\b(?:montaž|montaža|vezava|vrtanje|izvedba|meritev|meritve|programiranje|priklop|nastavitev|demontaža|prevoz|izdelava|delo|servis|vzdrževanje|najem|svetovanje|čiščenje|inštalacija|namestitev)/i.test(name);
  const matches=catalog.filter(x=>identity.nameKey(x.name)===identity.nameKey(name)&&identity.unitKey(x.uom)===identity.unitKey(i.uom));
  const kind=matches.length===1&&['MATERIAL','STORITVE','DELO','PREVOZ','MERITVE','PROGRAMIRANJE','OSTALO'].includes(matches[0].kind)?matches[0].kind:service?'STORITVE':'MATERIAL';
  return {...identity.properties(i),name,originalName:name,uom:i.uom,kind,price:i.price,qty:i.qty,discount:i.discount||0,date:document.date,documentNo:document.no,referenceCatalog:false,sourceType:'historical-sale'};
 });
}
const purchaseBatch=batch=>batch?.purpose==='catalog'&&(batch.sourceType==='purchase-cost'||batch.rows?.some(r=>r.sourceType==='purchase-cost'));
module.exports={saleRows,purchaseBatch};
