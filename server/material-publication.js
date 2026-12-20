'use strict';
const crypto=require('node:crypto');
const review=require('./material-review');
// JSONB can reorder object keys on reload. Preserve array order and compare values.
function ordered(key,value){
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
}
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value,ordered)).digest('hex');
const refs=space=>({recipes:space.recipes,pzi:space.pzi,meetings:space.meetings});
const revision=(data,space,history)=>digest([data,refs(space),history]);
// Work on copies. Never update journal entries or documents to point to a different article.
function prepare(rows,before,space,history,email,learn){
 const data=structuredClone(before),id=crypto.randomUUID(),at=Date.now();
 const result=review.apply(rows,{materials:data.materials,catalog:data.catalog.items,prices:data.prices.byId},email);
 data.materials=result.materials;data.catalog.items=result.catalog;data.prices.byId=result.prices;
 data.catalog.mergedItems=[...(data.catalog.mergedItems||[]),...result.archived];
 data.catalog.aliases={...(data.catalog.aliases||{}),...result.catalogAliases};
 for(const item of data.pending)if(Object.hasOwn(result.materialAliases,item.materialId))item.materialId=result.materialAliases[item.materialId];
 for(const tx of data.movements){
  const next=Object.hasOwn(result.materialAliases,tx.materialId)?result.materialAliases[tx.materialId]:null;
  if(next&&next!==tx.materialId){tx.originalMaterialId||=tx.materialId;tx.materialId=next;}
 }
 const changes=result.adjustments.map(a=>({...a,id:crypto.randomUUID(),ts:at,source:{type:'material-review',id}}));
 data.movements.push(...changes);
 for(const row of rows)learn(data.rules,{type:'material-review',from:row.variants.map(x=>x.name).join(' | '),to:row.name,uom:row.uom,category:row.category});
 const references=structuredClone(refs(space));
 function remap(value){
  if(!value||typeof value!=='object')return;
  for(const [key,v]of Object.entries(value)){
   if(key==='catalogId'&&Object.hasOwn(result.catalogAliases,v))value[key]=result.catalogAliases[v];
   else if(v&&typeof v==='object')remap(v);
  }
 }
 remap(references);
 const backup={id,at,data:before,references:refs(space)};
 const marker={id,at,backupDigest:digest(backup),after:revision(data,references,history)};
 const audit={id,at,by:email,action:'publish',targets:rows.map(r=>r.targetKey||null),adjustments:changes};
 const next={...space,...references,materialReview:null,materialUndo:marker,materialAudit:[...(space.materialAudit||[]),audit]};
 return {data,next,backup};
}
function restore(id,backup,current,space,history,email){
 const marker=space.materialUndo;
 if(!marker||marker.id!==id||!backup||backup.id!==id||marker.backupDigest!==digest(backup))throw Error('Kopija ni več veljavna.');
 if(marker.after!==revision(current,space,history))throw Error('Po združitvi so se podatki spremenili. Povrnitev je ustavljena, da se ohranijo novejši zapisi.');
 const audit={id,at:Date.now(),by:email,action:'restore'};
 return {data:backup.data,next:{...space,...backup.references,materialReview:null,materialUndo:null,materialAudit:[...(space.materialAudit||[]),audit]}};
}
module.exports={prepare,restore};
