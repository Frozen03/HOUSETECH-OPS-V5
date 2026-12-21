'use strict';
const crypto=require('node:crypto');
const {journalDay}=require('./journal-date');
const {nameKey,unitKey}=require('./item-identity');

const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/(\d),(\d)/g,'$1.$2').replace(/(\d)\s*[x×]\s*(?=\d)/g,'$1 x ').replace(/[^\p{L}\p{N}.]+/gu,' ').trim().replace(/\s+/g,' ');
const key=value=>String(value??'').trim();
const account=value=>key(value).toLowerCase();

function rows(journal){
  if(Array.isArray(journal.objectEntries))return journal.objectEntries.flatMap((entry,e)=>(entry.materials||[]).map((material,m)=>({material,objectId:String(entry.objectId||''),key:e+':'+m})));
  return (journal.materials||[]).map((material,m)=>({material,objectId:String(material.objectId||journal.objectId||''),key:'0:'+m}));
}

// Build once from the current stock and price list. An old code is a reference,
// never a reason to rename a live stock article or rewrite a historical line.
function resolver(materials=[],catalog={}){
  const ids=new Map(),names=new Map(),links=new Map(),aliases=new Map(Object.entries(catalog.aliases||{}));
  function put(map,ref,id){
    if(!ref)return;
    map.set(ref,map.has(ref)&&map.get(ref)!==id?null:id);
  }
  for(const item of materials){
    if(!item.id||item.active===false||item.mappedTo||item.archived||item.archivedAt)continue;
    for(const id of [item.id,...(item.aliasIds||[])])put(ids,key(id),item.id);
    for(const raw of [item.name,...(item.aliasNames||[])]){
      const name=nameKey(raw);
      if(!name)continue;
      if(!names.has(name))names.set(name,new Map());
      const byUnit=names.get(name);
      put(byUnit,'*',item.id);
      if(item.uom)put(byUnit,unitKey(item.uom),item.id);
    }
  }
  for(const old of catalog.mergedItems||[]){
    if(old.id&&old.mergedInto&&!aliases.has(old.id))aliases.set(old.id,old.mergedInto);
  }
  for(const c of Array.isArray(catalog)?catalog:catalog.items||[]){
    if(c.kind!=='MATERIAL')continue;
    if(c.mappedTo&&!aliases.has(c.id))aliases.set(c.id,c.mappedTo);
    if(c.active===false||c.archived||c.archivedAt||c.mappedTo)continue;
    if(c.materialId)put(links,key(c.id),ids.get(key(c.materialId))??null);
  }
  function catalogStock(ref){
    if(!ref)return undefined;
    const seen=new Set();
    while(aliases.has(ref)){
      const next=key(aliases.get(ref));
      if(next===ref)break;
      if(seen.has(ref))return null;
      seen.add(ref);ref=next;
    }
    return links.get(ref);
  }
  return material=>{
    if(!material||material.ownership==='own')return null;
    const refs=[
      ids.get(key(material.materialId)),ids.get(key(material.id)),
      catalogStock(key(material.catalogId)),catalogStock(key(material.refId))
    ].filter(id=>id!==undefined);
    if(refs.length)return refs.every(id=>id===refs[0])?refs[0]:null;
    const byUnit=names.get(nameKey(material.name));
    if(!byUnit)return null;
    const uom=unitKey(material.uom);
    return byUnit.get(uom&&byUnit.size>1?uom:'*')??null;
  };
}

function similar(a,b){
  if((a.ownership||'company')!==(b.ownership||'company'))return false;
  if(a.ownership==='own'&&(!a.ownerEmail||account(a.ownerEmail)!==account(b.ownerEmail)))return false;
  if(a.uom&&b.uom&&unitKey(a.uom)!==unitKey(b.uom))return false;
  const stockA=a.materialId||a.id,stockB=b.materialId||b.id;
  const catalogA=a.catalogId||a.refId,catalogB=b.catalogId||b.refId;
  if(stockA&&stockB&&stockA===stockB||catalogA&&catalogB&&catalogA===catalogB)return true;
  if(stockA&&stockB||catalogA&&catalogB)return false;
  const left=normalize(a.name),right=normalize(b.name);
  if(!left||!right)return false;
  if(left===right)return true;
  // Different cable dimensions, part numbers or ratings must not be conflated.
  if(JSON.stringify(left.match(/\d+(?:\.\d+)?/g)||[])!==JSON.stringify(right.match(/\d+(?:\.\d+)?/g)||[]))return false;
  const x=new Set(left.split(' ')),y=new Set(right.split(' '));
  return x.size>=2&&y.size>=2&&[...x].filter(t=>y.has(t)).length/new Set([...x,...y]).size>=.75;
}

// Both clocks are Ljubljana wall times. The date comes from the chosen work
// day, or the Ljubljana date of a legacy timestamp. UTC here only numbers
// calendar days. Neither the host timezone nor a daylight-saving shift moves a date.
function when(job){
  const date=journalDay(job),timeFrom=key(job.timeFrom),timeTo=key(job.timeTo);
  const minutes=value=>{
    const m=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
    return m?Number(m[1])*60+Number(m[2]):null;
  };
  const day=Date.parse(date+'T00:00:00Z')/60000;
  const from=minutes(timeFrom),to=timeTo==='24:00'?1440:minutes(timeTo);
  const start=from??to,end=to??from;
  const invalid=!!(timeFrom&&from==null||timeTo&&to==null);
  return {date,timeFrom,timeTo,invalid,start:start==null?null:day+start,
    end:end==null?null:day+end+(end<start?1440:0)};
}
function overlaps(a,b){
  if(!a.date||!b.date||a.invalid||b.invalid)return false;
  if(a.start==null||b.start==null)return a.start===b.start&&a.date===b.date;
  if(a.start===b.start)return true;
  return a.start<b.start?b.start<a.end:a.start<b.end;
}

function review({fields,projectId,email,jobs,baseline,slot=fields,materials,catalog,actor=email,decisions={},now=Date.now()}){
  if(!decisions||typeof decisions!=='object'||Array.isArray(decisions))decisions={};
  const current=rows(fields),conflicts=[],audit=[],remove=new Set();
  const interval=when(slot),before=baseline&&when(baseline);
  let lookup;
  const resolve=m=>(lookup??=resolver(materials,catalog))(m);
  // A multiset preserves unchanged quantities across reordered object blocks.
  // One old row may exempt at most one incoming row.
  const unchanged=new Map();
  function usage(row){
    const m=row.material;
    return JSON.stringify([row.objectId,m.ownership||'company',account(m.ownerEmail),
      resolve(m)||[m.materialId||m.id,m.catalogId||m.refId,nameKey(m.name)],unitKey(m.uom),Number(m.qty)]);
  }
  if(baseline&&baseline.projectId===projectId&&before.date===interval.date&&
      before.start===interval.start&&before.end===interval.end&&!before.invalid&&!interval.invalid){
    for(const old of rows(baseline)){
      const id=usage(old);
      unchanged.set(id,(unchanged.get(id)||0)+1);
    }
  }
  const changed=current.filter(row=>{
    const m=row.material;
    if(!m.name||!(Number(m.qty)>0)||m.ownership==='own')return false;
    const id=usage(row),count=unchanged.get(id)||0;
    if(!count)return true;
    unchanged.set(id,count-1);
    return false;
  });
  const byObject=new Map(changed.map(row=>[row.objectId,[]]));
  if(changed.length)for(const job of jobs){
    if((baseline?.id&&job.id===baseline.id)||job.projectId!==projectId||account(job.email)===account(email))continue;
    const priorTime=when(job);
    if(!overlaps(priorTime,interval))continue;
    for(const prior of rows(job)){
      if(!byObject.has(prior.objectId)||!(Number(prior.material.qty)>0)||prior.material.ownership==='own')continue;
      byObject.get(prior.objectId).push({job,prior,priorTime,id:resolve(prior.material)});
    }
  }
  for(const row of changed){
    const material=row.material,currentId=resolve(material);
    const sources=[];
    for(const {job,prior,priorTime,id} of byObject.get(row.objectId)){
      const m=prior.material;
      if(currentId&&id?currentId!==id:!similar(material,m))continue;
      const match={jobId:job.id,employee:job.employee||job.email,date:priorTime.date,
        timeFrom:priorTime.timeFrom,timeTo:priorTime.timeTo,name:m.name,qty:m.qty,uom:m.uom||'',sourceKey:prior.key};
      sources.push({match,id,email:account(job.email),material:m});
    }
    if(!sources.length)continue;
    sources.sort((a,b)=>String(a.match.jobId).localeCompare(String(b.match.jobId))||a.match.sourceKey.localeCompare(b.match.sourceKey));
    // Internal source IDs and identity evidence bind the decision, but are not
    // exposed in the public warning returned to the other employee.
    const token=hash({projectId,email,actor,editing:baseline?.id,interval,key:row.key,
      objectId:row.objectId,currentId,material,sources});
    const matches=sources.map(s=>s.match);
    const decision=Object.hasOwn(decisions,token)?decisions[token]:undefined;
    if(typeof decision!=='boolean'){
      conflicts.push({token,objectId:row.objectId,material:{name:material.name,qty:material.qty,uom:material.uom||''},matches});
    }else{
      if(!decision)remove.add(row.key);
      audit.push({token,objectId:row.objectId,material:{...material},additionalConsumption:decision,reviewedBy:actor,reviewedAt:now,previousJobIds:[...new Set(matches.map(m=>m.jobId).filter(Boolean))]});
    }
  }
  if(conflicts.length)return {conflicts};
  const result={...fields};
  if(Array.isArray(fields.objectEntries)){
    result.objectEntries=fields.objectEntries.map((entry,e)=>({...entry,materials:(entry.materials||[]).filter((_,m)=>!remove.has(e+':'+m))}));
    result.materials=result.objectEntries.flatMap(entry=>entry.materials.map(m=>({...m,objectId:entry.objectId})));
  }else result.materials=(fields.materials||[]).filter((_,m)=>!remove.has('0:'+m));
  return {fields:result,audit,conflicts:[]};
}
module.exports={review,similar,rows,resolver};
