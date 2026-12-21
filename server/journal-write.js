'use strict';
const crypto=require('node:crypto');
const {resolver,rows}=require('./journal-duplicates');

function stable(value){
 if(Array.isArray(value))return value.map(stable);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
 return value;
}
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function receipt(req){
 const raw=req.headers?.['idempotency-key']?.trim();
 if(!raw)return null; // older clients
 const {materialDuplicateDecisions,...content}=req.body||{};
 return {key:digest([req.user.email,req.method,req.params?.id||'',raw]),payload:digest(stable(content))};
}

// Preserve the actual price of each old line once, even when two rows use
// the same article. Never take company pricing or accounting fields from HTTP.
function companyLine(materials,catalog,catalogMaterial,baseline){
 const resolve=resolver(materials,catalog),byId=new Map(materials.map(m=>[m.id,m]));
 const old=new Map();
 const key=(m,objectId)=>JSON.stringify([objectId||'',resolve(m)||[m.name,m.uom]]);
 for(const {objectId,material:m} of rows(baseline||{})){
  if(m.ownership==='own')continue;
  const id=key(m,objectId);
  if(!old.has(id))old.set(id,[]);
  const flat=m.price==null&&baseline.objectEntries?(baseline.materials||[]).filter(f=>
    f.ownership!=='own'&&f.objectId===objectId&&key(f,objectId)===id):[];
  old.get(id).push(flat.length===1?{...m,price:flat[0].price}:m);
 }
 return (m,objectId)=>{
  const name=String(m.name||'').trim(),qty=Number(String(m.qty??'').replace(',','.'));
  if(!name||!Number.isFinite(qty)||qty<=0)throw Error('Vnesi naziv in pozitivno količino materiala.');
  const hit=byId.get(resolve(m)),listed=hit&&catalogMaterial(hit);
  const original=old.get(key(m,objectId))?.shift();
  const price=original?original.price??null:listed?.price??null;
  return {...original,name:original?.name||hit?.name||name,qty,uom:original?.uom||hit?.uom||String(m.uom||'kos').trim(),
   ...(hit?{id:hit.id,materialId:hit.id}:{}),...(listed?.catalogId?{catalogId:listed.catalogId}:{}),
   price,ownership:'company',ownerEmail:''};
 };
}
module.exports={receipt,companyLine};
