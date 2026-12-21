'use strict';
const crypto=require('crypto');
const identity=require('./item-identity');

function clone(value){return JSON.parse(JSON.stringify(value));}
function owners(users){
  return Object.entries(users||{})
    .filter(([,user])=>user&&user.disabled!==true&&(user.roles||[]).some(role=>role==='Owner'||role==='CEO'))
    .map(([email])=>String(email).toLowerCase())
    .sort();
}
function requiredApprovals(users){return owners(users).length>1?2:1;}
function isOwner(users, email){return owners(users).includes(String(email||'').toLowerCase());}
function round(value){return Math.round((Number(value)||0)*100)/100;}
function immutableDoc(doc){
  const status=String(doc&&doc.status||'').toLowerCase();
  return status!==''&&status!=='osnutek'&&status!=='draft';
}
function normalizeMappings(mappings){
  if(!Array.isArray(mappings))return [];
  return mappings.map(row=>({fromId:String(row&&row.fromId||'').trim(),toId:String(row&&row.toId||'').trim()}));
}
function stateHash({catalog,materials=[],docs=[]}){
  return crypto.createHash('sha256').update(JSON.stringify([catalog,materials,docs])).digest('hex');
}
function planHash(catalog,mappings,context={}){
  const pairs=normalizeMappings(mappings).sort((a,b)=>a.fromId.localeCompare(b.fromId)||a.toId.localeCompare(b.toId));
  return crypto.createHash('sha256').update(stateHash({...context,catalog})).update(JSON.stringify(pairs)).digest('hex');
}
function quantityOf(item, materials){
  if(!item)return 0;
  if(Number.isFinite(Number(item.historicalQty))&&item.historicalQty!=='')return Number(item.historicalQty);
  const material=(materials||[]).find(row=>row&&row.id===item.materialId);
  return material?Number(material.qty)||0:0;
}
function validate(catalog, mappings,materials=[]){
  const items=catalog&&catalog.items||[];
  const ids=new Map(items.map(item=>[String(item.id||''),item]));
  const errors=[];
  if(!normalizeMappings(mappings).length)errors.push('Izberi postavki za preslikavo.');
  const fromIds=new Set(),groups=new Map();
  const stocks=new Map(materials.map(m=>[m.id,m]));
  for(const pair of normalizeMappings(mappings)){
    if(!pair.fromId||!pair.toId)errors.push('Manjka izvor ali cilj preslikave.');
    else if(pair.fromId===pair.toId)errors.push('Postavke ni mogoče preslikati nase.');
    else if(!ids.has(pair.fromId)||!ids.has(pair.toId))errors.push('Preslikava vsebuje neznano postavko.');
    else if(fromIds.has(pair.fromId))errors.push('Ista postavka je preslikana večkrat.');
    else {
      const a=ids.get(pair.fromId),b=ids.get(pair.toId);
      if([a,b].some(x=>x.mappedTo||x.active===false||x.archived||x.archivedAt))errors.push('Izberi dve aktivni postavki.');
      if(!groups.has(b.id))groups.set(b.id,[b]);
      groups.get(b.id).push(a);
      if(!identity.unitKey(a.uom)||!identity.unitKey(b.uom))errors.push('Pred preslikavo potrdi obe merski enoti.');
    }
    fromIds.add(pair.fromId);
  }
  for(const pair of normalizeMappings(mappings))if(fromIds.has(pair.toId))errors.push('Cilj preslikave ne sme biti hkrati izvor.');
  // Two sources can contradict one another even if the target has no model.
  // Validate all selected records and their stock links at every step.
  for(const group of groups.values()){
    const linked=group.map(c=>stocks.get(c.materialId)).filter(Boolean);
    const issues=identity.issuesIn([...group,...linked]);
    if(issues.length)errors.push(issues[0].message);
    const articles=group.map(c=>({...identity.describe(stocks.get(c.materialId)).fields,...identity.describe(c).fields}));
    for(const field of ['model','sku','gtin','brand']){
      if(articles.some(a=>a[field])&&articles.some(a=>!a[field]))errors.push('Pred preslikavo dopolni podatek · '+identity.labels[field]+'.');
    }
  }
  return [...new Set(errors)];
}
function preview(input){
  const catalog=input.catalog||{items:[]};
  const materials=input.materials||[];
  const docs=input.docs||[];
  const mappings=normalizeMappings(input.mappings);
  const errors=validate(catalog, mappings,materials);
  const byId=new Map((catalog.items||[]).map(item=>[String(item.id),item]));
  const pairs=mappings.map(pair=>{
    const from=byId.get(pair.fromId), to=byId.get(pair.toId);
    const historicalQty=quantityOf(from, materials);
    return {fromId:pair.fromId,toId:pair.toId,fromName:from&&from.name||'',toName:to&&to.name||'',historicalQty};
  });
  const preserved=new Map();
  for(const pair of pairs){
    const to=byId.get(pair.toId);
    const base=preserved.has(pair.toId)?preserved.get(pair.toId):quantityOf(to, materials);
    preserved.set(pair.toId, round(base+pair.historicalQty));
  }
  const affectedDrafts=[];
  let issuedUntouched=0;
  for(const doc of docs){
    if(!doc||typeof doc!=='object')continue;
    const hits=(doc.items||[]).filter(item=>item&&mappings.some(pair=>item.catalogId===pair.fromId||item.refId===pair.fromId));
    if(!hits.length)continue;
    if(immutableDoc(doc))issuedUntouched++;
    else affectedDrafts.push({id:doc.id,type:doc.type||'',references:hits.length});
  }
  return {
    planHash:planHash(catalog,mappings,input),
    requiredApprovals:requiredApprovals(input.users),
    activeOwners:owners(input.users).length,
    mappings:pairs,
    preservedQuantities:[...preserved].map(([toId,historicalQty])=>({toId,historicalQty})),
    affectedDrafts,
    issuedUntouched,
    deletes:0,
    errors,
    canApply:errors.length===0&&pairs.length>0
  };
}
function emptyStore(){return {plans:[],backups:[],audit:[]};}
function audit(store, entry){store.audit.push({at:new Date().toISOString(),...entry});}
function approve(store, users, actor, mappings, hash, catalog,context={}){
  const email=String(actor||'').toLowerCase();
  if(!isOwner(users, email))return {ok:false,status:403,error:'Samo Owner ali CEO lahko odobri čiščenje.'};
  if(owners(users).length<1)return {ok:false,status:403,error:'Ni aktivnega Owner ali CEO.'};
  if(planHash(catalog,mappings,context)!==hash)return {ok:false,status:409,error:'Odobritev ne ustreza temu predogledu.'};
  const errors=validate(catalog,mappings,context.materials);
  if(errors.length)return {ok:false,status:400,error:errors[0]};
  let plan=store.plans.find(row=>row.hash===hash&&row.status!=='applied');
  if(!plan){plan={id:crypto.randomUUID(),hash,mappings:normalizeMappings(mappings),approvals:[],status:'pending'};store.plans.push(plan);}
  if(plan.approvals.some(row=>row.email===email))return {ok:false,status:409,error:'Odobritev te osebe je že zabeležena.'};
  plan.approvals.push({email,at:new Date().toISOString()});
  const required=requiredApprovals(users);
  audit(store,{actor:email,action:'approve',planId:plan.id,backupId:'',counts:{approvals:plan.approvals.length,required}});
  return {ok:true,status:200,planId:plan.id,approvals:plan.approvals.length,required,ready:plan.approvals.length>=required};
}
function apply(store, snapshot, users, actor, mappings, hash){
  const email=String(actor||'').toLowerCase();
  if(!isOwner(users, email))return {ok:false,status:403,error:'Samo Owner ali CEO lahko izvede čiščenje.'};
  const current=planHash(snapshot.catalog,mappings,snapshot);
  if(current!==hash)return {ok:false,status:409,error:'Načrt se ne ujema s predogledom.'};
  const plan=store.plans.find(row=>row.hash===hash&&row.status!=='applied');
  const required=requiredApprovals(users);
  const distinct=new Set((plan&&plan.approvals||[]).map(row=>row.email).filter(address=>isOwner(users, address)));
  if(!plan||distinct.size<required)return {ok:false,status:403,error:'Premalo različnih odobritev Owner ali CEO.'};
  const errors=validate(snapshot.catalog, mappings,snapshot.materials);
  if(errors.length)return {ok:false,status:400,error:errors[0]};
  const catalog=clone(snapshot.catalog);
  const materials=clone(snapshot.materials||[]);
  const docs=clone(snapshot.docs||[]);
  const byId=new Map(catalog.items.map(item=>[String(item.id),item]));
  for(const pair of normalizeMappings(mappings)){
    const source=byId.get(pair.fromId), target=byId.get(pair.toId);
    const sourceQty=quantityOf(source, materials);
    const targetQty=quantityOf(target, materials);
    target.historicalQty=round(targetQty+sourceQty);
    target.mappedFrom=[...(target.mappedFrom||[]),{id:source.id,name:source.name||'',historicalQty:sourceQty}];
    target.aliases=[...new Set([...(target.aliases||[]),source.name].filter(Boolean))];
    target.priceHistory=[...(target.priceHistory||[]),...(source.priceHistory||[])];
    source.historicalQty=sourceQty;
    source.mappedTo=target.id;
    source.active=false;
    const sourceMaterial=materials.find(row=>row.id&&row.id===source.materialId);
    const targetMaterial=materials.find(row=>row.id&&row.id===target.materialId);
    if(sourceMaterial&&targetMaterial&&sourceMaterial!==targetMaterial){
      sourceMaterial.historicalQty=Number(sourceMaterial.qty)||0;
      targetMaterial.qty=round((Number(targetMaterial.qty)||0)+(Number(sourceMaterial.qty)||0));
      targetMaterial.lastFullQty=round((Number(targetMaterial.lastFullQty)||0)+(Number(sourceMaterial.lastFullQty)||0));
      sourceMaterial.qty=0;
    }
    for(const doc of docs){
      if(immutableDoc(doc))continue;
      for(const item of doc.items||[]){
        if(!item)continue;
        if(item.catalogId===pair.fromId)item.catalogId=pair.toId;
        if(item.refId===pair.fromId)item.refId=pair.toId;
      }
    }
  }
  const backup={id:crypto.randomUUID(),planId:plan.id,hash,createdAt:new Date().toISOString(),createdBy:email,catalog:snapshot.catalogText,materials:snapshot.materialsText,docs:snapshot.docsText};
  backup.digest=crypto.createHash('sha256').update(backup.catalog).update(backup.materials).update(backup.docs).digest('hex');
  store.backups.push({id:backup.id,planId:plan.id,hash,createdAt:backup.createdAt,createdBy:email,digest:backup.digest,after:stateHash({catalog,materials,docs})});
  plan.status='applied';
  plan.backupId=backup.id;
  audit(store,{actor:email,action:'apply',planId:plan.id,backupId:backup.id,counts:{mappings:normalizeMappings(mappings).length,deletes:0}});
  return {ok:true,status:200,backup,catalog,materials,docs,backupId:backup.id,planId:plan.id};
}
function rollback(store, users, actor, backup,current){
  const email=String(actor||'').toLowerCase();
  if(!isOwner(users, email))return {ok:false,status:403,error:'Samo Owner ali CEO lahko povrne katalog.'};
  if(!backup||typeof backup.catalog!=='string'||typeof backup.materials!=='string'||typeof backup.docs!=='string')return {ok:false,status:400,error:'Varnostna kopija ni popolna.'};
  const digest=crypto.createHash('sha256').update(backup.catalog).update(backup.materials).update(backup.docs).digest('hex');
  const registered=store.backups.find(row=>row.id===backup.id&&row.planId===backup.planId);
  if(!registered||registered.digest!==digest||registered.restoredAt||!current||registered.after!==stateHash(current))
    return {ok:false,status:409,error:'Povrnitev bi prepisala spremembe ali pa kopija ni preverljiva. Katalog, zaloga in dokumenti so ostali nespremenjeni.'};
  const presented=backup.digest;
  const digestOk=typeof presented==='string'&&/^[a-f0-9]{64}$/.test(presented)&&crypto.timingSafeEqual(Buffer.from(presented),Buffer.from(digest));
  if(!digestOk)return {ok:false,status:409,error:'Varnostna kopija je spremenjena.'};
  registered.restoredAt=new Date().toISOString();
  audit(store,{actor:email,action:'rollback',planId:backup.planId||'',backupId:backup.id||'',counts:{}});
  return {ok:true,status:200,catalog:backup.catalog,materials:backup.materials,docs:backup.docs};
}
module.exports={owners,requiredApprovals,isOwner,planHash,preview,approve,apply,rollback,emptyStore,immutableDoc};
