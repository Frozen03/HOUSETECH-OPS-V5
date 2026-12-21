'use strict';
const fields={'issued-documents':['type','no','customerName','customerVatId','customerAddress','date','dueDate','net','vatAmount','amount','paymentStatus','paidDate','duplicateAction','vatMode','reverseChargeVat'],customers:['name','vatId','address','post','email','phone'],received:['supplier','vatId','no','date','dueDate','net','vatAmount','amount','iban','reference','category','serviceDate','documentKind','currency','fxRate','fxDate','fxSource'],catalog:['name','uom','kind','proposedPrice','sku']};
function cleanDraft(batch,body){
 if(!body||!Array.isArray(body.selectedIds)||body.selectedIds.length>5000||!body.edits||typeof body.edits!=='object'||Array.isArray(body.edits))throw new Error('Neveljaven osnutek pregleda.');
 const rows=new Map(batch.rows.filter(r=>!r.applied&&!r.rejected&&(!r.duplicate||batch.purpose==='issued-documents')).map(r=>[r.id,r]));
 const selectedIds=[...new Set(body.selectedIds)];
 if(selectedIds.some(id=>!rows.has(id)))throw new Error('Predogled se je spremenil. Ponovno odpri paket.');
 const edits=Object.create(null);
 for(const [id,values] of Object.entries(body.edits)){
  if(!rows.has(id))continue;
  if(!values||typeof values!=='object'||Array.isArray(values))throw new Error('Neveljavne vrednosti osnutka.');
  const row=Object.create(null);
  for(const key of fields[batch.purpose]||[])if(Object.hasOwn(values,key)){
   const v=values[key];if(v!==null&&(typeof v!=='string'&&typeof v!=='number'||String(v).length>2000))throw new Error('Neveljavna vrednost osnutka.');row[key]=v;
  }
  if(batch.purpose==='issued-documents'&&Object.hasOwn(values,'items')){if(!Array.isArray(values.items)||values.items.length>500)throw new Error('Neveljavne postavke dokumenta.');row.items=values.items.map(x=>Object.fromEntries(['desc','uom','qty','price','vat','discount'].map(k=>{const v=x?.[k]??'';if(!['string','number'].includes(typeof v)||String(v).length>500)throw new Error('Neveljavna vrednost postavke.');return [k,v];})));}
  edits[id]=row;
 }
 if(body.skippedIds!==undefined&&(!Array.isArray(body.skippedIds)||body.skippedIds.length>5000))
  throw Error('Neveljaven seznam preskočenih vrstic.');
 const marked=new Set(selectedIds);
 const skippedIds=[...new Set(body.skippedIds||[])].filter(id=>rows.has(id)&&!marked.has(id));
 const activeRowId=rows.has(body.activeRowId)?body.activeRowId:null;
 return {selectedIds,edits,skippedIds,activeRowId};
}
const hasDraft=d=>Boolean(d&&(d.selectedIds?.length||d.skippedIds?.length||Object.keys(d.edits||{}).length));
module.exports={cleanDraft,hasDraft};
