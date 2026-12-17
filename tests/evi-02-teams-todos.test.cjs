const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');
const path=require('path');
const net=require('net');
const vm=require('vm');
const {spawn}=require('child_process');
const jwt=require('jsonwebtoken');
const teamPlan=require('../server/team-plan');

const DAY='2026-12-03';
const SECRET_ACCOUNTANT='SECRET_ACCOUNTANT_TODO_EVI02';
const SECRET_PHONE='SECRET_PHONE_EVI02';
const SECRET_OBJECT='SECRET_OBJECT_NAME_EVI02';

function peopleOf(result, date){
  return (result.days[date]||[]).flatMap(item=>item.people);
}
function assertUnique(list){
  assert.equal(new Set(list).size, list.length, JSON.stringify(list));
}

test('merge and replace-range stay disjoint, and free workers fill only open slots', ()=>{
  const lead='lead@example.invalid';
  const ana='ana@example.invalid';
  const free='free@example.invalid';
  const spare='spare@example.invalid';
  const away='away@example.invalid';
  const users={
    [lead]:{roles:['vodja']},
    [ana]:{roles:['zaposlen']},
    [free]:{roles:['zaposlen'], phone:SECRET_PHONE},
    [spare]:{roles:['študent']},
    [away]:{roles:['sp']}
  };
  const projects=[
    {id:'home', priority:3, requiredCrew:2, objects:[{id:'obj-a', name:SECRET_OBJECT}, {id:'obj-b', name:'Garaža'}]},
    {id:'yard', priority:2, requiredCrew:1, objects:[]},
    {id:'roof', priority:2, deadline:'2026-12-09', requiredCrew:1, requiredRoles:['vodja'], objects:[]}
  ];
  const teams=[{id:'ekipa-1', leaderEmail:lead, members:[lead, ana], projectIds:['home','yard','roof']}];
  const leaves=[{email:away, status:'approved', from:DAY, to:DAY, reason:'SECRET_LEAVE_REASON'}];
  const existingDays={[DAY]:[{teamId:'ekipa-1', projectId:'home', people:[ana], note:'ostani'}]};
  const context={projects, teams, users, leaves, existingDays, todos:[
    {projectId:'home', objectId:'obj-b', audience:'accountant', priority:'Visoka', text:SECRET_ACCOUNTANT, by:SECRET_PHONE},
    {projectId:'home', objectId:'obj-a', audience:'workers', priority:'Nizka', text:'okno'}
  ]};

  const merge=teamPlan.propose({from:DAY, to:DAY, mode:'merge', projectIds:['home','yard']}, context);
  assert.equal(merge.days[DAY].some(item=>item.note==='ostani'), false);
  const home=merge.days[DAY].filter(item=>item.projectId==='home');
  assert.ok(home.some(item=>item.teamId==='ekipa-1'&&item.people.includes(lead)&&!item.people.includes(ana)));
  assert.equal(home[0].objectId, 'obj-a');
  assert.equal(home[0].reason.includes('Odprti ToDo: 1 (visoka 0, srednja 0, nizka 1).'), true);
  const yard=merge.days[DAY].find(item=>item.projectId==='yard');
  assert.equal(yard.teamId, null);
  assert.deepEqual(yard.people, [free]);
  assert.equal(yard.reason, 'Prosti delavec zunaj ekipe.');
  assertUnique(peopleOf(merge, DAY));
  assert.equal(peopleOf(merge, DAY).includes(ana), false);
  assert.equal(peopleOf(merge, DAY).includes(away), false);

  const replaced=teamPlan.propose({from:DAY, to:DAY, mode:'replace-range', projectIds:['home']}, context);
  const replacedPeople=peopleOf(replaced, DAY);
  assert.ok(replacedPeople.includes(ana));
  assert.ok(replacedPeople.includes(lead));
  assert.equal(replacedPeople.includes(free), false);
  assertUnique(replacedPeople);
  assert.equal(replaced.days[DAY].some(item=>item.note==='ostani'), false);
  assert.equal(JSON.stringify(merge).includes(SECRET_ACCOUNTANT), false);
  assert.equal(JSON.stringify(merge).includes(SECRET_PHONE), false);
  assert.equal(JSON.stringify(merge).includes(SECRET_OBJECT), false);
  assert.deepEqual(merge.todoSummary.home, {open:1, high:0, medium:0, low:1});
  assert.deepEqual(merge.freeWorkers[DAY], [{email:spare, inTeam:false}]);
  assert.equal(merge.warnings.some(item=>item.email===away&&item.code==='APPROVED_LEAVE'), true);

  const gap=teamPlan.propose({from:DAY, to:DAY, mode:'replace-range', projectIds:['yard','home']}, {
    projects, teams:[{id:'ekipa-1', members:[lead], projectIds:['home']}], users, leaves, todos:[]
  });
  assert.equal(gap.days[DAY].some(item=>item.projectId==='home'&&item.teamId==='ekipa-1'), true);
  const yardGap=gap.days[DAY].find(item=>item.projectId==='yard');
  assert.equal(yardGap.teamId, null);
  assert.deepEqual(yardGap.people, [free]);
  assert.equal(yardGap.reason, 'Prosti delavec zunaj ekipe.');
  assert.ok(gap.days[DAY].some(item=>item.projectId==='home'&&item.teamId===null&&item.people.includes(ana)));
  assertUnique(peopleOf(gap, DAY));
  assert.deepEqual(gap.freeWorkers[DAY], [{email:spare, inTeam:false}]);

  const short=teamPlan.propose({from:DAY, to:DAY, projectIds:['home']}, {
    projects:[{id:'home', priority:2, requiredCrew:3, requiredRoles:['vodja']}],
    teams:[{id:'ekipa-1', members:[lead], projectIds:['home']}],
    users, leaves:[], todos:[]
  });
  const shortPeople=peopleOf(short, DAY);
  assert.ok(shortPeople.includes(lead));
  assert.ok(shortPeople.includes(ana));
  assert.ok(shortPeople.includes(away));
  assert.equal(shortPeople.includes(free), false);
  assert.equal(shortPeople.includes(spare), false);
  assertUnique(shortPeople);
  assert.equal(short.days[DAY].some(item=>item.teamId===null&&item.people.includes(ana)&&item.people.includes(away)), true);

  const missingRole=teamPlan.propose({from:DAY, to:DAY, projectIds:['roof']}, {
    projects, teams:[], users:{[free]:users[free], [away]:users[away]}, leaves, todos:[]
  });
  assert.equal(missingRole.days[DAY], undefined);
  assert.equal(missingRole.unassigned[0].reason, 'Manjkajo zahtevane vloge.');
  assert.equal(missingRole.unassigned[0].projectId, 'roof');
  assert.deepEqual(missingRole.freeWorkers[DAY], [{email:free, inTeam:false}]);
  assert.equal(missingRole.warnings.some(item=>item.code==='APPROVED_LEAVE'&&item.email===away), true);
});

test('accountant todos never affect summary, order, or object choice', ()=>{
  const ana='ana@example.invalid';
  const users={[ana]:{roles:['zaposlen']}};
  const projects=[
    {id:'books', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-a'}, {id:'obj-b'}]},
    {id:'site', priority:2, deadline:'2026-12-20', requiredCrew:1, objects:[{id:'obj-s'}]}
  ];
  const teams=[{id:'ekipa-1', members:[ana], projectIds:['books','site']}];
  const todos=[
    {projectId:'books', objectId:'obj-b', audience:'accountant', priority:'Visoka', text:SECRET_ACCOUNTANT, done:false},
    {projectId:'books', objectId:'obj-a', audience:'workers', priority:'Nizka', text:'delavci', done:false},
    {projectId:'site', objectId:'obj-s', audience:'workers', priority:'Visoka', text:'gradbišče', done:false},
    {projectId:'site', audience:'accountant', priority:'Visoka', text:SECRET_ACCOUNTANT, done:false}
  ];
  const result=teamPlan.propose({from:DAY, to:DAY, projectIds:['books','site']}, {projects, teams, users, leaves:[], todos});
  assert.deepEqual(result.days[DAY].map(item=>item.projectId), ['site']);
  assert.equal(result.days[DAY][0].objectId, 'obj-s');
  assert.equal(result.todoSummary.books.open, 1);
  assert.equal(result.todoSummary.books.high, 0);
  assert.equal(result.todoSummary.site.high, 1);
  assert.equal(JSON.stringify(result).includes(SECRET_ACCOUNTANT), false);
  const onlyAccountant=teamPlan.propose({from:DAY, to:DAY, projectIds:['books']}, {projects, teams, users, leaves:[], todos:todos.filter(todo=>todo.audience==='accountant')});
  assert.equal(onlyAccountant.todoSummary.books.open, 0);
  assert.equal(onlyAccountant.days[DAY][0].objectId, null);
  assert.equal(onlyAccountant.days[DAY][0].reason.includes('Odprti ToDo'), false);
});

test('disabled, kiosk, and non-work accounts stay out of free workers and assignments', ()=>{
  const worker='worker@example.invalid';
  const disabled='disabled@example.invalid';
  const kiosk='kiosk@example.invalid';
  const screen='screen@example.invalid';
  const admin='admin@example.invalid';
  const finance='finance@example.invalid';
  const books='books@example.invalid';
  const altBooks='alt-books@example.invalid';
  const owner='owner@example.invalid';
  const mixed='mixed@example.invalid';
  const users={
    [worker]:{roles:['zaposlen']},
    [disabled]:{roles:['zaposlen'], disabled:true, phone:SECRET_PHONE},
    [kiosk]:{roles:['TV zaslon'], phone:SECRET_PHONE},
    [screen]:{roles:['TV']},
    [admin]:{roles:['Admin']},
    [finance]:{roles:['finance']},
    [books]:{roles:['racunovodja']},
    [altBooks]:{roles:['računovodja']},
    [owner]:{roles:['Owner']},
    [mixed]:{roles:['zaposlen','racunovodja']}
  };
  const projects=[{id:'p', priority:2, requiredCrew:1, objects:[]}];
  const result=teamPlan.propose({from:DAY, to:'2026-12-04', projectIds:['p']}, {projects, teams:[], users, leaves:[], todos:[]});
  const blob=JSON.stringify(result);
  for(const email of [disabled, kiosk, screen, admin, finance, books, altBooks]) assert.equal(blob.includes(email), false, email);
  assert.equal(blob.includes(SECRET_PHONE), false);
  assert.deepEqual(result.days[DAY][0].people, [mixed]);
  assert.equal(result.days[DAY][0].teamId, null);
  assert.deepEqual(result.freeWorkers[DAY], [
    {email:owner, inTeam:false},
    {email:worker, inTeam:false}
  ]);
  assert.deepEqual(result.freeWorkers['2026-12-04'].map(row=>row.email), [owner, worker]);
  const teamed=teamPlan.propose({from:DAY, to:DAY, projectIds:['p'], crewByProject:{p:0}}, {
    projects, teams:[{id:'ekipa', members:[worker], projectIds:['p']}], users, leaves:[], todos:[]
  });
  assert.equal(teamed.days[DAY], undefined);
  assert.equal(teamed.freeWorkers[DAY].find(row=>row.email===worker).inTeam, true);
  assert.equal(teamed.freeWorkers[DAY].some(row=>row.email===kiosk||row.email===disabled), false);
  assert.throws(()=>teamPlan.buildApply({
    from:DAY, to:DAY, mode:'merge',
    days:{[DAY]:[{projectId:'p', people:[worker]}, {projectId:'p', people:[worker]}]}
  }, {projects, users}), error=>error.code==='DUPLICATE_PERSON');
  assert.throws(()=>teamPlan.buildApply({
    from:DAY, to:DAY, mode:'merge',
    days:{[DAY]:[{projectId:'p', people:[worker]}]}
  }, {projects, users, loadExisting:()=>({[DAY]:[{people:[worker]}]})}), error=>error.code==='DUPLICATE_PERSON');
  assert.throws(()=>teamPlan.buildApply({
    from:DAY, to:DAY, mode:'replace-range',
    days:{[DAY]:[{projectId:'p', people:[kiosk]}]}
  }, {projects, users}), error=>error.code==='TV_READ_ONLY');
  assert.throws(()=>teamPlan.buildApply({
    from:DAY, to:DAY, days:{[DAY]:[{projectId:'p', people:[disabled]}]}
  }, {projects, users}), error=>error.code==='USER_DISABLED');
});

test('plan screen renders free workers and crew with text only', ()=>{
  const html=fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const tabStart=html.indexOf('id="tab-plan"');
  const tab=html.slice(tabStart, html.indexOf('id="planModal"', tabStart));
  assert.ok(tab.includes('Dopolni obstoječi plan'));
  assert.ok(tab.includes('Pripravi na novo'));
  assert.ok(tab.includes('value="merge"'));
  assert.ok(tab.includes('value="replace-range"'));
  const block=html.slice(html.indexOf('/* PLAN-2 */'), html.indexOf('/* /PLAN-2 */'));
  assert.match(block, /textContent/);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML/);
  assert.match(block, /Potrebno št\. ljudi/);
  assert.match(block, /brez ekipe/);
  assert.match(block, /neuvrščen v ekipo/);
  assert.match(block, /crewByProject/);

  function element(tag){
    const node={tag, id:'', className:'', type:'', value:'', checked:false, disabled:false, children:[], _text:'', listeners:{}, attrs:{}};
    node.classList={add(){}, remove(){}, toggle(){}, contains(){return false;}};
    Object.defineProperty(node, 'textContent', {
      get(){return node._text;},
      set(value){node._text=String(value??''); node.children=[];}
    });
    Object.defineProperty(node, 'innerHTML', {
      set(){throw new Error('innerHTML');},
      get(){return node._text;}
    });
    node.appendChild=child=>{node.children.push(child); return child;};
    node.setAttribute=(name, value)=>{node.attrs[name]=String(value);};
    node.getAttribute=name=>node.attrs[name];
    node.addEventListener=()=>{};
    node.querySelectorAll=selector=>{
      const found=[];
      const visit=current=>{
        for(const child of current.children||[]){
          const checkbox=child.tag==='input' && child.type==='checkbox';
          if(selector.includes('checkbox') && checkbox && (!selector.includes(':checked') || child.checked)) found.push(child);
          else if(!selector.includes('checkbox') && selector.includes('input') && child.tag==='input') found.push(child);
          visit(child);
        }
      };
      visit(node);
      return found;
    };
    return node;
  }
  const nodes={};
  const calls=[];
  const payload='<img src=x onerror=alert(1)>';
  const sandbox={
    document:{
      getElementById(id){if(!nodes[id]){nodes[id]=element('div'); nodes[id].id=id;} return nodes[id];},
      createElement:element
    },
    isOwnerOrCeo:()=>true,
    projects:[{id:'p1', name:payload, locked:false, requiredCrew:1, objects:[]}],
    usersDir:{'loose@example.invalid':{name:payload, roles:['zaposlen']}, 'crew@example.invalid':{name:'Ekipa', roles:['zaposlen']}},
    planningTeams:[],
    fetchJSON:async(url, options)=>{calls.push({url, body:options&&options.body}); return {from:DAY, to:DAY, days:{}, freeWorkers:{}, unassigned:[], warnings:[]};},
    toast(){},
    confirm(){return false;}
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(block, sandbox);
  sandbox.fillTeamPlanProjects();
  const projectText=[];
  (function walk(node){
    if(node._text) projectText.push(node._text);
    for(const child of node.children||[]) walk(child);
  })(nodes.teamPlanProjects);
  assert.ok(projectText.includes('Potrebno št. ljudi'));
  assert.ok(projectText.includes(payload));
  const projectTags=[];
  (function walkTags(node){
    projectTags.push(node.tag);
    for(const child of node.children||[]) walkTags(child);
  })(nodes.teamPlanProjects);
  assert.equal(projectTags.includes('img'), false);
  const crew=nodes.teamPlanProjects.querySelectorAll('input').find(input=>input.type==='number');
  assert.ok(crew);
  assert.equal(crew.value, '1');
  crew.value='4';
  sandbox.document.getElementById('teamPlanFrom').value=DAY;
  sandbox.document.getElementById('teamPlanTo').value=DAY;
  sandbox.document.getElementById('teamPlanMode').value='merge';
  const body=sandbox.teamPlanProposeBody(sandbox.teamPlanReadRange(), 'merge', []);
  assert.deepEqual(JSON.parse(JSON.stringify(body.crewByProject)), {p1:4});
  sandbox.teamPlanDraft={
    from:DAY, to:DAY, mode:'merge', days:{}, warnings:[], unassigned:[],
    freeWorkers:{[DAY]:[{email:'loose@example.invalid', inTeam:false}, {email:'crew@example.invalid', inTeam:true}]}
  };
  sandbox.renderTeamPlanDraft();
  const texts=[];
  const tags=[];
  (function walk(node){
    tags.push(node.tag);
    if(node._text) texts.push(node._text);
    for(const child of node.children||[]) walk(child);
  })(nodes.teamPlanDraft);
  const rendered=texts.join('\n');
  assert.equal(tags.includes('img') || tags.includes('script'), false);
  assert.ok(rendered.includes(payload+' — brez ekipe, neuvrščen v ekipo'));
  assert.ok(rendered.includes('Ekipa — v ekipi'));
  assert.ok(rendered.includes('Prosti delavci'));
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

test('workplan and tv todos isolate accountant audience by role', async t=>{
  const root=fs.mkdtempSync(path.join(__dirname, 'evi-02-test-'));
  const secret='synthetic-evi-02-secret-1234567890';
  const port=await freePort();
  const email=name=>name+'@example.invalid';
  const users={
    owner:{roles:['Owner']},
    ceo:{roles:['CEO']},
    vodja:{roles:['vodja']},
    worker:{roles:['zaposlen']},
    student:{roles:['študent']},
    sp:{roles:['sp']},
    books:{roles:['racunovodja']},
    booksAlt:{roles:['računovodja']},
    admin:{roles:['Admin']},
    finance:{roles:['finance']},
    tv:{roles:['TV zaslon'], phone:SECRET_PHONE},
    disabled:{roles:['zaposlen'], disabled:true, phone:SECRET_PHONE},
    free:{roles:['zaposleni']},
    lead:{roles:['vodja']}
  };
  const accounts=Object.fromEntries(Object.entries(users).map(([key, user])=>[email(key), {...user, name:key}]));
  const projects=[{id:'open', name:'Odprt', priority:2, requiredCrew:2, locked:false, objects:[{id:'obj-a', name:'Hiša'}]}];
  const teams=[{id:'ekipa', name:'Ekipa', leaderEmail:email('vodja'), members:[email('vodja'), email('lead')], projectIds:['open']}];
  const workerTodo={id:'todo-workers', projectId:'open', text:'Delo na objektu', audience:'workers', done:false, ts:1, by:email('worker'), people:[email('worker'), email('student'), email('sp'), email('vodja')]};
  const accountantTodo={id:'todo-books', projectId:'open', text:SECRET_ACCOUNTANT, audience:'accountant', done:false, ts:2, by:email('worker'), people:[email('worker'), email('vodja'), email('student'), email('sp'), email('tv')], objectId:'obj-a', priority:'Visoka'};
  fs.writeFileSync(path.join(root, 'users.json'), JSON.stringify(accounts));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify(projects));
  fs.writeFileSync(path.join(root, 'teams.json'), JSON.stringify(teams));
  fs.writeFileSync(path.join(root, 'leaves.json'), '[]');
  fs.writeFileSync(path.join(root, 'jobs.json'), '[]');
  fs.writeFileSync(path.join(root, 'todos.json'), JSON.stringify([workerTodo, accountantTodo]));
  fs.mkdirSync(path.join(root, 'workplans'));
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
    return {status:res.status, data, text};
  }
  function texts(data){
    const list=Array.isArray(data)?data:(data&&Array.isArray(data.items)?data.items:[]);
    return list.map(item=>String(item.text||item.title||''));
  }
  for(const role of ['owner','ceo']){
    const visible=await request(role, '/workplan/todos?projectId=open');
    assert.equal(visible.status, 200, role+' '+visible.text.slice(0, 180));
    assert.ok(texts(visible.data).includes('Delo na objektu'), role);
    assert.ok(texts(visible.data).includes(SECRET_ACCOUNTANT), role);
  }
  for(const role of ['books','booksAlt']){
    const visible=await request(role, '/workplan/todos?projectId=open');
    assert.equal(visible.status, 200, role);
    assert.deepEqual(texts(visible.data), [SECRET_ACCOUNTANT], role);
  }
  for(const role of ['vodja','worker','student','sp','admin','finance']){
    const visible=await request(role, '/workplan/todos?projectId=open');
    assert.equal(visible.status, 200, role+' '+visible.text.slice(0, 180));
    assert.equal(visible.text.includes(SECRET_ACCOUNTANT), false, role);
    if(['vodja','worker','student','sp'].includes(role)) assert.ok(texts(visible.data).includes('Delo na objektu'), role);
  }
  const created=await request('owner', '/workplan/todos', 'POST', {planId:'plan-1', projectId:'open', text:'Nov delovni todo', audience:'accountant', priority:'Visoka'});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.audience, 'workers');
  assert.equal(created.text.includes(SECRET_ACCOUNTANT), false);
  const stored=JSON.parse(fs.readFileSync(path.join(root, 'todos.json'), 'utf8'));
  assert.equal(stored.find(item=>item.id===created.data.id).audience, 'workers');
  const tv=await request('tv', '/tv/todos?projectId=open');
  assert.equal(tv.status, 200, tv.text.slice(0, 180));
  assert.equal(tv.text.includes(SECRET_ACCOUNTANT), false);
  assert.equal(tv.text.includes(SECRET_PHONE), false);
  assert.ok(tv.data.every(item=>item.text!==SECRET_ACCOUNTANT));
  assert.equal((await request('tv', '/workplan/todos?projectId=open')).status, 403);
  assert.equal((await request('disabled', '/workplan/todos?projectId=open')).status, 401);
  const proposed=await request('owner', '/workplan/team-plan/propose', 'POST', {from:DAY, to:DAY, mode:'merge', projectIds:['open']});
  assert.equal(proposed.status, 200, JSON.stringify(proposed.data));
  assert.equal(JSON.stringify(proposed.data).includes(SECRET_ACCOUNTANT), false);
  assert.equal(JSON.stringify(proposed.data).includes(SECRET_PHONE), false);
  assert.equal(proposed.data.todoSummary.open.open, 2);
  assert.equal(proposed.data.todoSummary.open.high, 1);
  const freeEmails=(proposed.data.freeWorkers[DAY]||[]).map(row=>row.email);
  assert.equal(freeEmails.includes(email('tv')), false);
  assert.equal(freeEmails.includes(email('disabled')), false);
  assert.equal(freeEmails.includes(email('books')), false);
  assert.equal(freeEmails.includes(email('free')), true);
  assert.equal(proposed.data.freeWorkers[DAY].find(row=>row.email===email('free')).inTeam, false);
  const assigned=Object.values(proposed.data.days).flat().flatMap(item=>item.people);
  assert.equal(assigned.includes(email('tv')), false);
  assert.equal(assigned.includes(email('disabled')), false);
  assert.equal(new Set(assigned).size, assigned.length);
});
