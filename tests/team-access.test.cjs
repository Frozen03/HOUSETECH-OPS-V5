const {test}=require('node:test'),assert=require('node:assert/strict');
const policy=require('../server/team-access');
const teams=[{id:'a',leaderEmail:'lead',members:['lead','worker'],projectIds:['p','shared']},{id:'b',leaderEmail:'otherlead',members:['otherlead','other'],projectIds:['q','shared']}];
const access=policy.create(()=>teams),lead={email:'lead',roles:['vodja']};
test('team leader sees only team projects, people and journals; lower roles see only their absences',()=>{
 assert.equal(access.project(lead,'p'),true);assert.equal(access.project(lead,'q'),false);
 assert.equal(access.person(lead,'worker'),true);assert.equal(access.person(lead,'other'),false);
 assert.equal(access.journal(lead,{email:'other',projectId:'shared'}),false);
 assert.equal(access.project({email:'unassigned',roles:['vodja']},'p'),false);
 for(const role of ['zaposlen','študent','sp','racunovodja']){const user={email:'worker',roles:[role]};assert.equal(access.person(user,'other'),false);assert.equal(access.person(user,'worker'),true);assert.deepEqual(access.led(user),[]);}
 assert.equal(access.person({roles:['Owner'],email:'owner'},'other'),true);
});
test('team plan merges preserve hidden rows and restrict mixed team edits',()=>{
 const a={id:'1',projectId:'p',people:['worker'],note:'Own'},b={id:'2',projectId:'q',people:['other'],note:'Other'},mixed={id:'3',projectId:'shared',people:['worker','other'],note:'Shared',statuses:{other:'V teku'}};
 const current={days:{'2026-11-05':[a,b,mixed]}};
 const view=access.viewPlan(lead,current);assert.equal(view.days['2026-11-05'].length,2);assert.deepEqual(view.days['2026-11-05'][1].people,['worker']);
 const merged=access.mergePlan(lead,current,view.days,'2026-11');assert.equal(merged.days['2026-11-05'].length,3);assert.deepEqual(merged.days['2026-11-05'].find(x=>x.id==='3').people,['worker','other']);assert.deepEqual(current.days['2026-11-05'][0],a);
 view.days['2026-11-05'][0].note='Updated';assert.equal(access.mergePlan(lead,current,view.days,'2026-11').days['2026-11-05'].find(x=>x.id==='1').note,'Updated');
 view.days['2026-11-05'][1].note='Invalid';assert.throws(()=>access.mergePlan(lead,current,view.days,'2026-11'),/Skupni plan/);
 assert.throws(()=>access.mergePlan(lead,current,{'2026-11-05':[{id:'new',projectId:'p',people:['other']}]},'2026-11'),/svoje ekipe/);
});
test('team validation requires a working leader and unique membership',()=>{
 const users={lead:{roles:['vodja']},worker:{roles:['zaposlen']},other:{roles:['zaposlen']}};
 const raw={name:'Ekipa',leaderEmail:'lead',members:['worker'],projectIds:['p']};
 assert.deepEqual(policy.validate(raw,[],users,[{id:'p'}],'a').members,['lead','worker']);
 assert.throws(()=>policy.validate(raw,teams,users,[{id:'p'}],'new'),/že član/);
 assert.throws(()=>policy.validate({...raw,leaderEmail:'worker'},[],users,[{id:'p'}],'a'),/vlogo vodja/);
});
