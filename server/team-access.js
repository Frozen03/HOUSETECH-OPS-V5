const globalAccess=user=>(user?.roles||[]).some(r=>['Owner','CEO'].includes(r));
const leaderRole=user=>(user?.roles||[]).includes('vodja')&&!globalAccess(user);
function create(getTeams){
  const led=user=>leaderRole(user)?getTeams().filter(t=>t.leaderEmail===user.email):[];
  const emails=user=>new Set([user.email,...led(user).flatMap(t=>t.members||[])]);
  const project=(user,id)=>!leaderRole(user)||(led(user).length?led(user):getTeams().filter(t=>(t.members||[]).includes(user.email))).some(t=>(t.projectIds||[]).includes(id));
  const person=(user,email)=>globalAccess(user)||emails(user).has(email);
  const journal=(user,row)=>!leaderRole(user)||(person(user,row.email)&&project(user,row.projectId));
  const plan=(user,item)=>globalAccess(user)||(led(user).length?project(user,item.projectId)&&(item.people||[]).some(e=>emails(user).has(e)):(item.people||[]).includes(user.email));
  const isMyTeamProject=(user,projectId)=>globalAccess(user)||!!(user?.email&&getTeams().some(t=>(t.leaderEmail===user.email||(t.members||[]).includes(user.email))&&(t.projectIds||[]).includes(projectId)));
  const projectTeamIds=projectId=>getTeams().filter(t=>(t.projectIds||[]).includes(projectId)).map(t=>t.id);
  function viewPlan(user,raw){
    const days={};for(const [day,items]of Object.entries(raw.days||{})){
      days[day]=(items||[]).filter(it=>plan(user,it)).map(it=>{
        if(!led(user).length)return it;
        const people=(it.people||[]).filter(e=>emails(user).has(e));
        return {...it,people,statuses:Object.fromEntries(Object.entries(it.statuses||{}).filter(([e])=>people.includes(e))),teamShared:(it.people||[]).some(e=>!emails(user).has(e))};
      });
    }return {days};
  }
  function mergePlan(user,current,incoming,month){
    const team=emails(user),days=structuredClone(current.days||{}),seen=new Set();
    for(const [date,items]of Object.entries(incoming)){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!date.startsWith(month+'-')||!Array.isArray(items))throw new Error('Neveljaven mesec ali dan plana.');
      for(const it of items){
        if(!it.id||seen.has(it.id))throw new Error('Postavka plana nima enoličnega ID.');seen.add(it.id);
        if(!project(user,it.projectId)||!it.people?.length||it.people.some(e=>!team.has(e)))throw new Error('Plan lahko pripraviš samo za projekte in člane svoje ekipe.');
        const priorEntry=Object.entries(current.days||{}).find(([,entries])=>entries.some(x=>x.id===it.id));
        const prior=priorEntry?.[1].find(x=>x.id===it.id);
        if(priorEntry&&priorEntry[0]!==date)throw new Error('Postavko prestavi z novim vnosom na izbrani dan.');
        if(prior&&!plan(user,prior))throw new Error('Postavka pripada drugi ekipi.');
      }
      const existing=days[date]||[],visible=existing.filter(it=>plan(user,it));
      const next=items.map(it=>{
        const old=existing.find(x=>x.id===it.id);
        if(old&&(old.people||[]).some(e=>!team.has(e))){
          const content=x=>{const c={...x};delete c.people;delete c.statuses;delete c.teamShared;return JSON.stringify(c);};
          if(content(old)!==content(it)||JSON.stringify(old.people.filter(e=>team.has(e)))!==JSON.stringify(it.people))throw new Error('Skupni plan več ekip lahko spreminja samo Owner ali CEO.');
          return {...old,statuses:{...old.statuses,...Object.fromEntries(Object.entries(it.statuses||{}).filter(([email])=>team.has(email)))}};
        }
        const result={...it,statuses:Object.fromEntries(Object.entries(it.statuses||{}).filter(([e])=>team.has(e)))};delete result.teamShared;return result;
      });
      if(visible.some(old=>old.people.some(e=>!team.has(e))&&!items.some(x=>x.id===old.id)))throw new Error('Skupnega plana več ekip ne moreš izbrisati.');
      days[date]=[...existing.filter(it=>!plan(user,it)),...next];
    }
    return {days};
  }
  return {led,emails,project,person,journal,plan,viewPlan,mergePlan,isMyTeamProject,projectTeamIds};
}
function validate(raw,teams,users,projects,id){
  const name=String(raw.name||'').trim(),leaderEmail=String(raw.leaderEmail||'').trim().toLowerCase();
  if(!name)throw new Error('Vpiši ime ekipe.');
  if(!users[leaderEmail]||users[leaderEmail].disabled||!users[leaderEmail].roles?.includes('vodja'))throw new Error('Izberi aktivnega uporabnika z vlogo vodja.');
  if(!Array.isArray(raw.members)||!Array.isArray(raw.projectIds))throw new Error('Izberi člane in projekte ekipe.');
  const members=[...new Set([leaderEmail,...raw.members.map(e=>String(e).toLowerCase())])];
  if(members.some(e=>!users[e]||users[e].disabled||!require('./team-planner').eligible(users[e])))throw new Error('Ekipa lahko vsebuje samo aktivne sodelavce z delovno vlogo.');
  if(teams.some(t=>t.id!==id&&(t.members||[]).some(e=>members.includes(e))))throw new Error('Sodelavec je že član druge ekipe. Najprej ga odstrani iz prejšnje ekipe.');
  const projectIds=[...new Set(raw.projectIds.map(String))];
  if(projectIds.some(id=>!projects.some(p=>p.id===id)))throw new Error('Izbrani projekt ne obstaja.');
  return {id,name:name.slice(0,150),leaderEmail,members,projectIds};
}
module.exports={create,validate,globalAccess,leaderRole};
