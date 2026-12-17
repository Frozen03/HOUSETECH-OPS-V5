const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const net=require('net');
const {spawn}=require('child_process');
const jwt=require('jsonwebtoken');
const teamPlan=require('../server/team-plan');

const SECRET_REASON='SECRET_LEAVE_REASON_9f3a';
const SECRET_NOTE='SECRET_LEAVE_NOTE_9f3a';
const SECRET_TYPE='SECRET_LEAVE_TYPE_9f3a';
const SECRET_PENDING='SECRET_PENDING_LEAVE_9f3a';
const SECRET_PHONE='SECRET_PHONE_9f3a';
const SECRET_ADDRESS='SECRET_ADDRESS_9f3a';

function isoCount(from, to){
  return Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
}

test('planner is deterministic and never copies leave details',()=>{
  const ana='ana@example.invalid', bor='bor@example.invalid', odsoten='odsoten@example.invalid', lead='lead@example.invalid';
  const users={
    [ana]:{roles:['zaposlen'], phone:SECRET_PHONE},
    [bor]:{roles:['zaposlen'], address:SECRET_ADDRESS},
    [odsoten]:{roles:['zaposlen']},
    [lead]:{roles:['vodja']}
  };
  const projects=[
    {id:'high', priority:3, deadline:'2026-12-20', requiredCrew:1, address:SECRET_ADDRESS},
    {id:'low', priority:1, deadline:'2026-12-01', requiredCrew:1},
    {id:'early', priority:2, deadline:'2026-12-03', requiredCrew:1},
    {id:'late', priority:2, deadline:'2026-12-20', requiredCrew:1},
    {id:'cont-a', priority:2, deadline:null, requiredCrew:1},
    {id:'cont-b', priority:2, deadline:'', requiredCrew:1},
    {id:'closed', done:true, status:'done', priority:3, requiredCrew:1}
  ];
  const teams=[{id:'ekipa-1', leaderEmail:lead, members:[lead, ana, bor, odsoten], projectIds:projects.map(p=>p.id)}];
  const leaves=[
    {email:odsoten, status:'approved', type:SECRET_TYPE, from:'2026-12-05', to:'2026-12-05', reason:SECRET_REASON, note:SECRET_NOTE},
    {email:bor, status:'pending', type:'leave', from:'2026-12-05', to:'2026-12-05', reason:SECRET_PENDING, note:SECRET_PENDING}
  ];
  const existingDays={'2026-12-01':[{teamId:'ekipa-1', projectId:'cont-b', people:[ana, bor], note:'Obstojeci', phone:SECRET_PHONE}]};
  const context={projects, teams, users, leaves, existingDays};
  const priority=teamPlan.propose({from:'2026-12-03', to:'2026-12-03', projectIds:['high','low']}, context);
  const deadline=teamPlan.propose({from:'2026-12-04', to:'2026-12-04', projectIds:['late','early']}, context);
  const continuity=teamPlan.propose({from:'2026-12-01', to:'2026-12-02', projectIds:['cont-a','cont-b']}, context);
  const leave=teamPlan.propose({from:'2026-12-05', to:'2026-12-05', projectIds:['high']}, context);
  const blob=JSON.stringify({priority, deadline, continuity, leave});
  for(const secret of [SECRET_REASON, SECRET_NOTE, SECRET_TYPE, SECRET_PENDING, SECRET_PHONE, SECRET_ADDRESS]) assert.equal(blob.includes(secret), false, secret);
  assert.deepEqual(priority.days['2026-12-03'].map(item=>item.projectId), ['high']);
  assert.ok(priority.unassigned.some(item=>item.date==='2026-12-03'&&item.projectId==='low'&&item.missing>=1));
  assert.deepEqual(deadline.days['2026-12-04'].map(item=>item.projectId), ['early']);
  assert.equal(deadline.days['2026-12-04'][0].reason.includes('rok 2026-12-03'), true);
  assert.deepEqual(continuity.days['2026-12-02'].map(item=>item.projectId), ['cont-b']);
  assert.equal(continuity.days['2026-12-02'][0].reason, 'Kontinuiteta ekipe na istem projektu.');
  assert.equal(leave.days['2026-12-05'].flatMap(item=>item.people).includes(odsoten), false);
  assert.equal(leave.days['2026-12-05'].flatMap(item=>item.people).includes(bor), true);
  const warning=leave.warnings.find(item=>item.email===odsoten);
  assert.deepEqual(warning, {code:'APPROVED_LEAVE', date:'2026-12-05', email:odsoten, message:'Odsoten (odobren dopust)'});
  assert.equal(blob.includes('closed'), false);
  assert.deepEqual(teamPlan.propose({from:'2026-12-03', to:'2026-12-03', projectIds:['high','low']}, context), priority);
  assert.throws(()=>teamPlan.assertRange('2026-12-10','2026-12-01'), error=>error.code==='INVALID_RANGE');
  assert.throws(()=>teamPlan.assertRange('2026-02-31','2026-03-01'), error=>error.code==='INVALID_RANGE');
  assert.equal(isoCount('2026-12-01','2026-12-31'), 31);
  assert.throws(()=>teamPlan.assertRange('2026-12-01','2027-01-01'), error=>error.code==='INVALID_RANGE');
  assert.throws(()=>teamPlan.propose({from:'2026-12-01', to:'2026-12-01', projectIds:['missing']}, {projects, teams, users, leaves:[]}), error=>error.code==='PROJECT_NOT_FOUND');
  assert.throws(()=>teamPlan.buildApply({from:'2026-12-08', to:'2026-12-08', mode:'append', days:{}}, {projects, users}), error=>error.code==='INVALID_MODE');
  const withObject=projects.concat([{id:'apply', objects:[{id:'obj-1', name:'Hiša'}]}]);
  assert.throws(()=>teamPlan.buildApply({from:'2026-12-08', to:'2026-12-08', days:{'2026-12-08':[{projectId:'apply', objectId:'other', people:[ana]}]}}, {projects:withObject, users}), error=>error.code==='OBJECT_NOT_IN_PROJECT');
});

function freePort(){
  return new Promise((resolve, reject)=>{
    const server=net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ()=>{
      const {port}=server.address();
      server.close(()=>resolve(port));
    });
  });
}

test('team plan routes enforce roles, leaves, and apply validation', async t=>{
  const root=fs.mkdtempSync(path.join(__dirname, 'team-plan-test-'));
  const secret='synthetic-team-plan-secret-123456789';
  const port=await freePort();
  const email=name=>name+'@example.invalid';
  const users={
    owner:{roles:['Owner']},
    ceo:{roles:['CEO']},
    vodja:{roles:['vodja']},
    zaposlen:{roles:['zaposlen']},
    admin:{roles:['Admin']},
    racun:{roles:['racunovodja']},
    lead:{roles:['vodja']},
    lead2:{roles:['vodja']},
    ana:{roles:['zaposlen'], phone:SECRET_PHONE},
    bor:{roles:['zaposlen']},
    cene:{roles:['zaposlen']},
    odsoten:{roles:['zaposlen'], address:SECRET_ADDRESS},
    disabled:{roles:['zaposlen'], disabled:true}
  };
  const accounts=Object.fromEntries(Object.entries(users).map(([key, user])=>[email(key), {...user, name:key}]));
  const projects=[
    {id:'high-late', name:'Visok', priority:3, deadline:'2026-12-20', requiredCrew:1, address:SECRET_ADDRESS, objects:[]},
    {id:'low-early', name:'Nizek', priority:1, deadline:'2026-12-01', requiredCrew:1, objects:[]},
    {id:'due-early', name:'Prej', priority:2, deadline:'2026-12-03', requiredCrew:1, objects:[]},
    {id:'due-late', name:'Kasneje', priority:2, deadline:'2026-12-18', requiredCrew:1, objects:[]},
    {id:'cont-a', name:'A', priority:2, deadline:null, requiredCrew:1, objects:[]},
    {id:'cont-b', name:'B', priority:2, requiredCrew:1, objects:[]},
    {id:'leave-proj', name:'Dopust', priority:2, requiredCrew:1, objects:[]},
    {id:'book-a', name:'Prvi', priority:3, requiredCrew:2, objects:[]},
    {id:'book-b', name:'Drugi', priority:2, requiredCrew:3, objects:[]},
    {id:'role-ok', name:'Vodja', priority:2, requiredCrew:1, requiredRoles:['vodja'], objects:[]},
    {id:'role-need', name:'Ceo', priority:2, requiredCrew:1, requiredRoles:['CEO'], objects:[]},
    {id:'apply-proj', name:'Vnos', objects:[{id:'obj-1', name:'Hiša'}, {id:'obj-2', name:'Garaža'}]},
    {id:'locked-proj', name:'Zaklenjen', locked:true, priority:3, requiredCrew:1, objects:[{id:'locked-object', name:'Sejf'}]},
    {id:'closed-proj', name:'Zakljucen', done:true, status:'done', priority:3, requiredCrew:1, objects:[]}
  ];
  const linked=['high-late','low-early','due-early','due-late','cont-a','cont-b','leave-proj','book-a','role-ok','role-need','locked-proj'];
  const teams=[
    {id:'ekipa-1', name:'Ekipa 1', leaderEmail:email('lead'), members:[email('lead'), email('ana'), email('bor'), email('odsoten')], projectIds:linked},
    {id:'ekipa-2', name:'Ekipa 2', leaderEmail:email('lead2'), members:[email('lead2'), email('ana'), email('cene')], projectIds:['book-b']}
  ];
  const leaves=[
    {id:'approved', email:email('odsoten'), status:'approved', type:SECRET_TYPE, from:'2026-12-05', to:'2026-12-05', reason:SECRET_REASON, note:SECRET_NOTE},
    {id:'pending', email:email('bor'), status:'pending', type:'leave', from:'2026-12-05', to:'2026-12-05', reason:SECRET_PENDING, note:SECRET_PENDING},
    {id:'rejected', email:email('ana'), status:'rejected', type:'sick', from:'2026-12-05', to:'2026-12-05', reason:SECRET_REASON, note:SECRET_NOTE}
  ];
  fs.writeFileSync(path.join(root, 'users.json'), JSON.stringify(accounts));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify(projects));
  fs.writeFileSync(path.join(root, 'teams.json'), JSON.stringify(teams));
  fs.writeFileSync(path.join(root, 'leaves.json'), JSON.stringify(leaves));
  fs.writeFileSync(path.join(root, 'jobs.json'), '[]');
  fs.writeFileSync(path.join(root, 'todos.json'), '[]');
  fs.mkdirSync(path.join(root, 'workplans'));
  const planFile=path.join(root, 'workplans', 'plan-2026-12.json');
  const plan={days:{
    '2026-12-01':[{id:'keep-1', teamId:'ekipa-1', projectId:'cont-b', people:[email('ana'), email('bor')], note:'Obstojeci'}],
    '2026-12-07':[{id:'locked-item', projectId:'locked-proj', people:[email('zaposlen')], note:'ostani'}],
    '2026-12-08':[{id:'old-8', projectId:'apply-proj', objectId:'obj-1', people:[email('bor')], note:'staro'}]
  }};
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
  const child=spawn(process.execPath, ['server/start.cjs'], {cwd:path.resolve(__dirname, '..'), env:{...process.env, PORT:String(port), DATA_DIR:root, DATA_BACKEND:'local-json', NODE_ENV:'test', JWT_SECRET:secret, FINANCE_REQUIRE_2FA:'false', HT_SANDBOX:'', DATABASE_URL:''}, stdio:['ignore','pipe','pipe']});
  let errors='';
  child.stderr.on('data', chunk=>{errors+=chunk;});
  t.after(async()=>{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit', resolve));
    fs.rmSync(root, {recursive:true, force:true});
  });
  await new Promise((resolve, reject)=>{
    const timer=setTimeout(()=>reject(new Error('Startup timeout: '+errors)), 20000);
    child.stdout.on('data', chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer); resolve();}});
    child.once('exit', code=>{clearTimeout(timer); reject(new Error('Server exited '+code+' '+errors));});
  });
  async function request(who, url, method='GET', body){
    const token=jwt.sign({sub:email(who), scope:'access'}, secret, {expiresIn:'5m'});
    const res=await fetch('http://127.0.0.1:'+port+url, {method, headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'}, ...(body===undefined?{}:{body:JSON.stringify(body)})});
    const text=await res.text();
    let data=null;
    if(text){try{data=JSON.parse(text);}catch{data=text;}}
    return {status:res.status, data};
  }
  function snapshot(){
    const dir=path.join(root, 'workplans');
    const files=fs.readdirSync(dir).sort();
    const hashes={};
    for(const name of files) hashes[name]=crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex');
    const dataHashes={};
    for(const name of ['users.json','projects.json','teams.json','leaves.json']) dataHashes[name]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex');
    return {files, hashes, dataHashes};
  }
  const before=snapshot();
  const proposeBody={from:'2026-12-03', to:'2026-12-03', projectIds:['high-late']};
  const applyBody={from:'2026-12-08', to:'2026-12-08', days:{'2026-12-08':[{projectId:'apply-proj', objectId:'obj-1', people:[email('ana')], note:'novo'}]}};
  for(const role of ['zaposlen','vodja','admin','racun']){
    assert.equal((await request(role, '/workplan/team-plan/propose', 'POST', proposeBody)).status, 403, role);
    assert.equal((await request(role, '/workplan/team-plan/apply', 'POST', applyBody)).status, 403, role);
  }
  for(const role of ['owner','ceo']) assert.equal((await request(role, '/workplan/team-plan/propose', 'POST', proposeBody)).status, 200, role);

  const priority=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-03', to:'2026-12-03', projectIds:['high-late','low-early']});
  assert.equal(priority.status, 200, JSON.stringify(priority.data));
  const priorityDay=priority.data.days['2026-12-03'];
  const highItem=priorityDay.find(item=>item.projectId==='high-late'&&item.teamId==='ekipa-1');
  assert.ok(highItem, JSON.stringify(priorityDay));
  assert.equal(highItem.reason.includes('Prioriteta 3'), true);
  const lowFree=priorityDay.filter(item=>item.projectId==='low-early');
  assert.ok(lowFree.length>=1 && lowFree.every(item=>item.teamId==null));
  const priorityPeople=priorityDay.flatMap(item=>item.people);
  assert.equal(new Set(priorityPeople).size, priorityPeople.length);

  const deadline=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-04', to:'2026-12-04', projectIds:['due-late','due-early']});
  assert.equal(deadline.status, 200);
  const dueTeam=deadline.data.days['2026-12-04'].find(item=>item.projectId==='due-early'&&item.teamId==='ekipa-1');
  assert.ok(dueTeam, JSON.stringify(deadline.data.days));
  assert.equal(dueTeam.reason.includes('rok 2026-12-03'), true);
  assert.equal(deadline.data.days['2026-12-04'].some(item=>item.projectId==='due-late'&&item.teamId==='ekipa-1'), false);

  const continuity=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-01', to:'2026-12-02', projectIds:['cont-a','cont-b']});
  assert.equal(continuity.status, 200, JSON.stringify(continuity.data));
  assert.equal(continuity.data.days['2026-12-01'].some(item=>item.projectId==='cont-b'), true);
  const stayed=continuity.data.days['2026-12-02'].find(item=>item.projectId==='cont-b'&&item.teamId==='ekipa-1');
  assert.ok(stayed, JSON.stringify(continuity.data.days));
  assert.equal(stayed.reason, 'Kontinuiteta ekipe na istem projektu.');

  const leave=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-05', to:'2026-12-05', projectIds:['leave-proj']});
  assert.equal(leave.status, 200, JSON.stringify(leave.data));
  const leavePeople=leave.data.days['2026-12-05'].flatMap(item=>item.people);
  assert.equal(leavePeople.includes(email('odsoten')), false);
  assert.equal(leavePeople.includes(email('bor')), true);
  assert.equal(leavePeople.includes(email('ana')), true);
  const warning=leave.data.warnings.find(item=>item.email===email('odsoten'));
  assert.deepEqual(warning, {code:'APPROVED_LEAVE', date:'2026-12-05', email:email('odsoten'), message:'Odsoten (odobren dopust)'});
  const leaveBlob=JSON.stringify(leave.data);
  for(const secret of [SECRET_REASON, SECRET_NOTE, SECRET_TYPE, SECRET_PENDING, SECRET_PHONE, SECRET_ADDRESS]) assert.equal(leaveBlob.includes(secret), false, secret);

  const booked=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-06', to:'2026-12-06', projectIds:['book-a','book-b']});
  assert.equal(booked.status, 200, JSON.stringify(booked.data));
  const bookedPeople=Object.values(booked.data.days).flat().flatMap(item=>item.people);
  assert.equal(bookedPeople.filter(person=>person===email('ana')).length, 1);

  const rolesOk=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-06', to:'2026-12-06', projectIds:['role-ok','role-need']});
  assert.equal(rolesOk.status, 200, JSON.stringify(rolesOk.data));
  const roleDay=rolesOk.data.days['2026-12-06']||[];
  const rolePeople=id=>roleDay.filter(item=>item.projectId===id).flatMap(item=>item.people);
  assert.ok(rolePeople('role-ok').includes(email('lead')) || rolePeople('role-ok').includes(email('vodja')));
  assert.ok(rolePeople('role-need').includes(email('ceo')));
  const roleSeen=new Set();
  for(const person of roleDay.flatMap(item=>item.people)){
    assert.equal(roleSeen.has(person), false, person);
    roleSeen.add(person);
  }

  const broad=await request('ceo', '/workplan/team-plan/propose', 'POST', {from:'2026-12-01', to:'2026-12-31'});
  assert.equal(broad.status, 200);
  assert.equal(isoCount('2026-12-01','2026-12-31'), 31);
  const broadBlob=JSON.stringify(broad.data.days);
  assert.equal(broadBlob.includes('locked-proj'), false);
  assert.equal(broadBlob.includes('closed-proj'), false);
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-01', to:'2027-01-01'})).status, 400);
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-01', to:'2027-01-01'})).data.code, 'INVALID_RANGE');
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-10', to:'2026-12-01'})).data.code, 'INVALID_RANGE');
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-02-31', to:'2026-03-02'})).data.code, 'INVALID_RANGE');
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-03', to:'2026-12-03', projectIds:['locked-proj']})).data.code, 'PROJECT_LOCKED');
  assert.equal((await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-03', to:'2026-12-03', projectIds:['missing-proj']})).data.code, 'PROJECT_NOT_FOUND');
  const closed=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-03', to:'2026-12-03', projectIds:['closed-proj']});
  assert.equal(closed.status, 200);
  assert.deepEqual(closed.data.days, {});
  assert.deepEqual(snapshot(), before);

  async function rejected(body, code){
    const response=await request('owner', '/workplan/team-plan/apply', 'POST', body);
    assert.equal(response.status, 400, JSON.stringify(response.data));
    assert.equal(response.data.code, code, JSON.stringify(response.data));
    assert.deepEqual(snapshot(), before);
  }
  const day='2026-12-08';
  const item={projectId:'apply-proj', objectId:'obj-1', people:[email('ana')], note:'novo'};
  await rejected({from:day, to:day, mode:'append', days:{[day]:[item]}}, 'INVALID_MODE');
  await rejected({from:day, to:day, mode:'REPLACE-RANGE', days:{[day]:[item]}}, 'INVALID_MODE');
  await rejected({from:day, to:day, mode:null, days:{[day]:[item]}}, 'INVALID_MODE');
  await rejected({from:day, to:day, days:{[day]:[{...item, projectId:'locked-proj', objectId:'locked-object'}]}}, 'PROJECT_LOCKED');
  await rejected({from:day, to:day, days:{[day]:[{...item, people:['ghost@example.invalid']}]}}, 'UNKNOWN_USER');
  await rejected({from:day, to:day, days:{[day]:[{...item, people:[email('disabled')]}]}}, 'USER_DISABLED');
  await rejected({from:day, to:day, days:{[day]:[item, {...item, note:'drugo'}]}}, 'DUPLICATE_PERSON');
  await rejected({from:day, to:'2026-12-09', mode:'merge', days:{[day]:[{...item, people:[email('bor')]}]}}, 'DUPLICATE_PERSON');
  await rejected({from:day, to:day, days:{'2026-12-20':[item]}}, 'INVALID_DATE');
  await rejected({from:'2026-02-01', to:'2026-02-05', days:{'2026-02-31':[item]}}, 'INVALID_DATE');
  await rejected({from:day, to:day, days:{'2026-13-01':[item]}}, 'INVALID_DATE');
  await rejected({from:'2026-12-10', to:'2026-12-01', days:{}}, 'INVALID_RANGE');
  await rejected({from:day, to:day, days:{[day]:[{...item, objectId:'obj-missing'}]}}, 'OBJECT_NOT_IN_PROJECT');
  await rejected({from:day, to:day, days:{[day]:[{...item, projectId:'high-late', objectId:'obj-1'}]}}, 'OBJECT_NOT_IN_PROJECT');
  await rejected({from:day, to:day, days:{[day]:[{...item, note:'x'.repeat(501)}]}}, 'INVALID_NOTE');
  assert.equal(fs.existsSync(path.join(root, 'workplans', 'plan-2026-02.json')), false);

  const workerWrite=await request('zaposlen', '/workplan/month', 'PUT', {start:'2026-12-01', days:{'2026-12-07':[{id:'locked-item', statuses:{[email('zaposlen')]:'Opravljeno'}}]}});
  assert.equal(workerWrite.status, 403);
  assert.equal(workerWrite.data.error, 'PROJECT_LOCKED');
  const leaderWrite=await request('lead', '/workplan/month', 'PUT', {start:'2026-12-01', days:{'2026-12-07':[{projectId:'locked-proj', people:[email('ana')], note:'ne'}]}});
  assert.equal(leaderWrite.status, 403);
  assert.equal(leaderWrite.data.error, 'PROJECT_LOCKED');
  assert.equal(JSON.parse(fs.readFileSync(planFile, 'utf8')).days['2026-12-07'][0].note, 'ostani');
  assert.deepEqual(snapshot(), before);

  const applied=await request('owner', '/workplan/team-plan/apply', 'POST', {from:day, to:day, mode:'replace-range', days:{[day]:[item]}});
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.ok, true);
  assert.deepEqual(applied.data.monthsUpdated, ['2026-12']);
  assert.equal(applied.data.daysUpdated, 1);
  const saved=JSON.parse(fs.readFileSync(planFile, 'utf8'));
  assert.equal(saved.days[day][0].objectId, 'obj-1');
  assert.equal(saved.days[day][0].projectId, 'apply-proj');
  assert.deepEqual(saved.days[day][0].people, [email('ana')]);
  assert.equal(saved.days[day].some(entry=>entry.people.includes(email('bor'))), false);
  assert.equal(saved.days['2026-12-01'][0].projectId, 'cont-b');
  assert.equal(saved.days['2026-12-07'][0].note, 'ostani');
  const month=await request('owner', '/workplan/month?start=2026-12-08');
  assert.equal(month.status, 200);
  assert.equal(month.data.days[day][0].objectId, 'obj-1');
  const ceo=await request('ceo', '/workplan/team-plan/apply', 'POST', {from:'2026-12-09', to:'2026-12-09', mode:'merge', days:{'2026-12-09':[{projectId:'apply-proj', objectId:'obj-2', people:[email('cene')], note:'dodano', teamId:'ekipa-2'}]}});
  assert.equal(ceo.status, 200, JSON.stringify(ceo.data));
  const afterCeo=JSON.parse(fs.readFileSync(planFile, 'utf8'));
  assert.equal(afterCeo.days['2026-12-09'][0].objectId, 'obj-2');
  assert.equal(afterCeo.days[day][0].objectId, 'obj-1');

  const created=await request('owner', '/projects', 'POST', {name:'Planiran', priority:3, deadline:'2026-12-15', requiredCrew:2, requiredRoles:['vodja','študent','s.p.']});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.priority, 3);
  assert.equal(created.data.deadline, '2026-12-15');
  assert.equal(created.data.requiredCrew, 2);
  assert.deepEqual(created.data.requiredRoles, ['vodja','študent','s.p.']);
  const plain=await request('owner', '/projects', 'POST', {name:'Brez polj'});
  assert.equal(plain.status, 201);
  assert.equal(plain.data.priority, undefined);
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slaba prioriteta', priority:4})).status, 400);
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slaba prioriteta', priority:'2'})).data.code, 'INVALID_PRIORITY');
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slaba ekipa', requiredCrew:51})).data.code, 'INVALID_CREW');
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slaba ekipa', requiredCrew:1.5})).data.code, 'INVALID_CREW');
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slab datum', deadline:'2026-02-31'})).data.code, 'INVALID_DEADLINE');
  assert.equal((await request('owner', '/projects', 'POST', {name:'Slabe vloge', requiredRoles:['Admin']})).data.code, 'INVALID_ROLES');
  assert.equal((await request('owner', '/projects', 'POST', {name:'Prevec vlog', requiredRoles:Array.from({length:11}, ()=>'vodja')})).data.code, 'INVALID_ROLES');
  const cleared=await request('owner', '/projects/'+created.data.id, 'PUT', {deadline:'', requiredCrew:0});
  assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
  assert.equal(cleared.data.deadline, null);
  assert.equal(cleared.data.requiredCrew, 0);
  assert.equal(cleared.data.priority, 3);
  const badPut=await request('owner', '/projects/'+created.data.id, 'PUT', {requiredRoles:['racunovodja']});
  assert.equal(badPut.status, 400);
  assert.equal(badPut.data.code, 'INVALID_ROLES');
  const stored=JSON.parse(fs.readFileSync(path.join(root, 'projects.json'), 'utf8')).find(project=>project.id===created.data.id);
  assert.equal(stored.priority, 3);
  assert.equal(stored.deadline, null);
  assert.equal(stored.requiredCrew, 0);
  assert.deepEqual(stored.requiredRoles, ['vodja','študent','s.p.']);
});
