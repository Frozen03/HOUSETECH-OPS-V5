const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const teamPlan=require('../server/team-plan');
const planner=require('../server/team-planner');
const testRole=require('../server/test-role');
const teamAccess=require('../server/team-access');

test('TV zaslon is a single kiosk role and prototype user keys stay unknown',()=>{
  assert.equal(planner.eligible({roles:['TV zaslon']}),false);
  assert.equal(planner.eligible({roles:['tv zaslon']}),false);
  assert.equal(planner.eligible({roles:[' TV zaslon ']}),false);
  assert.equal(planner.eligible({roles:['TV zaslon','' ]}),false);
  assert.equal(planner.eligible({roles:['TV zaslon','zaposlen']}),true);
  assert.equal(planner.eligible({roles:['zaposlen']}),true);
  assert.ok(testRole.roles.includes('TV zaslon'));
  assert.deepEqual(testRole.effective({roles:['Owner']},'tv zaslon',{NODE_ENV:'development'}),['TV zaslon']);
  const tv='tv-kiosk@example.invalid',worker='worker@example.invalid',day='2026-12-02';
  const users={[tv]:{roles:['TV zaslon'],phone:'SECRET_PHONE'},[worker]:{roles:['zaposlen']}};
  const projects=[{id:'p',locked:false,requiredCrew:1,objects:[]}];
  const teams=[{id:'ekipa',leaderEmail:worker,members:[worker,tv],projectIds:['p']}];
  const proposed=teamPlan.propose({from:day,to:day,projectIds:['p']},{projects,teams,users,leaves:[],existingDays:{[day]:[{projectId:'p',people:[tv],note:'SECRET_LEAVE'}]}});
  const blob=JSON.stringify(proposed);
  assert.equal(blob.includes(tv),false);
  assert.equal(blob.includes('SECRET_PHONE'),false);
  assert.equal(blob.includes('SECRET_LEAVE'),false);
  assert.equal(blob.includes(worker),true);
  assert.throws(()=>teamPlan.buildApply({from:day,to:day,days:{[day]:[{projectId:'p',people:[tv]}]}},{projects,users}),error=>error.code==='TV_READ_ONLY');
  for(const key of ['toString','constructor']){
    assert.throws(()=>teamPlan.buildApply({from:day,to:day,days:{[day]:[{projectId:'p',people:[key]}]}},{projects,users:{}}),error=>error.code==='UNKNOWN_USER'&&error.code!==undefined,key);
  }
  assert.throws(()=>teamAccess.validate({name:'Ekipa',leaderEmail:'lead',members:[tv],projectIds:['p']},[],{lead:{roles:['vodja']},[tv]:{roles:['TV zaslon']},[worker]:{roles:['zaposlen']}},projects,'new'),/delovno vlogo/);
});

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}

test('TV zaslon can read only the kiosk projection and cannot write',async t=>{
  const root=fs.mkdtempSync(path.join(__dirname,'evi-tv1-')),secret='synthetic-evi-tv1-secret-1234567890',port=await freePort();
  const email=key=>key+'@example.invalid';
  const users={
    tv:{name:'Zaslon',roles:['TV zaslon'],phone:'SECRET_PHONE',passwordHash:'SECRET_HASH',finance2fa:{secret:'SECRET_2FA'}},
    loud:{name:'Glasno',roles:['TV ZASLON'],phone:'SECRET_LOUD'},
    mixed:{name:'Mesano',roles:['TV zaslon','zaposlen'],phone:'SECRET_MIXED'},
    oldtv:{name:'Stari',roles:['TV'],phone:'SECRET_OLD'},
    later:{name:'Kasneje',roles:['zaposlen'],phone:'SECRET_LATER'},
    hidden:{name:'Skrit',roles:['zaposlen'],disabled:true,phone:'SECRET_HIDDEN'},
    owner:{name:'Owner',roles:['Owner']},
    worker:{name:'Delavec',roles:['zaposlen'],phone:'SECRET_WORKER'}
  };
  const accounts=Object.fromEntries(Object.entries(users).map(([key,user])=>[email(key),user]));
  const projects=[
    {id:'open',name:'Odprt',address:'Cesta 1',status:'active',paused:false,done:false,locked:false,price:1250,files:[{id:'f',name:'SECRET_FILE'}],objects:[{id:'o',name:'Hiša',secret:'SECRET_OBJECT'}]},
    {id:'locked',name:'Sejf',address:'SECRET_LOCKED_ADDRESS',status:'active',locked:true,price:9999,objects:[{id:'s',name:'Sejf'}]}
  ];
  const teams=[{id:'team-a',name:'Ekipa',leaderEmail:email('worker'),members:[email('worker'),email('tv')],projectIds:['open','locked'],note:'SECRET_TEAM'}];
  fs.mkdirSync(path.join(root,'uploads'),{recursive:true});
  fs.mkdirSync(path.join(root,'workplans'),{recursive:true});
  fs.writeFileSync(path.join(root,'uploads','kiosk-secret.txt'),'SECRET_UPLOAD');
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify(accounts));
  fs.writeFileSync(path.join(root,'projects.json'),JSON.stringify(projects));
  fs.writeFileSync(path.join(root,'teams.json'),JSON.stringify(teams));
  fs.writeFileSync(path.join(root,'jobs.json'),'[]');
  fs.writeFileSync(path.join(root,'todos.json'),JSON.stringify([{id:'todo-1',projectId:'open',text:'SECRET_TODO',audience:'workers',done:false,ts:1}]));
  const plan={days:{
    '2026-12-02':[{id:'show',projectId:'open',objectId:'o',teamId:'team-a',people:[email('worker')],note:'Dan',time:'08:00-16:00',timeFrom:'08:00',timeTo:'16:00',status:'V teku',statuses:{[email('worker')]:'V teku'},doneBy:'',category:'delo',hours:8,leaveReason:'SECRET_LEAVE',sickNote:'SECRET_SICK',phone:'SECRET_PLAN_PHONE'}],
    '2026-12-03':[{id:'hide',projectId:'locked',people:[email('worker')],note:'SECRET_LOCKED_NOTE',leaveType:'SECRET_LEAVE_TYPE'}]
  }};
  const planFile=path.join(root,'workplans','plan-2026-12.json');
  fs.writeFileSync(planFile,JSON.stringify(plan));
  const planHash=crypto.createHash('sha256').update(fs.readFileSync(planFile)).digest('hex');
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+' '+errors));});});
  function tokenFor(who){return jwt.sign({sub:email(who),scope:'access'},secret,{expiresIn:'5m'});}
  async function request(who,url,method='GET',body){
    const res=await fetch('http://127.0.0.1:'+port+url,{method,headers:{Authorization:'Bearer '+tokenFor(who),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const text=await res.text();
    let data=null;if(text){try{data=JSON.parse(text);}catch{data=text;}}
    return {status:res.status,data,text};
  }
  const assigned=await request('owner','/users/'+encodeURIComponent(email('later')),'PATCH',{roles:['tv zaslon']});
  assert.equal(assigned.status,200,JSON.stringify(assigned.data));
  assert.deepEqual(assigned.data.roles,['TV zaslon']);
  assert.equal((await request('owner','/users/'+encodeURIComponent(email('later')),'PATCH',{roles:['ni-vloga']})).status,400);
  const session=await request('tv','/auth/session');
  assert.equal(session.status,200);
  assert.deepEqual(session.data,{email:email('tv'),name:'Zaslon',roles:['TV zaslon'],tvOnly:true});
  const loud=await request('loud','/auth/session');
  assert.deepEqual(loud.data,{email:email('loud'),name:'Glasno',roles:['TV ZASLON'],tvOnly:true});
  const promoted=await request('later','/auth/session');
  assert.deepEqual(promoted.data,{email:email('later'),name:'Kasneje',roles:['TV zaslon'],tvOnly:true});
  const mixed=await request('mixed','/auth/session');
  assert.equal(mixed.status,200);
  assert.equal(mixed.data.tvOnly,undefined);
  assert.deepEqual(mixed.data.roles,['TV zaslon','zaposlen']);
  const legacy=await request('oldtv','/tv/access');
  assert.equal(legacy.status,200);
  assert.equal(legacy.data.allowed,true);
  assert.equal((await request('oldtv','/jobs')).status,403);
  assert.equal((await request('oldtv','/auth/session')).data.tvOnly,true);
  assert.equal((await request('hidden','/auth/session')).status,401);
  const listed=await request('tv','/projects');
  assert.equal(listed.status,200);
  assert.deepEqual(listed.data,[{id:'open',name:'Odprt',address:'Cesta 1',status:'active',paused:false,done:false,objects:[{id:'o',name:'Hiša'}]}]);
  const people=await request('tv','/users');
  assert.equal(people.status,200);
  assert.deepEqual(people.data,{
    [email('tv')]:{email:email('tv'),name:'Zaslon'},
    [email('loud')]:{email:email('loud'),name:'Glasno'},
    [email('mixed')]:{email:email('mixed'),name:'Mesano'},
    [email('oldtv')]:{email:email('oldtv'),name:'Stari'},
    [email('later')]:{email:email('later'),name:'Kasneje'},
    [email('owner')]:{email:email('owner'),name:'Owner'},
    [email('worker')]:{email:email('worker'),name:'Delavec'}
  });
  const crew=await request('tv','/teams');
  assert.deepEqual(crew.data,[{id:'team-a',name:'Ekipa',leaderEmail:email('worker'),members:[email('worker'),email('tv')],projectIds:['open','locked']}]);
  const month=await request('tv','/workplan/month?start=2026-12-01');
  assert.equal(month.status,200,JSON.stringify(month.data));
  assert.deepEqual(month.data,{days:{
    '2026-12-02':[{id:'show',projectId:'open',objectId:'o',teamId:'team-a',people:[email('worker')],note:'Dan',time:'08:00-16:00',timeFrom:'08:00',timeTo:'16:00',status:'V teku',statuses:{[email('worker')]:'V teku'},doneBy:'',category:'delo',hours:8}],
    '2026-12-03':[]
  }});
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(planFile)).digest('hex'),planHash);
  const ownerPlan=await request('owner','/workplan/month?start=2026-12-01');
  assert.equal(JSON.stringify(ownerPlan.data).includes('SECRET_LEAVE'),true);
  const ownerProjects=await request('owner','/projects');
  assert.equal(ownerProjects.data.find(project=>project.id==='open').myTeam,true);
  assert.equal(ownerProjects.data.some(project=>project.id==='locked'),true);
  const visible=JSON.stringify({session:session.data,listed:listed.data,people:people.data,crew:crew.data,month:month.data});
  for(const secretText of ['SECRET_PHONE','SECRET_HASH','SECRET_2FA','SECRET_FILE','SECRET_OBJECT','SECRET_LOCKED','SECRET_TEAM','SECRET_TODO','SECRET_LEAVE','SECRET_SICK','SECRET_PLAN_PHONE','SECRET_HIDDEN','SECRET_UPLOAD','price','myTeam','files','phone']){
    assert.equal(visible.includes(secretText),false,secretText);
  }
  assert.equal(JSON.stringify(people.data).includes('roles'),false);
  assert.equal(JSON.stringify(listed.data).includes('roles'),false);
  assert.equal(JSON.stringify(month.data).includes('roles'),false);
  async function denied(url,method='GET',body){
    const result=await request('tv',url,method,body);
    assert.equal(result.status,403,method+' '+url+' '+result.text.slice(0,180));
    assert.deepEqual(result.data,{error:'TV_READ_ONLY'});
    assert.equal(result.text.includes('SECRET'),false,url);
    return result;
  }
  for(const url of ['/leaves','/jobs','/me/summary','/projects/open/files','/projects/open/todos','/projects/open/media','/finance/docs','/finance/settings','/uploads/kiosk-secret.txt','/catalog','/materials','/reports/summary','/workplan/todos?projectId=open','/workplan/team-plan/propose']){
    await denied(url);
  }
  await denied('/jobs','POST',{projectId:'open',activity:'Ne',hours:1});
  await denied('/workplan/month','PUT',{start:'2026-12-01',days:{}});
  await denied('/workplan/month','PUT',{start:'bad',days:{}});
  await denied('/workplan/team-plan/propose','POST',{from:'2026-12-02',to:'2026-12-02'});
  await denied('/projects/open/todos','POST',{text:'Ne'});
  await denied('/projects/open','PATCH',{name:'Ne'});
  await denied('/projects/open','DELETE');
  await denied('/auth/test-role','POST',{role:'zaposlen'});
  await denied('/users/'+encodeURIComponent(email('worker')),'PATCH',{name:'Ne'});
  assert.equal((await request('mixed','/jobs')).status,200);
  const logout=await request('tv','/auth/logout','POST',{});
  assert.equal(logout.status,200);
  assert.deepEqual(logout.data,{ok:true});
  assert.equal((await request('tv','/auth/session')).status,401);
});
