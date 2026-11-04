const {check}=require('./missing-journals');
const crypto=require('crypto');
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function localParts(now){return Object.fromEntries(formatter.formatToParts(new Date(now)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));}
function localDay(now){const p=localParts(now);return `${p.year}-${p.month}-${p.day}`;}
function addDays(day,count){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+count);return d.toISOString().slice(0,10);}
function atOne(day){
  const nominal=Date.parse(day+'T01:00:00Z');let value=nominal;
  for(let i=0;i<3;i++){const p=localParts(value),asUTC=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);value=nominal-(asUTC-value);}
  return value;
}
function nextRun(now=Date.now()){const day=localDay(now),today=atOne(day);return today>now?today:atOne(addDays(day,1));}
const manager=user=>(user?.roles||[]).some(role=>['Owner','CEO'].includes(role));
const delayDays=user=>manager(user)?2:1;
const alertId=alert=>crypto.createHash('sha256').update(JSON.stringify([alert.email,alert.date,[...(alert.projectIds||[])].sort()])).digest('hex');
function create({getUsers,getProjects,getJobs,getLeaves,readPlan,readState,saveState}){
  let state=readState()||{version:1,lastRunDay:null,alerts:[]};
  const expected=date=>check({users:getUsers(),projects:getProjects(),jobs:getJobs(),leaves:getLeaves(),readPlan,date,includeContractors:true}).missing.map(person=>({...person,date}));
  function active(){
    const days=[...new Set((state.alerts||[]).map(a=>a.date))],live=new Map(days.flatMap(date=>expected(date)).map(a=>[a.date+'|'+a.email,a]));
    return (state.alerts||[]).map(a=>live.get(a.date+'|'+a.email)).filter(Boolean);
  }
  function runDue(now=Date.now()){
    const today=localDay(now),afterOne=now>=atOne(today),dueDay=afterOne?today:addDays(today,-1);
    if(!state.lastRunDay&&!afterOne||state.version===2&&state.lastRunDay&&state.lastRunDay>=dueDay)return false;
    const alerts=new Map(active().map(a=>[a.date+'|'+a.email,a]));
    for(let day=state.lastRunDay&&state.lastRunDay<dueDay?addDays(state.lastRunDay,1):dueDay;day<=dueDay;day=addDays(day,1))for(const age of [1,2])for(const alert of expected(addDays(day,-age)))alerts.set(alert.date+'|'+alert.email,alert);
    const updated={...state,version:2,lastRunDay:dueDay,lastRunAt:now,alerts:[...alerts.values()]};saveState(updated);state=updated;return true;
  }
  function view(user,now=Date.now()){
    const organization=manager(user),delay=delayDays(user),cutoff=addDays(state.lastRunDay||localDay(now),-delay);
    const visible=active().filter(a=>(organization||a.email===user.email)&&a.date<=cutoff).sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name,'sl'));
    const alerts=[],dismissedAlerts=[];
    for(const item of visible){
      const id=alertId(item),own=(state.dismissals||[]).find(d=>d.id===id&&d.by===user.email);
      const employee=organization&&(state.dismissals||[]).find(d=>d.id===id&&d.by===item.email);
      const row={...item,id,...(employee?{employeeDismissal:{reason:employee.reason,at:employee.at}}:{})};
      if(own)dismissedAlerts.push({...row,dismissal:{reason:own.reason,at:own.at}});else alerts.push(row);
    }
    return {scope:organization?'organization':'personal',delayDays:delay,count:alerts.length,alerts,dismissedCount:dismissedAlerts.length,dismissedAlerts,lastRunAt:state.lastRunAt||null,nextRunAt:nextRun(now)};
  }
  function dismiss(user,{id,reason},now=Date.now()){
    const data=view(user,now),alert=[...data.alerts,...data.dismissedAlerts].find(a=>a.id===id);
    if(!alert)throw Object.assign(Error('Opozorilo ni na voljo za tvoj račun.'),{status:404});
    if(data.dismissedAlerts.some(a=>a.id===id))return data;
    if(typeof reason!=='string'||reason.trim().length<3||reason.trim().length>500)throw Object.assign(Error('Vpiši razlog prezrtja (3–500 znakov).'),{status:400});
    const entry={id,by:user.email,reason:reason.trim(),at:now,date:alert.date,email:alert.email};
    const updated={...state,dismissals:[...(state.dismissals||[]),entry],dismissalHistory:[...(state.dismissalHistory||[]),{...entry,action:'dismiss'}]};saveState(updated);state=updated;return view(user,now);
  }
  function restore(user,{id},now=Date.now()){
    if(!(state.dismissals||[]).some(d=>d.by===user.email&&d.id===id))throw Object.assign(Error('Prezrto opozorilo ni na voljo za tvoj račun.'),{status:404});
    const updated={...state,dismissals:state.dismissals.filter(d=>d.by!==user.email||d.id!==id),dismissalHistory:[...(state.dismissalHistory||[]),{id,by:user.email,at:now,action:'restore'}]};saveState(updated);state=updated;return view(user,now);
  }
  return {runDue,view,dismiss,restore};
}
function scheduler({run,exclusive=fn=>fn(),now=Date.now,onError=console.error}){
  let timer,stopped=false;
  async function tick(){
    if(stopped)return;
    let failed=false;try{await exclusive(()=>run(now()));}catch(error){failed=true;onError(error);}
    if(!stopped){const delay=failed?60000:Math.max(1000,nextRun(now())-now());timer=setTimeout(tick,delay);timer.unref?.();}
  }
  return {start:tick,stop:()=>{stopped=true;clearTimeout(timer);}};
}
module.exports={create,scheduler,nextRun,atOne,addDays,localDay,delayDays};
