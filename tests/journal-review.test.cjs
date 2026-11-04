const {test}=require('node:test'),assert=require('node:assert/strict');
const {create,inspect}=require('../server/journal-review');
const projects=[{id:'p',objects:[{id:'a',name:'Hiša'},{id:'b',name:'Garaža'}]}];
const legacy=()=>['a','b'].map((objectId,i)=>({id:'j'+i,email:'worker',employee:'Delavec',projectId:'p',objectId,activity:'Delo '+objectId,hours:8,ts:Date.parse('2026-11-04T12:00:00Z')+i,timeFrom:'07:00',timeTo:'15:00',materials:[{name:'Kabel',qty:10,uom:'m'}],photos:[]}));
function fixture(){
 let jobs=legacy(),state=null,backups=[],writes=0,failBackup=false;
 const users={owner:{roles:['Owner']},ceo:{roles:['CEO']},worker:{roles:['zaposlen']}};
 const build=(deploymentId='deploy-1')=>create({getJobs:()=>jobs,setJobs:value=>{jobs=value;writes++;},getProjects:()=>projects,getProtectedIds:()=>new Set(),getUsers:()=>users,readState:()=>state&&structuredClone(state),saveState:value=>state=structuredClone(value),backup:value=>{if(failBackup)throw Error('Backup failed');backups.push(structuredClone(value));return 'backups/review.json';},deploymentId});
 return {build,users,get jobs(){return jobs},get state(){return state},get backups(){return backups},get writes(){return writes},changeJobs:()=>jobs.push({...legacy()[0],id:'independent',email:'other'}),breakBackup:()=>failBackup=true};
}
test('deployment inspection never writes journals; first CEO holds the review through restart until confirmation',()=>{
 const f=fixture(),review=f.build();review.start();assert.equal(f.writes,0);assert.equal(f.jobs.length,2);
 assert.equal(review.claim({email:'worker',...f.users.worker}),false);assert.equal(review.claim({email:'ceo',...f.users.ceo}),true);assert.equal(review.claim({email:'owner',...f.users.owner}),false);assert.equal(review.view({email:'owner',...f.users.owner}),null);
 const restarted=f.build();restarted.start();assert.equal(restarted.claim({email:'owner',...f.users.owner}),false);
 const user={email:'ceo',...f.users.ceo},proposal=restarted.view(user);assert.ok(proposal.actions.some(a=>a.kind==='merge'));assert.equal(proposal.hoursBefore,16);assert.equal(proposal.hoursAfter,8);
 assert.throws(()=>restarted.confirm({email:'owner',...f.users.owner},{...proposal,apply:true}),e=>e.status===403);
 restarted.confirm(user,{id:proposal.id,fingerprint:proposal.fingerprint,apply:true});assert.equal(f.backups.length,1);assert.equal(f.backups[0].jobs.length,2);assert.equal(f.jobs.length,1);assert.equal(f.jobs[0].materials.reduce((sum,m)=>sum+m.qty,0),20);assert.equal(f.jobs[0].objectEntries.length,2);assert.equal(f.jobs[0].hours,8);
 assert.equal(restarted.view(user),null);assert.equal(restarted.confirm(user,{id:proposal.id}).alreadyConfirmed,true);assert.equal(f.writes,1);
 const newDeploy=f.build('deploy-2');newDeploy.start();assert.equal(newDeploy.claim(user),false);
});
test('stale proposals and backup failures cannot overwrite journals',()=>{
 const f=fixture(),review=f.build(),user={email:'owner',...f.users.owner};review.start();review.claim(user);let proposal=review.view(user);f.changeJobs();assert.throws(()=>review.confirm(user,{id:proposal.id,fingerprint:proposal.fingerprint,apply:true}),e=>e.status===409);assert.equal(f.writes,0);assert.equal(f.state.claimedBy,'owner');
 proposal=review.view(user);f.breakBackup();assert.throws(()=>review.confirm(user,{id:proposal.id,fingerprint:proposal.fingerprint,apply:true}),/Backup failed/);assert.equal(f.writes,0);assert.equal(f.state.status,'pending');
});
test('protected and ambiguous duplicates require manual review; acknowledging does not modify data',()=>{
 const protectedResult=inspect(legacy(),projects,new Set(['j0']));assert.equal(protectedResult.candidate.length,2);assert.equal(protectedResult.actions.some(a=>a.kind==='merge'),false);assert.match(protectedResult.warnings[0].reason,/finančnim/);
 const repeated=legacy();repeated[1].objectId='a';assert.equal(inspect(repeated,projects).actions.some(a=>a.kind==='merge'),false);
 const f=fixture(),review=f.build(),user={email:'owner',...f.users.owner};review.start();review.claim(user);const p=review.view(user);assert.throws(()=>review.confirm(user,{id:p.id,fingerprint:p.fingerprint,apply:false}),e=>e.status===400);
 review.confirm(user,{id:p.id,fingerprint:p.fingerprint,apply:false,acknowledgeWarnings:true});assert.equal(f.writes,0);assert.equal(f.state.status,'confirmed');assert.equal(f.jobs.length,2);
});
test('overlapping work on different projects is flagged without automatic changes to hours',()=>{
 const rows=legacy().map((j,i)=>({...j,dateISO:'2026-11-04',objectEntries:[],projectId:i?'other':'p',timeFrom:i?'10:00':'07:00',timeTo:i?'16:00':'12:00'}));
 const result=inspect(rows,[...projects,{id:'other'}]);assert.ok(result.warnings.some(w=>w.reason.includes('prekrivata')));assert.equal(result.actions.length,0);assert.deepEqual(result.candidate,rows);
});
