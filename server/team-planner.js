const crypto=require('crypto');
const priority=require('../web/task-priority');
const minute=v=>{const m=String(v||'').match(/^(\d{1,2}):(\d{2})$/);return m&&Number(m[1])<24&&Number(m[2])<60?Number(m[1])*60+Number(m[2]):null;};
const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const student=w=>(w.roles||[]).some(r=>['student','študent'].includes(r));
function isTvScreen(w){const roles=Array.isArray(w?.roles)?w.roles.filter(r=>typeof r==='string'&&r.trim()):[];return roles.length===1&&roles[0].trim().toLowerCase()==='tv zaslon';}
function eligible(w){return !!w&&!w.disabled&&Array.isArray(w.roles)&&!isTvScreen(w)&&w.roles.some(r=>['CEO','vodja','zaposlen','zaposleni','student','študent','sp','s.p.'].includes(r));}
function kind(t){return ['work','meeting','survey'].includes(t.kind)?t.kind:/sestanek/i.test(t.text)?'meeting':/ogled/i.test(t.text)?'survey':'work';}
function roleRank(w,task){const roles=w.roles||[];if(kind(task)!=='work')return roles.includes('CEO')?0:roles.includes('vodja')?1:student(w)?99:2;return roles.includes('CEO')?3:roles.includes('vodja')?2:student(w)?1:0;}
function interval(item){const range=String(item.time||'').match(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/),start=minute(item.timeFrom||range?.[1]),end=minute(item.timeTo||range?.[2]);return start!=null&&end!=null&&end>start?{start,end}:{start:0,end:1440,unknownTime:true};}
function planTeams({tasks,workers,days,maxDistanceKm=40,existing=[],dayStart='08:00',dayEnd='16:00',now=Date.now()},{distance}){
 const startOfDay=minute(dayStart),endOfDay=minute(dayEnd);if(startOfDay==null||endOfDay==null||endOfDay<=startOfDay)throw new Error('Preveri delovni čas ekipe.');
 const result=[],unassigned=[],booked=new Map();for(const b of existing){const key=b.email+'|'+b.date;(booked.get(key)||booked.set(key,[]).get(key)).push(b);}
 const ordered=tasks.filter(t=>!t.done).map(t=>({...t,priority:priority.effective(t,now)})).sort((a,b)=>Number(!!b.fixedDate)-Number(!!a.fixedDate)||priority.rank(a.priority)-priority.rank(b.priority)||String(a.due||'9999').localeCompare(String(b.due||'9999')));
 for(const task of ordered){
  if(!Number.isFinite(task.location?.lat)||!Number.isFinite(task.location?.lng)){unassigned.push({task,reason:'Manjka potrjena lokacija objekta.'});continue;}
  const hours=Number(task.hours),duration=Math.ceil(hours*60/15)*15;if(!Number.isFinite(hours)||hours<=0||hours>8){unassigned.push({task,reason:'Preveri trajanje opravila (največ 8 ur).'});continue;}
  const count=kind(task)!=='work'?Math.max(1,Number(task.minPeople)||1):task.easyQuick===true&&hours<=2?1:Math.max(2,Number(task.minPeople)||2);
  let scheduled=false;
  for(const date of days){if(task.fixedDate&&date!==task.fixedDate||task.due&&date>task.due)continue;
   const fixedStart=minute(task.fixedTime);for(let start=fixedStart??startOfDay;start+duration<=endOfDay;start+=15){if(start<startOfDay)continue;const end=start+duration;
    const usable=workers.filter(w=>eligible(w)&&!(w.unavailable||[]).includes(date)&&(!task.requiredSkill||(w.skills||[]).includes(task.requiredSkill))).filter(w=>{
     const shifts=booked.get(w.email+'|'+date)||[];if(shifts.reduce((s,x)=>s+(x.end-x.start)/60,0)+duration/60>Number(w.dayHours||8))return false;
     return shifts.every(x=>{if(start<x.end&&end>x.start)return false;const km=distance(x.location,task.location);if(km!=null&&km>maxDistanceKm)return false;const travel=km==null?15:Math.ceil(km/50*60/15)*15;return end<=x.start?x.start-end>=travel:start-x.end>=travel;});
    }).sort((a,b)=>roleRank(a,task)-roleRank(b,task));
    const lead=usable.find(w=>!student(w));if(lead&&usable.length>=count){const team=[lead,...usable.filter(w=>w.email!==lead.email).slice(0,count-1)];const a={id:crypto.randomUUID(),date,taskId:task.id,projectId:task.projectId,objectId:task.objectId||'',text:task.text,hours:duration/60,people:team.map(w=>w.email),location:task.location,kind:kind(task),priority:task.priority,timeFrom:clock(start),timeTo:clock(end),requiredSkill:task.requiredSkill||'',easyQuick:task.easyQuick===true,reason:kind(task)!=='work'?'Ogled/sestanek; prednost CEO, nato vodja.':''};
     result.push(a);team.forEach(w=>{const key=w.email+'|'+date;(booked.get(key)||booked.set(key,[]).get(key)).push({...a,start,end});});scheduled=true;break;}
    if(fixedStart!=null)break;
   }if(scheduled)break;
  }if(!scheduled)unassigned.push({task,reason:'Ni prostega termina, ustrezne ekipe ali primerne relacije pred rokom.'});
 }
 return {assignments:result,unassigned,distanceBasis:'Zračna razdalja; ocenjen čas poti pri 50 km/h. Ne vključuje cestnih in prometnih razmer.'};
}
module.exports={planTeams,interval,eligible,kind,minute};
