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
  return materials.map(m=>{
    const score=scores.get(m.id)||{count:0,last:0};
    return {...m,usageCount:score.count||0,usageLast:score.last||0};
  }).sort((a,b)=>b.usageCount-a.usageCount||b.usageLast-a.usageLast||String(a.name||'').localeCompare(String(b.name||''),'sl'));
}
function stockPct(m){
  const baseline=Number(m.lastFullQty||0)||0;
  const qty=Number(m.qty||0)||0;
  if(baseline<=0) return null;
  return Math.round((qty/baseline)*1000)/10;
}
function isLowStock(m){
  const pct=stockPct(m);
  return Number(m.qty||0)<=0||(pct!==null&&pct<20);
}
function usageRecency(m){
  const last=Number(m.usageLast);
  if(Number.isFinite(last)&&last>0) return last;
  const updated=Number(m.updatedAt);
  return Number.isFinite(updated)?updated:0;
}
function compareStock(a,b){
  const lowA=isLowStock(a)?0:1,lowB=isLowStock(b)?0:1;
  if(lowA!==lowB) return lowA-lowB;
  if(lowA===0){
    const outA=Number(a.qty||0)<=0?0:1,outB=Number(b.qty||0)<=0?0:1;
    if(outA!==outB) return outA-outB;
    const pctA=stockPct(a),pctB=stockPct(b);
    const urgA=pctA===null?0:pctA,urgB=pctB===null?0:pctB;
    if(urgA!==urgB) return urgA-urgB;
  }
  const usage=(Number(b.usageCount)||0)-(Number(a.usageCount)||0);
  if(usage) return usage;
  const recent=usageRecency(b)-usageRecency(a);
  if(recent) return recent;
  return String(a.name||'').localeCompare(String(b.name||''),'sl');
}
function sortStock(materials){
  return (materials||[]).slice().sort(compareStock);
}
module.exports={rank,sortStock,isLowStock};
