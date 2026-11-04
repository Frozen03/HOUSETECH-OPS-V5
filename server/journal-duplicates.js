const crypto=require('crypto');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/(\d),(\d)/g,'$1.$2').replace(/(\d)\s*[x×]\s*(?=\d)/g,'$1 x ').replace(/[^\p{L}\p{N}.]+/gu,' ').trim().replace(/\s+/g,' ');
function rows(journal){
  if(Array.isArray(journal.objectEntries))return journal.objectEntries.flatMap((entry,e)=>(entry.materials||[]).map((material,m)=>({material,objectId:String(entry.objectId||''),key:`${e}:${m}`})));
  return (journal.materials||[]).map((material,m)=>({material,objectId:String(material.objectId||journal.objectId||''),key:`0:${m}`}));
}
function similar(a,b){
  if((a.ownership||'company')!==(b.ownership||'company'))return false;
  if(a.ownership==='own'&&a.ownerEmail!==b.ownerEmail)return false;
  if(a.id&&b.id&&a.id===b.id)return true;
  if(a.catalogId&&b.catalogId&&a.catalogId===b.catalogId)return true;
  const left=normalize(a.name),right=normalize(b.name);
  if(!left||!right)return false;
  if(left===right)return true;
  // Different cable dimensions, part numbers or ratings must not be conflated.
  if(JSON.stringify(left.match(/\d+(?:\.\d+)?/g)||[])!==JSON.stringify(right.match(/\d+(?:\.\d+)?/g)||[]))return false;
  const x=new Set(left.split(' ')),y=new Set(right.split(' '));
  return x.size>=2&&y.size>=2&&[...x].filter(t=>y.has(t)).length/new Set([...x,...y]).size>=.75;
}
function review({fields,projectId,email,jobs,baseline,decisions={},now=Date.now()}){
  if(!decisions||typeof decisions!=='object'||Array.isArray(decisions))decisions={};
  const current=rows(fields),old=baseline?rows(baseline):[];
  const conflicts=[],audit=[],remove=new Set();
  for(const row of current){
    const material=row.material;
    if(!material.name||!(Number(material.qty)>0))continue;
    // Editing hours, photos or activity must not re-review unchanged consumption.
    if(baseline&&baseline.projectId===projectId&&old.some(r=>r.key===row.key&&r.objectId===row.objectId&&hash(r.material)===hash(material)))continue;
    const matches=[];
    for(const job of jobs){
      if(job.id===baseline?.id||job.projectId!==projectId||String(job.email||'').toLowerCase()===email.toLowerCase())continue;
      for(const prior of rows(job)){
        if(prior.objectId!==row.objectId||!(Number(prior.material.qty)>0)||!similar(material,prior.material))continue;
        matches.push({jobId:job.id,employee:job.employee||job.email,date:job.dateISO||'',name:prior.material.name,qty:prior.material.qty,uom:prior.material.uom||'',sourceKey:prior.key});
      }
    }
    if(!matches.length)continue;
    matches.sort((a,b)=>a.jobId.localeCompare(b.jobId)||a.sourceKey.localeCompare(b.sourceKey));
    const token=hash({projectId,email,key:row.key,objectId:row.objectId,material,matches});
    const decision=Object.prototype.hasOwnProperty.call(decisions,token)?decisions[token]:undefined;
    if(typeof decision!=='boolean'){
      conflicts.push({token,objectId:row.objectId,material:{name:material.name,qty:material.qty,uom:material.uom||''},matches});
    }else{
      if(!decision)remove.add(row.key);
      audit.push({token,objectId:row.objectId,material:{...material},additionalConsumption:decision,reviewedBy:email,reviewedAt:now,previousJobIds:[...new Set(matches.map(m=>m.jobId))]});
    }
  }
  if(conflicts.length)return {conflicts};
  let result={...fields};
  if(Array.isArray(fields.objectEntries)){
    result.objectEntries=fields.objectEntries.map((entry,e)=>({...entry,materials:(entry.materials||[]).filter((_,m)=>!remove.has(`${e}:${m}`))}));
    result.materials=result.objectEntries.flatMap(entry=>entry.materials.map(m=>({...m,objectId:entry.objectId})));
  }else result.materials=(fields.materials||[]).filter((_,m)=>!remove.has(`0:${m}`));
  return {fields:result,audit,conflicts:[]};
}
module.exports={review,similar,rows};
