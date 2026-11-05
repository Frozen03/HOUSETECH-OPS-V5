const {test}=require('node:test'),assert=require('node:assert/strict'),{create,atOne,nextRun,addDays}=require('../server/journal-reminders');
test('nightly run is scheduled at 01:00 Ljubljana through winter, summer and daylight-saving changes',()=>{
 assert.equal(atOne('2026-11-05'),Date.parse('2026-11-05T00:00:00Z'));
 assert.equal(atOne('2026-07-05'),Date.parse('2026-07-04T23:00:00Z'));
 assert.equal(atOne('2026-03-30')-atOne('2026-03-29'),23*3600000);
 assert.equal(atOne('2026-10-26')-atOne('2026-10-25'),25*3600000);
 assert.equal(nextRun(atOne('2026-11-05')-1),atOne('2026-11-05'));assert.equal(nextRun(atOne('2026-11-05')),atOne('2026-11-06'));
});
test('dismissal is personal, persistent and reversible for every recipient role; reasons remain visible to management',()=>{
 let state=null;const users={worker:{roles:['zaposlen']},lead:{roles:['vodja']},student:{roles:['študent']},sp:{roles:['sp']},owner:{roles:['Owner']},ceo:{roles:['CEO']}};
 const projects=[{id:'p',name:'Projekt'}],plan={days:{'2026-11-03':[{projectId:'p',people:['worker','lead','student','sp']}]}};
 const make=()=>create({getUsers:()=>users,getProjects:()=>projects,getJobs:()=>[],getLeaves:()=>[],readPlan:()=>plan,readState:()=>state,saveState:next=>state=structuredClone(next)});
 let reminders=make();reminders.runDue(atOne('2026-11-05'));
 for(const email of ['worker','lead','student','sp','owner','ceo']){
   const user={email,...users[email]},before=reminders.view(user),id=before.alerts[0].id;
   assert.throws(()=>reminders.dismiss(user,{id,reason:''}),error=>error.status===400);
   const after=reminders.dismiss(user,{id,reason:'Bil sem napačno planiran.'});assert.equal(after.count,before.count-1);assert.equal(after.dismissedCount,1);
   assert.equal(reminders.dismiss(user,{id,reason:'Ponovni klik'}).dismissedCount,1);
 }
 reminders=make();const worker={email:'worker',...users.worker};assert.equal(reminders.view(worker).count,0);
 const own=reminders.view(worker).dismissedAlerts[0];assert.equal(reminders.restore(worker,{id:own.id}).count,1);assert.equal(reminders.view({email:'lead',...users.lead}).count,0);
 assert.throws(()=>reminders.restore(worker,{id:reminders.view({email:'sp',...users.sp}).dismissedAlerts[0].id}),error=>error.status===404);
 // An assignment change is a new warning, not hidden by the earlier dismissal.
 reminders.dismiss(worker,{id:own.id,reason:'Napačen projekt.'});projects.push({id:'q',name:'Drug projekt'});plan.days['2026-11-03'][0].projectId='q';assert.equal(reminders.view(worker).count,1);
});
test('only nightly checks create alerts; own alerts resolve after submission and survive restarts until resolved',()=>{
 let state=null,jobs=[],writes=0;
 const users={worker:{name:'Delavec',roles:['zaposlen']},student:{roles:['študent']},sp:{roles:['sp']},lead:{roles:['vodja']},owner:{roles:['Owner']}};
 const plan={days:{'2026-11-03':[{projectId:'p',people:['worker','student','sp','lead']}],'2026-11-04':[{projectId:'p',people:['worker','student','sp','lead']}]}};
 const make=()=>create({getUsers:()=>users,getProjects:()=>[{id:'p',name:'Projekt'}],getJobs:()=>jobs,getLeaves:()=>[],readPlan:()=>plan,readState:()=>state,saveState:value=>{writes++;state=structuredClone(value);}});
 let reminders=make();assert.equal(reminders.runDue(atOne('2026-11-05')-1),false);assert.equal(reminders.view({email:'worker',roles:['zaposlen']}).count,0);
 assert.equal(reminders.runDue(atOne('2026-11-05')),true);assert.equal(reminders.view({email:'owner',roles:['Owner']}).count,4);assert.equal(reminders.view({email:'sp',roles:['sp']}).count,2);
 assert.equal(reminders.runDue(atOne('2026-11-05')+60000),false);assert.equal(writes,1);
 assert.equal(reminders.view({email:'worker',roles:['zaposlen']}).count,2);assert.equal(reminders.view({email:'student',roles:['študent']}).count,2);
 reminders=make();assert.equal(reminders.view({email:'lead',roles:['vodja']}).count,2);assert.ok(reminders.view({email:'lead',roles:['vodja']}).alerts.every(a=>a.email==='lead'));
 jobs.push({email:'worker',dateISO:'2026-11-03',hours:8,activity:'Oddano naknadno'});assert.equal(reminders.view({email:'worker',roles:['zaposlen']}).count,1);
 // Restart two days later catches missed nightly runs and retains earlier unresolved alerts.
 assert.equal(reminders.runDue(atOne('2026-11-07')+1),true);assert.equal(state.lastRunDay,'2026-11-07');assert.ok(state.alerts.some(a=>a.email==='worker'&&a.date==='2026-11-04'));assert.ok(state.alerts.some(a=>a.email==='sp'&&a.date==='2026-11-03'));assert.ok(!state.alerts.some(a=>a.email==='worker'&&a.date==='2026-11-03'));
});
