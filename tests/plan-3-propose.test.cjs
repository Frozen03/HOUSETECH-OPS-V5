const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const net=require('net');
const {spawn}=require('child_process');
const jwt=require('jsonwebtoken');
const teamPlan=require('../server/team-plan');

const SECRET_TODO='SECRET_TODO_TEXT_PLAN3';
const SECRET_AUTHOR='SECRET_TODO_AUTHOR_PLAN3';
const SECRET_OBJECT='SECRET_OBJECT_NAME_PLAN3';
const SECRET_LOCKED='SECRET_LOCKED_TODO_PLAN3';
const SECRET_DONE='SECRET_DONE_TODO_PLAN3';
const DAY='2026-12-03';

function planError(input, context){
  return ()=>teamPlan.propose(input, context);
}

test('crewByProject overrides crew, skips zero, and rejects bad maps', ()=>{
  const ana='ana@example.invalid';
  const bor='bor@example.invalid';
  const users={[ana]:{roles:['zaposlen']}, [bor]:{roles:['zaposlen']}};
  const keep={id:'keep', priority:2, requiredCrew:2, objects:[{id:'obj-keep', name:SECRET_OBJECT}]};
  const other={id:'other', priority:2, requiredCrew:1, objects:[]};
  const boost={id:'boost', priority:2, requiredCrew:5, objects:[]};
  const locked={id:'locked-proj', priority:3, locked:true, requiredCrew:1, objects:[]};
  const closed={id:'closed-proj', done:true, status:'done', priority:3, requiredCrew:1, objects:[]};
  const named={id:'constructor', priority:2, requiredCrew:1, objects:[]};
  const projects=[keep, other, boost, locked, closed, named];
  const teams=[
    {id:'ekipa-keep', members:[ana], projectIds:['keep']},
    {id:'ekipa-other', members:[bor], projectIds:['keep','other','boost']}
  ];
  const existingDays={[DAY]:[{teamId:'ekipa-keep', projectId:'keep', objectId:'obj-keep', people:[ana], note:'KEEP_NOTE'}]};
  const base={projects, teams, users, leaves:[], existingDays};

  const skipped=teamPlan.propose({from:DAY, to:DAY, projectIds:['keep','other'], keepExisting:true, crewByProject:{keep:0, other:1}}, base);
  const kept=skipped.days[DAY].find(item=>item.projectId==='keep');
  const moved=skipped.days[DAY].find(item=>item.projectId==='other');
  assert.deepEqual(kept.people, [ana]);
  assert.equal(kept.note, 'KEEP_NOTE');
  assert.equal(kept.objectId, 'obj-keep');
  assert.deepEqual(moved.people, [bor]);
  assert.equal(skipped.unassigned.some(item=>item.projectId==='keep'), false);
  assert.equal(keep.requiredCrew, 2);

  const filled=teamPlan.propose({from:DAY, to:DAY, projectIds:['keep','other'], keepExisting:true}, base);
  assert.equal(filled.days[DAY].some(item=>item.projectId==='keep'&&item.people.includes(bor)), true);
  assert.equal(filled.days[DAY].some(item=>item.projectId==='other'), false);
  assert.equal(filled.unassigned.some(item=>item.projectId==='other'), true);

  const dropped=teamPlan.propose({from:DAY, to:DAY, projectIds:['keep'], keepExisting:false, crewByProject:{keep:0}}, base);
  assert.equal(dropped.days[DAY], undefined);
  assert.deepEqual(dropped.unassigned, []);

  const boosted=teamPlan.propose({from:DAY, to:DAY, projectIds:['boost'], keepExisting:false, crewByProject:{boost:1}}, base);
  assert.deepEqual(boosted.days[DAY].flatMap(item=>item.people), [bor]);
  assert.equal(boost.requiredCrew, 5);
  const blocked=teamPlan.propose({from:DAY, to:DAY, projectIds:['boost'], keepExisting:false}, base);
  assert.equal(blocked.days[DAY], undefined);
  assert.equal(blocked.unassigned[0].projectId, 'boost');

  const zeroCrew={id:'zero', priority:2, requiredCrew:0, objects:[]};
  const natural=teamPlan.propose({from:DAY, to:DAY, projectIds:['zero']}, {projects:[zeroCrew], teams:[{id:'ekipa-z', members:[ana], projectIds:['zero']}], users, leaves:[]});
  assert.deepEqual(natural.days[DAY].flatMap(item=>item.people), [ana]);

  const closedOk=teamPlan.propose({from:DAY, to:DAY, projectIds:['closed-proj'], keepExisting:false, crewByProject:{'closed-proj':1}}, base);
  assert.deepEqual(closedOk.days, {});

  function fails(crewByProject, code){
    assert.throws(planError({from:DAY, to:DAY, crewByProject}, base), error=>error.code===code&&error.status===400);
  }
  fails(null, 'INVALID_CREW');
  fails([], 'INVALID_CREW');
  fails('2', 'INVALID_CREW');
  fails(2, 'INVALID_CREW');
  fails(true, 'INVALID_CREW');
  fails({keep:'2'}, 'INVALID_CREW');
  fails({keep:1.5}, 'INVALID_CREW');
  fails({keep:-1}, 'INVALID_CREW');
  fails({keep:51}, 'INVALID_CREW');
  fails({keep:NaN}, 'INVALID_CREW');
  fails({keep:Infinity}, 'INVALID_CREW');
  fails({keep:true}, 'INVALID_CREW');
  fails({keep:null}, 'INVALID_CREW');
  fails({missing:1}, 'PROJECT_NOT_FOUND');
  fails({'locked-proj':1}, 'PROJECT_LOCKED');
  fails({'locked-proj':99}, 'PROJECT_LOCKED');
  for(const key of ['__proto__','constructor','prototype']){
    const crewByProject=JSON.parse('{"'+key+'":1}');
    assert.equal(Object.prototype.hasOwnProperty.call(crewByProject, key), true);
    fails(crewByProject, 'PROJECT_NOT_FOUND');
  }
  fails({constructor:1}, 'PROJECT_NOT_FOUND');

  const inherited=Object.create({inherited:4});
  inherited.keep=1;
  const ignored=teamPlan.propose({from:DAY, to:DAY, projectIds:['keep'], keepExisting:false, crewByProject:inherited}, base);
  assert.equal(ignored.days[DAY].some(item=>item.projectId==='keep'), true);

  const many=Array.from({length:101}, (_, index)=>({id:'p'+String(index).padStart(3,'0'), requiredCrew:1}));
  const tooMany={};
  for(const project of many) tooMany[project.id]=1;
  fails.call(null, tooMany, 'INVALID_CREW');
  assert.throws(planError({from:DAY, to:DAY, crewByProject:tooMany}, {projects:many, teams:[], users, leaves:[]}), error=>error.code==='INVALID_CREW'&&error.status===400);
  const hundred=many.slice(0, 100);
  const exact={};
  for(const project of hundred) exact[project.id]=50;
  const accepted=teamPlan.propose({from:DAY, to:DAY, projectIds:['p000'], crewByProject:exact}, {projects:hundred, teams:[], users, leaves:[]});
  assert.equal(accepted.unassigned[0].projectId, 'p000');
  assert.equal(accepted.todoSummary.p000.open, 0);
});

test('open todos rank Visoka above Srednja above Nizka and prefill objectId', ()=>{
  const ana='ana@example.invalid';
  const bor='bor@example.invalid';
  const cene='cene@example.invalid';
  const users={[ana]:{roles:['zaposlen'], phone:SECRET_AUTHOR}, [bor]:{roles:['zaposlen']}, [cene]:{roles:['zaposlen']}};
  const high={id:'rank-high', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-b', name:SECRET_OBJECT}, {id:'obj-a', name:'Hiša'}]};
  const mid={id:'rank-mid', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-m', name:'Garaža'}]};
  const low={id:'rank-low', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[]};
  const sooner={id:'sooner', priority:2, deadline:'2026-12-04', requiredCrew:1, objects:[]};
  const later={id:'later', priority:2, deadline:'2026-12-28', requiredCrew:1, objects:[]};
  const important={id:'important', priority:3, deadline:'2026-12-28', requiredCrew:1, objects:[]};
  const contA={id:'cont-a', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[]};
  const contB={id:'cont-b', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[]};
  const locked={id:'locked-proj', locked:true, priority:3, requiredCrew:1, objects:[{id:'locked-obj', name:SECRET_OBJECT}]};
  const closed={id:'closed-proj', done:true, status:'done', priority:3, requiredCrew:1, objects:[]};
  const projects=[high, mid, low, sooner, later, important, contA, contB, locked, closed];
  const teams=[
    {id:'ekipa-a', members:[ana], projectIds:['rank-high','rank-mid','rank-low','sooner','later','important','cont-a','cont-b']},
    {id:'ekipa-b', members:[bor], projectIds:['rank-high','rank-mid','rank-low']},
    {id:'ekipa-c', members:[cene], projectIds:['rank-high','rank-mid','rank-low']}
  ];
  const todos=[
    {id:'h1', projectId:'rank-high', objectId:'obj-b', text:SECRET_TODO, by:SECRET_AUTHOR, priority:'Visoka', done:false},
    {id:'h2', projectId:'rank-high', objectId:'obj-a', text:SECRET_TODO, priority:'HIGH', done:false},
    {id:'h3', projectId:'rank-high', objectId:'obj-a', text:SECRET_TODO, priority:' high ', done:false},
    {id:'h4', projectId:'rank-high', objectId:'not-an-object', text:SECRET_TODO, priority:'Visoka', done:false},
    {id:'h5', projectId:'rank-high', objectId:'obj-b', text:SECRET_DONE, priority:'Visoka', done:true},
    {id:'m1', projectId:'rank-mid', objectId:'obj-m', text:SECRET_TODO, priority:'Srednja', done:false},
    {id:'m2', projectId:'rank-mid', objectId:'obj-m', text:SECRET_TODO, priority:'Medium', done:false},
    {id:'m3', projectId:'rank-mid', text:SECRET_DONE, priority:'Visoka', done:false, completed:true, status:'completed'},
    {id:'l1', projectId:'rank-low', text:SECRET_TODO, priority:'Nizka', done:false},
    {id:'l2', projectId:'rank-low', text:SECRET_TODO, priority:'LOW', done:false},
    {id:'l3', projectId:'rank-low', text:SECRET_TODO, priority:'', done:false},
    {id:'l4', projectId:'rank-low', text:SECRET_TODO, priority:'neznano', done:false, status:'DONE'},
    {id:'l5', projectId:'rank-low', text:SECRET_TODO, priority:'Nizka', done:false, state:'Completed'},
    {id:'locked', projectId:'locked-proj', objectId:'locked-obj', text:SECRET_LOCKED, by:SECRET_AUTHOR, priority:'Visoka', done:false},
    {id:'closed', projectId:'closed-proj', text:SECRET_LOCKED, priority:'Visoka', done:false},
    {id:'soon', projectId:'sooner', text:SECRET_TODO, priority:'Nizka', done:false},
    {id:'late', projectId:'later', text:SECRET_TODO, priority:'Visoka', done:false},
    {id:'late2', projectId:'later', text:SECRET_TODO, priority:'Visoka', done:false},
    {id:'imp', projectId:'important', text:SECRET_TODO, priority:'Nizka', done:false},
    {id:'ca', projectId:'cont-a', text:SECRET_TODO, priority:'Visoka', done:false},
    {id:'cb', projectId:'cont-b', text:SECRET_TODO, priority:'visoka', done:false}
  ];
  const context={projects, teams, users, leaves:[], todos};
  const ranked=teamPlan.propose({from:DAY, to:DAY, projectIds:['rank-low','rank-high','rank-mid']}, context);
  assert.deepEqual(ranked.days[DAY].map(item=>item.projectId), ['rank-high','rank-mid','rank-low']);
  const highRow=ranked.days[DAY][0];
  assert.equal(highRow.objectId, 'obj-a');
  assert.equal(highRow.reason.includes('Odprti ToDo: 4 (visoka 4, srednja 0, nizka 0).'), true);
  assert.equal(ranked.days[DAY][1].objectId, 'obj-m');
  assert.equal(ranked.days[DAY][1].reason.includes('Odprti ToDo: 2 (visoka 0, srednja 2, nizka 0).'), true);
  assert.equal(ranked.days[DAY][2].objectId, null);
  assert.equal(ranked.days[DAY][2].reason.includes('Odprti ToDo: 3 (visoka 0, srednja 0, nizka 3).'), true);
  assert.deepEqual(ranked.todoSummary['rank-high'], {open:4, high:4, medium:0, low:0});
  assert.deepEqual(ranked.todoSummary['rank-mid'], {open:2, high:0, medium:2, low:0});
  assert.deepEqual(ranked.todoSummary['rank-low'], {open:3, high:0, medium:0, low:3});
  assert.equal(Object.hasOwn(ranked.todoSummary, 'locked-proj'), false);
  assert.equal(Object.hasOwn(ranked.todoSummary, 'closed-proj'), false);
  for(const key of Object.keys(ranked.todoSummary)){
    for(const field of ['open','high','medium','low']) assert.equal(typeof ranked.todoSummary[key][field], 'number');
  }
  const blob=JSON.stringify(ranked);
  for(const secret of [SECRET_TODO, SECRET_AUTHOR, SECRET_OBJECT, SECRET_LOCKED, SECRET_DONE]) assert.equal(blob.includes(secret), false, secret);

  const deadline=teamPlan.propose({from:DAY, to:DAY, projectIds:['later','sooner']}, context);
  assert.deepEqual(deadline.days[DAY].map(item=>item.projectId), ['sooner']);
  const priority=teamPlan.propose({from:DAY, to:DAY, projectIds:['later','important']}, context);
  assert.deepEqual(priority.days[DAY].map(item=>item.projectId), ['important']);

  const continuity=teamPlan.propose({
    from:'2026-12-01',
    to:'2026-12-02',
    projectIds:['cont-a','cont-b'],
    keepExisting:true
  }, {...context, existingDays:{'2026-12-01':[{teamId:'ekipa-a', projectId:'cont-b', people:[ana], note:'ostani'}]}});
  assert.deepEqual(continuity.days['2026-12-02'].map(item=>item.projectId), ['cont-b']);
  assert.equal(continuity.days['2026-12-02'][0].reason.startsWith('Kontinuiteta ekipe na istem projektu.'), true);
  assert.equal(continuity.days['2026-12-02'][0].reason.includes('visoka 1'), true);

  const broad=teamPlan.propose({from:DAY, to:DAY}, context);
  assert.equal(Object.hasOwn(broad.todoSummary, 'locked-proj'), false);
  assert.equal(Object.hasOwn(broad.todoSummary, 'closed-proj'), false);
  assert.equal(JSON.stringify(broad).includes(SECRET_LOCKED), false);
  assert.deepEqual(teamPlan.propose({from:DAY, to:DAY, projectIds:['rank-low','rank-high','rank-mid']}, context), ranked);

  const tieProjects=[
    {id:'tie', priority:2, requiredCrew:1, objects:[{id:'obj-b'}, {id:'obj-a'}, {id:'obj-c'}]}
  ];
  const tieTeam=[{id:'ekipa-a', members:[ana], projectIds:['tie']}];
  function chosen(list){
    const result=teamPlan.propose({from:DAY, to:DAY, projectIds:['tie']}, {projects:tieProjects, teams:tieTeam, users, leaves:[], todos:list});
    return result.days[DAY][0].objectId;
  }
  assert.equal(chosen([
    {projectId:'tie', objectId:'obj-b', priority:'Srednja'},
    {projectId:'tie', objectId:'obj-a', priority:'Visoka'}
  ]), 'obj-a');
  assert.equal(chosen([
    {projectId:'tie', objectId:'obj-a', priority:'Visoka'},
    {projectId:'tie', objectId:'obj-b', priority:'Visoka'},
    {projectId:'tie', objectId:'obj-b', priority:'Srednja'}
  ]), 'obj-b');
  assert.equal(chosen([
    {projectId:'tie', objectId:'obj-a', priority:'Srednja'},
    {projectId:'tie', objectId:'obj-b', priority:'Srednja'},
    {projectId:'tie', objectId:'obj-b', priority:'Nizka'}
  ]), 'obj-b');
  assert.equal(chosen([
    {projectId:'tie', objectId:'obj-b', priority:'Visoka'},
    {projectId:'tie', objectId:'obj-a', priority:'high'}
  ]), 'obj-a');
  const plain=teamPlan.propose({from:DAY, to:DAY, projectIds:['tie']}, {projects:[{id:'tie', priority:2, requiredCrew:1, objects:[]}], teams:tieTeam, users, leaves:[], todos:[{projectId:'tie', text:SECRET_TODO, priority:'Visoka'}]});
  assert.equal(plain.days[DAY][0].objectId, null);
  assert.equal(plain.days[DAY][0].reason.includes('Odprti ToDo: 1 (visoka 1, srednja 0, nizka 0).'), true);
  assert.equal(JSON.stringify(plain).includes(SECRET_TODO), false);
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

test('propose route and workplan month enforce crew, todos, and yearMonth', async t=>{
  const root=fs.mkdtempSync(path.join(__dirname, 'plan-3-test-'));
  const secret='synthetic-plan-3-secret-1234567890';
  const port=await freePort();
  const email=name=>name+'@example.invalid';
  const projects=[
    {id:'rank-high', name:'Visoka', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-b', name:SECRET_OBJECT}, {id:'obj-a', name:'Hiša'}]},
    {id:'rank-mid', name:'Srednja', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-m', name:'Garaža'}]},
    {id:'rank-low', name:'Nizka', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[]},
    {id:'keep', name:'Obdrži', priority:2, requiredCrew:2, objects:[{id:'obj-keep', name:'Hiša'}]},
    {id:'other', name:'Drugi', priority:2, requiredCrew:1, objects:[]},
    {id:'boost', name:'Povečaj', priority:2, requiredCrew:5, objects:[]},
    {id:'locked-proj', name:'Zaklenjen', locked:true, priority:3, requiredCrew:1, objects:[{id:'locked-obj', name:SECRET_OBJECT}]},
    {id:'closed-proj', name:'Zaključen', done:true, status:'done', priority:3, requiredCrew:1, objects:[]}
  ];
  const teams=[
    {id:'ekipa-a', name:'A', leaderEmail:email('ana'), members:[email('ana')], projectIds:['rank-high','rank-mid','rank-low']},
    {id:'ekipa-b', name:'B', leaderEmail:email('bor'), members:[email('bor')], projectIds:['rank-high','rank-mid','rank-low']},
    {id:'ekipa-c', name:'C', leaderEmail:email('cene'), members:[email('cene')], projectIds:['rank-high','rank-mid','rank-low']},
    {id:'ekipa-keep', name:'Keep', leaderEmail:email('dana'), members:[email('dana')], projectIds:['keep']},
    {id:'ekipa-other', name:'Other', leaderEmail:email('eva'), members:[email('eva')], projectIds:['keep','other','boost']}
  ];
  const users={
    owner:{roles:['Owner']},
    ceo:{roles:['CEO']},
    zaposlen:{roles:['zaposlen']},
    ana:{roles:['zaposlen']},
    bor:{roles:['zaposlen']},
    cene:{roles:['zaposlen']},
    dana:{roles:['zaposlen']},
    eva:{roles:['zaposlen']}
  };
  const accounts=Object.fromEntries(Object.entries(users).map(([key, user])=>[email(key), {...user, name:key}]));
  const todos=[
    {id:'h1', projectId:'rank-high', objectId:'obj-b', text:SECRET_TODO, by:SECRET_AUTHOR, priority:'Visoka', done:false},
    {id:'h2', projectId:'rank-high', objectId:'obj-a', text:SECRET_TODO, priority:'HIGH', done:false},
    {id:'h3', projectId:'rank-high', objectId:'obj-a', text:SECRET_TODO, priority:'high', done:false},
    {id:'h4', projectId:'rank-high', objectId:'not-an-object', text:SECRET_TODO, priority:'Visoka', done:false},
    {id:'h5', projectId:'rank-high', objectId:'obj-b', text:SECRET_DONE, priority:'Visoka', done:true},
    {id:'m1', projectId:'rank-mid', objectId:'obj-m', text:SECRET_TODO, priority:'Srednja', done:false},
    {id:'m2', projectId:'rank-mid', objectId:'obj-m', text:SECRET_TODO, priority:'medium', done:false},
    {id:'m3', projectId:'rank-mid', text:SECRET_DONE, priority:'Visoka', completed:true, status:'completed', done:false},
    {id:'l1', projectId:'rank-low', text:SECRET_TODO, priority:'Nizka', done:false},
    {id:'l2', projectId:'rank-low', text:SECRET_TODO, priority:'low', done:false},
    {id:'l3', projectId:'rank-low', text:SECRET_TODO, priority:'', done:false},
    {id:'l4', projectId:'rank-low', text:SECRET_TODO, priority:'neznano', done:false},
    {id:'locked', projectId:'locked-proj', objectId:'locked-obj', text:SECRET_LOCKED, by:SECRET_AUTHOR, priority:'Visoka', done:false},
    {id:'closed', projectId:'closed-proj', text:SECRET_LOCKED, priority:'Visoka', done:false}
  ];
  fs.writeFileSync(path.join(root, 'users.json'), JSON.stringify(accounts));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify(projects));
  fs.writeFileSync(path.join(root, 'teams.json'), JSON.stringify(teams));
  fs.writeFileSync(path.join(root, 'leaves.json'), '[]');
  fs.writeFileSync(path.join(root, 'jobs.json'), '[]');
  fs.writeFileSync(path.join(root, 'todos.json'), JSON.stringify(todos));
  fs.mkdirSync(path.join(root, 'workplans'));
  const planFile=path.join(root, 'workplans', 'plan-2026-12.json');
  fs.writeFileSync(planFile, JSON.stringify({days:{
    '2026-12-10':[{id:'keep-1', teamId:'ekipa-keep', projectId:'keep', objectId:'obj-keep', people:[email('dana')], note:'KEEP_NOTE'}],
    '2026-12-11':[{id:'month-1', projectId:'rank-low', people:[email('ana')], note:'Mesec'}]
  }}));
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
    const names=['users.json','projects.json','teams.json','leaves.json','todos.json'];
    const hashes={};
    for(const name of names) hashes[name]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex');
    hashes['plan-2026-12.json']=crypto.createHash('sha256').update(fs.readFileSync(planFile)).digest('hex');
    return hashes;
  }
  const before=snapshot();
  const denied=await request('zaposlen', '/workplan/team-plan/propose', 'POST', {from:DAY, to:DAY, projectIds:['rank-high']});
  assert.equal(denied.status, 403);

  const ranked=await request('owner', '/workplan/team-plan/propose', 'POST', {from:DAY, to:DAY, projectIds:['rank-low','rank-high','rank-mid']});
  assert.equal(ranked.status, 200, JSON.stringify(ranked.data));
  assert.deepEqual(ranked.data.days[DAY].map(item=>item.projectId), ['rank-high','rank-mid','rank-low']);
  assert.equal(ranked.data.days[DAY][0].objectId, 'obj-a');
  assert.equal(ranked.data.days[DAY][0].reason.includes('visoka 4'), true);
  assert.deepEqual(ranked.data.todoSummary['rank-high'], {open:4, high:4, medium:0, low:0});
  assert.deepEqual(ranked.data.todoSummary['rank-mid'], {open:2, high:0, medium:2, low:0});
  assert.deepEqual(ranked.data.todoSummary['rank-low'], {open:4, high:0, medium:0, low:4});
  assert.equal(Object.hasOwn(ranked.data.todoSummary, 'locked-proj'), false);
  assert.equal(Object.hasOwn(ranked.data.todoSummary, 'closed-proj'), false);
  const rankedBlob=JSON.stringify(ranked.data);
  for(const secretText of [SECRET_TODO, SECRET_AUTHOR, SECRET_OBJECT, SECRET_LOCKED, SECRET_DONE]) assert.equal(rankedBlob.includes(secretText), false, secretText);

  const skipped=await request('ceo', '/workplan/team-plan/propose', 'POST', {from:'2026-12-10', to:'2026-12-10', projectIds:['keep','other'], keepExisting:true, crewByProject:{keep:0}});
  assert.equal(skipped.status, 200, JSON.stringify(skipped.data));
  const kept=skipped.data.days['2026-12-10'].filter(item=>item.projectId==='keep');
  assert.deepEqual(kept.map(item=>item.people), [[email('dana')]]);
  assert.equal(kept[0].note, 'KEEP_NOTE');
  assert.equal(skipped.data.days['2026-12-10'].some(item=>item.projectId==='other'&&item.people.includes(email('eva'))), true);
  assert.equal(skipped.data.unassigned.some(item=>item.projectId==='keep'), false);

  const boosted=await request('owner', '/workplan/team-plan/propose', 'POST', {from:'2026-12-12', to:'2026-12-12', projectIds:['boost'], crewByProject:{boost:1}});
  assert.equal(boosted.status, 200, JSON.stringify(boosted.data));
  assert.deepEqual(boosted.data.days['2026-12-12'].flatMap(item=>item.people), [email('eva')]);
  const stillFive=JSON.parse(fs.readFileSync(path.join(root, 'projects.json'), 'utf8')).find(project=>project.id==='boost');
  assert.equal(stillFive.requiredCrew, 5);

  async function rejected(crewByProject, code){
    const response=await request('owner', '/workplan/team-plan/propose', 'POST', {from:DAY, to:DAY, crewByProject});
    assert.equal(response.status, 400, JSON.stringify(response.data));
    assert.equal(response.data.code, code, JSON.stringify(response.data));
  }
  await rejected({boost:'1'}, 'INVALID_CREW');
  await rejected({boost:1.5}, 'INVALID_CREW');
  await rejected({boost:-1}, 'INVALID_CREW');
  await rejected({boost:51}, 'INVALID_CREW');
  await rejected([], 'INVALID_CREW');
  await rejected(null, 'INVALID_CREW');
  await rejected({missing:1}, 'PROJECT_NOT_FOUND');
  await rejected({'locked-proj':2}, 'PROJECT_LOCKED');
  await rejected(JSON.parse('{"__proto__":1}'), 'PROJECT_NOT_FOUND');
  await rejected(JSON.parse('{"constructor":1}'), 'PROJECT_NOT_FOUND');
  await rejected(JSON.parse('{"prototype":1}'), 'PROJECT_NOT_FOUND');
  const overflow={};
  for(let index=0; index<101; index+=1) overflow['p'+index]=1;
  await rejected(overflow, 'INVALID_CREW');
  assert.deepEqual(snapshot(), before);

  const monthDay=await request('owner', '/workplan/month?start=2026-12-11');
  assert.equal(monthDay.status, 200, JSON.stringify(monthDay.data));
  assert.equal(monthDay.data.days['2026-12-11'][0].note, 'Mesec');
  const monthOnly=await request('owner', '/workplan/month?start=2026-12');
  assert.equal(monthOnly.status, 200);
  assert.equal(monthOnly.data.days['2026-12-11'][0].id, 'month-1');
  const emptyMonth=await request('owner', '/workplan/month?start=2026-11-01');
  assert.equal(emptyMonth.status, 200);
  assert.deepEqual(emptyMonth.data.days, {});
  const missing=await request('owner', '/workplan/month');
  assert.equal(missing.status, 400);
  for(const start of ['2026-13','2026-00','2026-12-32','2026-12-00','2026-13-01','../2026-12','2026-12-01/../../../etc/passwd','202613','2026-1-01','2026-12-1','2026-12-01extra','2026/12/01']){
    const response=await request('owner', '/workplan/month?start='+encodeURIComponent(start));
    assert.equal(response.status, 400, start);
    assert.equal(response.data.error, 'INVALID_MONTH', start+' '+JSON.stringify(response.data));
  }
  const doubled=await request('owner', '/workplan/month?start=2026-12-01&start=../../etc/passwd');
  assert.equal(doubled.status, 400);
  assert.equal(fs.readdirSync(path.join(root, 'workplans')).filter(name=>name.startsWith('plan-')).sort().join(','), 'plan-2026-12.json');
  assert.equal(JSON.parse(fs.readFileSync(planFile, 'utf8')).days['2026-12-10'][0].note, 'KEEP_NOTE');
});
