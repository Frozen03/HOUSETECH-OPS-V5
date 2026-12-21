'use strict';
const crypto=require('node:crypto');
const review=require('./material-review');
// JSONB can reorder object keys on reload. Preserve array order and compare values.
function ordered(key,value){
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
}
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value,ordered)).digest('hex');
const originalRefs=space=>({recipes:space.recipes,pzi:space.pzi,meetings:space.meetings});
const refs=space=>({...originalRefs(space),confirmedAliases:space.confirmedAliases,catalogReviews:space.catalogReviews,referenceReview:space.referenceReview});
const revision=(data,space,history)=>digest([data,refs(space),history]);
function legacyRevision(data,space,history){
 // Older publications did not track settlements. Never assume they predate the change.
 if(history.workSettlements?.length||history.settlementEditors?.length)
  throw Error('Stara kopija ne vključuje podatkov o obračunih. Preveri obračune in ročno uskladi zalogo.');
 return digest([data,originalRefs(space),{jobs:history.jobs,docs:history.docs}]);
}
// Work on copies. Never update journal entries or documents to point to a different article.
function prepare(rows,before,space,history,email,learn){
 const data=structuredClone(before),id=crypto.randomUUID(),at=Date.now();
 const result=review.apply(rows,{materials:data.materials,catalog:data.catalog.items,prices:data.prices.byId},email,{requireTarget:true});
 data.materials=result.materials;data.catalog.items=result.catalog;data.prices.byId=result.prices;
 data.catalog.mergedItems=[...(data.catalog.mergedItems||[]),...result.archived];
 // Resolve older chains only when the current merge touches their destination.
 const aliases=data.catalog.aliases||{},remapped={...result.catalogAliases};
 for(const [old,first] of Object.entries(aliases)){
  if(Object.hasOwn(remapped,old))continue;
  const seen=new Set([old]);
  let target=first;
  while(Object.hasOwn(aliases,target)&&!Object.hasOwn(remapped,target)&&!seen.has(target)){
   seen.add(target);
   target=aliases[target];
  }
  if(Object.hasOwn(remapped,target))for(const id of seen)remapped[id]=remapped[target];
 }
 data.catalog.aliases={...aliases,...remapped};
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
  if(!value||typeof value!=='object'||value.revokedAt)return;
  for(const [key,v]of Object.entries(value)){
   if(key==='history'||key==='priceHistory')continue;
   if(['catalogId','existingId','suggestedCatalogId'].includes(key)&&Object.hasOwn(remapped,v))value[key]=remapped[v];
   else if(key==='materialId'&&Object.hasOwn(result.materialAliases,v))value[key]=result.materialAliases[v];
   else if(v&&typeof v==='object')remap(v);
  }
 }
 remap(references);
 const backup=structuredClone({id,at,data:before,references:refs(space)});
 const marker={id,at,version:2,backupDigest:digest(backup),after:revision(data,references,history)};
 const audit={id,at,by:email,action:'publish',targets:rows.map(r=>r.targetKey||null),adjustments:changes};
 const next={...space,...references,materialReview:null,materialReviews:[],materialUndo:marker,materialAudit:[...(space.materialAudit||[]),audit]};
 return {data,next,backup};
}
function restore(id,backup,current,space,history,email){
 const marker=space.materialUndo;
 if(!marker||marker.id!==id||!backup||backup.id!==id||marker.backupDigest!==digest(backup))throw Error('Kopija ni več veljavna.');
 const after=marker.version==null?legacyRevision(current,space,history):revision(current,space,history);
 if(marker.after!==after)throw Error('Po uskladitvi so se spremenili zaloga, cene, dokumenti ali povezave. Povrnitev je ustavljena, da se ohranijo novejši zapisi.');
 const audit={id,at:Date.now(),by:email,action:'restore'};
 return {data:backup.data,next:{...space,...backup.references,materialReview:null,materialReviews:[],materialUndo:null,materialAudit:[...(space.materialAudit||[]),audit]}};
}
module.exports={prepare,restore};
