'use strict';
const fields={'issued-documents':['type','no','customerName','date','dueDate','net','vatAmount','amount'],customers:['name','vatId','address','post','email','phone'],received:['supplier','vatId','no','date','dueDate','net','vatAmount','amount','iban','reference','category'],catalog:['name','uom','kind','proposedPrice']};
function cleanDraft(batch,body){
 if(!body||!Array.isArray(body.selectedIds)||body.selectedIds.length>5000||!body.edits||typeof body.edits!=='object'||Array.isArray(body.edits))throw new Error('Neveljaven osnutek pregleda.');
 const rows=new Map(batch.rows.filter(r=>!r.applied&&!r.duplicate).map(r=>[r.id,r]));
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
  edits[id]=row;
 }
 return {selectedIds,edits};
}
module.exports={cleanDraft};
