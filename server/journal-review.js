const crypto=require('crypto');
const {mergeLegacyJobs}=require('./journal-migration');
const {journalDay,validDate}=require('./journal-date');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const eligible=user=>!!user&&!user.disabled&&(user.roles||[]).some(r=>['Owner','CEO'].includes(r));
function inspect(jobs,projects,protectedIds=new Set()){
  let merged;const warnings=[],actions=[];
  try{merged=mergeLegacyJobs(jobs,projects,protectedIds);}catch(e){merged={jobs,report:{groups:[],skipped:[]}};warnings.push({ids:[],reason:'Združitev potrebuje ročni pregled: '+e.message});}
  for(const group of merged.report.groups)actions.push({kind:'merge',...group,description:'Združi sočasne vpise različnih objektov v en dnevnik; ure se štejejo enkrat.',entries:group.sourceIds.map(id=>{
    const row=jobs.find(j=>j.id===id);return {objectName:row.objectName||projects.find(p=>p.id===row.projectId)?.objects?.find(o=>o.id===row.objectId)?.name||row.objectId,activity:row.activity,timeFrom:row.timeFrom,timeTo:row.timeTo,materials:(row.materials||[]).map(m=>({name:m.name,qty:m.qty,uom:m.uom}))};
  })});
  const intervals=new Map(),workDays=new Map();
  for(const j of jobs){
    const date=journalDay(j),ids=[j.id];
    const label={ids,employee:j.employee||j.email,projectId:j.projectId,date};
    if(!Number.isFinite(Number(j.hours))||Number(j.hours)<=0||Number(j.hours)>24)warnings.push({...label,reason:'Preveri število ur (dovoljeno več kot 0 in največ 24).'});
    if(!date||(j.dateISO&&!validDate(j.dateISO)))warnings.push({...label,reason:'Preveri datum dnevnika.'});
    if(!j.email||!j.projectId||!String(j.activity||'').trim())warnings.push({...label,reason:'Manjka zaposleni, projekt ali opis aktivnosti.'});
    if(!projects.some(p=>p.id===j.projectId))warnings.push({...label,reason:'Projekt dnevnika ni več na seznamu projektov; preveri zgodovinski zapis.'});
    const clock=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value||'');
    if((j.timeFrom||j.timeTo)&&(!clock(j.timeFrom)||!clock(j.timeTo)||j.timeTo<=j.timeFrom))warnings.push({...label,reason:'Preveri časovni razpon dela.'});
    if(j.email&&j.projectId&&date&&clock(j.timeFrom)&&clock(j.timeTo)){
      const key=JSON.stringify([String(j.email).toLowerCase(),j.projectId,date,j.timeFrom,j.timeTo]);
      if(!intervals.has(key))intervals.set(key,[]);intervals.get(key).push(j);
      if(j.timeTo>j.timeFrom){const workKey=JSON.stringify([String(j.email).toLowerCase(),date]);if(!workDays.has(workKey))workDays.set(workKey,[]);workDays.get(workKey).push(j);}
    }
  }
  for(const group of intervals.values())if(group.length>1&&!merged.report.groups.some(g=>g.sourceIds.length===group.length&&group.every(j=>g.sourceIds.includes(j.id)))){
    const ids=group.map(j=>j.id),skip=merged.report.skipped.find(s=>s.ids.some(id=>ids.includes(id)));
    warnings.push({ids,employee:group[0].employee||group[0].email,projectId:group[0].projectId,date:journalDay(group[0]),reason:skip?.reason||'Več dnevnikov za istega zaposlenega, projekt, datum in čas. Pred združitvijo ročno preveri ure, objekte in material.'});
  }
  for(const day of workDays.values()){
    day.sort((a,b)=>a.timeFrom.localeCompare(b.timeFrom));
    for(let i=0;i<day.length;i++)for(let k=i+1;k<day.length&&day[k].timeFrom<day[i].timeTo;k++){
      const a=day[i],b=day[k];if(a.projectId===b.projectId&&a.timeFrom===b.timeFrom&&a.timeTo===b.timeTo)continue;
      warnings.push({ids:[a.id,b.id],employee:a.employee||a.email,projectId:a.projectId,date:journalDay(a),reason:`Časa dela ${a.timeFrom}–${a.timeTo} in ${b.timeFrom}–${b.timeTo} se prekrivata. Ročno preveri razporeditev ur in projektov.`});
    }
  }
  const candidate=merged.jobs.map(j=>{
    const date=journalDay(j);
    if(!j.dateISO&&date&&!j.financeDocId&&!protectedIds.has(j.id)){
      actions.push({kind:'date',id:j.id,sourceIds:[j.id],employee:j.employee||j.email,projectId:j.projectId,date,description:'Dopolni datum iz obstoječega časovnega zapisa; ure in material ostanejo enaki.'});
      return {...j,dateISO:date};
    }return j;
  });
  return {candidate,actions,warnings,recordsBefore:jobs.length,recordsAfter:candidate.length,hoursBefore:merged.report.hoursBefore??jobs.reduce((s,j)=>s+Number(j.hours||0),0),hoursAfter:merged.report.hoursAfter??jobs.reduce((s,j)=>s+Number(j.hours||0),0)};
}
function create({getJobs,setJobs,getProjects,getProtectedIds,getUsers,readState,saveState,backup,deploymentId,recovered=false}){
  let state=readState();
  const snapshot=()=>hash({jobs:getJobs(),projects:getProjects(),protectedIds:[...getProtectedIds()].sort()});
  function scan(previous=state){
    const plan=inspect(getJobs(),getProjects(),getProtectedIds());
    if(recovered)plan.actions.push({kind:'format',description:'Ponovno zapiši prepoznano kopijo iz terminala kot veljaven JSON.'});
    state={id:crypto.randomUUID(),deploymentId,status:plan.actions.length||plan.warnings.length?'pending':'clean',createdAt:Date.now(),claimedBy:previous?.status==='pending'?previous.claimedBy:null,fingerprint:snapshot(),...plan};
    delete state.candidate;saveState(state);return state;
  }
  function start(){if(!state||state.deploymentId!==deploymentId||state.status==='pending'&&state.fingerprint!==snapshot())scan();}
  function claim(user){
    if(!eligible(user)||state?.status!=='pending')return false;
    const holder=state.claimedBy&&getUsers()[state.claimedBy];
    if(!state.claimedBy||!eligible(holder)){state={...state,claimedBy:user.email,claimedAt:Date.now()};saveState(state);}
    return state.claimedBy===user.email;
  }
  function view(user){if(!eligible(user)||state?.status!=='pending'||state.claimedBy!==user.email)return null;return {...state};}
  function confirm(user,{id,fingerprint,apply,acknowledgeWarnings}={}){
    if(!eligible(user)||state?.claimedBy!==user.email)throw Object.assign(Error('Pregled je rezerviran za drugega CEO-ja ali Ownerja.'),{status:403});
    if(state.id!==id)throw Object.assign(Error('Predlog se je spremenil. Ponovno odpri pregled.'),{status:409});
    if(state.status==='confirmed')return {ok:true,alreadyConfirmed:true};
    if(state.status!=='pending')throw Object.assign(Error('Ni predloga za potrditev.'),{status:409});
    if(fingerprint!==state.fingerprint||snapshot()!==state.fingerprint){scan();throw Object.assign(Error('Dnevniki so se medtem spremenili. Pripravljen je nov predlog; ponovno ga preglej.'),{status:409});}
    if(typeof apply!=='boolean')throw Object.assign(Error('Izberi potrditev popravkov ali pregled brez sprememb.'),{status:400});
    if((state.warnings.length||!apply)&&acknowledgeWarnings!==true)throw Object.assign(Error('Potrdi, da si predloge in nejasne primere ročno pregledal.'),{status:400});
    const plan=inspect(getJobs(),getProjects(),getProtectedIds());
    const audit={...state,status:'confirmed',confirmedBy:user.email,confirmedAt:Date.now(),applied:apply,acknowledgedWarnings:acknowledgeWarnings===true};
    if(apply){audit.backup=backup({jobs:getJobs(),review:audit});setJobs(plan.candidate);recovered=false;}
    state=audit;saveState(state);return {ok:true,applied:apply,recordsBefore:plan.recordsBefore,recordsAfter:apply?plan.recordsAfter:plan.recordsBefore};
  }
  return {start,claim,view,confirm};
}
module.exports={create,inspect,eligible};
