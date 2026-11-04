const key=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
function rank(materials,transactions,jobs){
  const byId=new Map(materials.map(m=>[m.id,m])),byName=new Map(),scores=new Map(),covered=new Set();
  for(const m of materials)for(const name of [m.name,...(m.aliasNames||[])])byName.set(key(name),m);
  const find=item=>byId.get(item.materialId||item.id)||byName.get(key(item.name));
  const record=(m,time)=>{const old=scores.get(m.id)||{count:0,last:0};old.count++;old.last=Math.max(old.last,Number(time)||0);scores.set(m.id,old);};
  for(const tx of transactions||[]){
    const m=find(tx);if(!m||Number(tx.qtyDelta)===0)continue;
    record(m,tx.ts);if(tx.source?.jobId)covered.add(tx.source.jobId+'|'+m.id);
  }
  for(const job of jobs||[]){
    const rows=Array.isArray(job.objectEntries)?job.objectEntries.flatMap(entry=>entry.materials||[]):job.materials||[];
    const seen=new Set();for(const row of rows){
      if(row.ownership==='own'||!(Number(row.qty)>0))continue;
      const m=find(row);if(!m||seen.has(m.id)||covered.has(job.id+'|'+m.id))continue;
      seen.add(m.id);record(m,job.updatedAt||job.ts);
    }
  }
  return materials.map(m=>({...m,usageCount:scores.get(m.id)?.count||0})).sort((a,b)=>b.usageCount-a.usageCount||(scores.get(b.id)?.last||0)-(scores.get(a.id)?.last||0)||String(a.name||'').localeCompare(String(b.name||''),'sl'));
}
module.exports={rank};
