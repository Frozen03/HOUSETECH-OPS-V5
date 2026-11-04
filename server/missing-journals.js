const {journalDay}=require('./journal-date');
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'});
function yesterday(now=Date.now()){
  const day=formatter.format(new Date(now)),date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-1);return date.toISOString().slice(0,10);
}
function check({users,projects,jobs,leaves=[],readPlan,now=Date.now(),date:workDate,includeContractors=false}){
  const date=workDate||yesterday(now),plan=readPlan(date),planned=new Map();
  const workRoles=['student','študent','zaposlen','zaposleni','vodja',...(includeContractors?['sp','s.p.']:[])];
  for(const item of plan.days?.[date]||[])for(const raw of item.people||[]){
    let email=String(raw).trim().toLowerCase();
    if(!users[email]){const matches=Object.entries(users).filter(([,u])=>String(u.name||'').trim().toLowerCase()===email);if(matches.length===1)email=matches[0][0];}
    const user=users[email],roles=user?.roles||[];
    if(!user||user.disabled||!roles.some(r=>workRoles.includes(r))||roles.some(r=>['Owner','CEO'].includes(r)))continue;
    if(leaves.some(l=>String(l.email||'').toLowerCase()===email&&l.status==='approved'&&l.from<=date&&(l.to||l.from)>=date))continue;
    if(!planned.has(email))planned.set(email,new Set());if(item.projectId)planned.get(email).add(item.projectId);
  }
  const submitted=new Set(jobs.filter(j=>journalDay(j)===date&&Number(j.hours)>0&&(String(j.activity||'').trim()||(j.objectEntries||[]).some(e=>String(e.activity||'').trim()))).map(j=>String(j.email||'').trim().toLowerCase()));
  const missing=[...planned].filter(([email])=>!submitted.has(email)).map(([email,ids])=>({email,name:users[email].name||email,projectIds:[...ids],projectNames:[...ids].map(id=>projects.find(p=>p.id===id)?.name||id)})).sort((a,b)=>a.name.localeCompare(b.name,'sl'));
  return {date,checkedPeople:planned.size,count:missing.length,missing};
}
module.exports={check,yesterday};
