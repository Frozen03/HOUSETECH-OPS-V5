const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),vm=require('vm'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');

function read(file){return fs.readFileSync(file,'utf8');}

test('Manager PRO drops Ponastavi 2FA and the legacy TV checkbox, and saving drops a stored TV role',async()=>{
  const control=read('web/Control.html');
  const admin=read('web/manager-admin.js');
  const index=read('web/index.html');
  for(const source of [control,admin,index]){
    assert.equal(source.includes('Ponastavi 2FA'),false);
    assert.equal(source.includes('Dodeli TV'),false);
  }
  for(const source of [control,admin]){
    assert.equal(source.includes('admReset2fa'),false);
    assert.equal(source.includes('roleTV'),false);
  }
  assert.match(control,/id="roleTvZaslon"/);
  assert.match(control,/>TV zaslon</);
  assert.match(admin,/roleTvZaslon/);
  assert.match(admin,/roles\.push\('TV zaslon'\)/);
  assert.doesNotMatch(admin,/\.innerHTML\s*=|insertAdjacentHTML|onclick\s*=\s*["'`]/);
  assert.doesNotMatch(control,/onclick\s*=/);
  const known=vm.runInNewContext('('+admin.match(/const known=(\[[^\]]+\])/)[1]+')');
  assert.ok(known.includes('TV'));
  assert.ok(known.includes('TV zaslon'));

  const {sandbox,elements}=boot();
  sandbox.__users={
    'legacy@example.invalid':{name:'Legacy',roles:['TV','TV zaslon','arhiv-vloga']},
    'worker@example.invalid':{name:'Worker',roles:['zaposlen','TV']}
  };
  vm.runInContext('usersDir=globalThis.__users;managerUser={roles:["CEO"],email:"ceo@example.invalid"};',sandbox);
  vm.runInContext('admEditUser("legacy@example.invalid")',sandbox);
  assert.equal(elements.roleTvZaslon.checked,true);
  assert.equal(elements.roleTV,undefined);
  await elements.admUserForm.listeners.submit[0]({preventDefault(){}});
  const kept=sandbox.__calls.filter(call=>call.method==='PATCH');
  assert.equal(kept.at(-1).url,'/users/'+encodeURIComponent('legacy@example.invalid'));
  assert.deepEqual(hostList(kept.at(-1).body.roles),['TV zaslon','arhiv-vloga']);
  assert.equal(hostList(kept.at(-1).body.roles).includes('TV'),false);

  vm.runInContext('admEditUser("worker@example.invalid")',sandbox);
  assert.equal(elements.roleTvZaslon.checked,false);
  assert.equal(elements.roleEmployee.checked,true);
  await elements.admUserForm.listeners.submit[0]({preventDefault(){}});
  const dropped=sandbox.__calls.filter(call=>call.method==='PATCH').at(-1);
  assert.deepEqual(hostList(dropped.body.roles),['zaposlen']);
  assert.equal(hostList(dropped.body.roles).includes('TV'),false);
});

function hostList(value){return Array.from(value,item=>String(item));}

function createNode(tag){
  const classes=[];
  const node={
    tag,children:[],attrs:{},style:{},value:'',type:'',checked:false,disabled:false,hidden:false,readOnly:false,listeners:{},_text:'',
    setAttribute(name,value){this.attrs[name]=String(value);},
    appendChild(child){this.children.push(child);return child;},
    append(...children){children.forEach(child=>this.appendChild(child));},
    replaceChildren(...children){this.children.length=0;this._text='';children.forEach(child=>this.appendChild(child));},
    addEventListener(type,fn){(this.listeners[type]||=[]).push(fn);},
    focus(){},showModal(){this.open=true;},close(){this.open=false;}
  };
  node.classList={
    add(...names){for(const name of names)if(name&&!classes.includes(name))classes.push(name);},
    remove(...names){for(let i=classes.length-1;i>=0;i-=1)if(names.includes(classes[i]))classes.splice(i,1);},
    toggle(name,force){const has=classes.includes(name);const on=force===undefined?!has:!!force;if(on)this.add(name);else this.remove(name);return on;},
    contains(name){return classes.includes(name);}
  };
  Object.defineProperty(node,'className',{get(){return classes.join(' ');},set(value){classes.splice(0,classes.length,...String(value||'').split(/\s+/).filter(Boolean));}});
  Object.defineProperty(node,'textContent',{get(){return node._text;},set(value){node._text=String(value??'');node.children.length=0;}});
  return node;
}
function boot(){
  const elements={};
  const document={getElementById(id){return elements[id]||(elements[id]=createNode(id));},createElement(tag){return createNode(tag);},addEventListener(){}};
  const sandbox={document,console,alert(){},confirm(){return false;},localStorage:{getItem(){return null;}},__calls:[],__users:{},__projects:[]};
  sandbox.__fetch=async(url,options={})=>{
    const call={url,method:options.method||'GET',body:options.body};
    sandbox.__calls.push(call);
    if(url==='/users')return sandbox.__users;
    if(url==='/projects')return sandbox.__projects;
    return {};
  };
  sandbox.loadAdminTeams=async()=>{};
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/manager-admin.js'),sandbox);
  vm.runInContext('fetchJSON=async(url,options)=>globalThis.__fetch(url,options||{});',sandbox);
  return {sandbox,elements};
}

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}

test('finance 2FA reset, user management and TV routes keep the server access matrix',async t=>{
  const server=read('server/server.js');
  assert.match(server,/function finance2faRequired\(req,res,next\)/);
  assert.match(server,/app\.post\('\/users\/:email\/finance-2fa\/reset',authRequired,requireRole\(\['Owner','CEO'\]\),\(req,res,next\)=>FINANCE_REQUIRE_2FA\?finance2faRequired\(req,res,next\):next\(\)/);
  assert.match(server,/const TV_ROUTES=new Set\(\['GET \/auth\/session','POST \/auth\/logout','GET \/tv\/access','GET \/tv\/todos','GET \/workplan\/month','GET \/projects','GET \/users','GET \/teams'\]\)/);
  assert.equal((server.match(/error:'TV_READ_ONLY'/g)||[]).length>=2,true);
  assert.match(server,/app\.post\("\/users", authRequired, requireRole\(\["Owner", "CEO"\]\)/);
  assert.match(server,/app\.patch\("\/users\/:email", authRequired, requireRole\(\["Owner", "CEO"\]\)/);
  assert.match(server,/app\.delete\("\/users\/:email", authRequired, requireRole\(\["Owner", "CEO"\]\)/);

  const root=fs.mkdtempSync(path.join(__dirname,'mgr-02-')),secret='synthetic-mgr-02-secret-1234567890',port=await freePort();
  const email=key=>key+'@example.invalid';
  const users={
    owner:{name:'Owner',roles:['Owner'],finance2fa:{secret:'synthetic-owner-2fa',enabled:true}},
    ceo:{name:'Ceo',roles:['CEO'],finance2fa:{secret:'synthetic-ceo-2fa',enabled:true}},
    vodja:{name:'Vodja',roles:['vodja']},
    zaposlen:{name:'Zaposlen',roles:['zaposlen']},
    student:{name:'Student',roles:['študent']},
    racunovodja:{name:'Racun',roles:['racunovodja'],finance2fa:{secret:'synthetic-accountant-2fa',enabled:true}},
    tv:{name:'Zaslon',roles:['TV zaslon']},
    'reset-owner':{name:'Reset Owner',roles:['racunovodja'],finance2fa:{secret:'synthetic-reset-owner',enabled:true},finance2faResetRequestedAt:1},
    'reset-ceo':{name:'Reset Ceo',roles:['finance'],finance2fa:{secret:'synthetic-reset-ceo',enabled:true}},
    spare:{name:'Spare',roles:['zaposlen']}
  };
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify(Object.fromEntries(Object.entries(users).map(([key,user])=>[email(key),user]))));
  fs.writeFileSync(path.join(root,'projects.json'),'[]');
  fs.writeFileSync(path.join(root,'teams.json'),'[]');
  fs.writeFileSync(path.join(root,'jobs.json'),'[]');
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'true',HT_SANDBOX:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+' '+errors));});});
  function accessToken(who){return jwt.sign({sub:email(who),scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});}
  function financeToken(who){return jwt.sign({sub:email(who),scope:'finance',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});}
  async function request(who,url,method='GET',body,financeWho){
    const headers={Authorization:'Bearer '+accessToken(who),'Content-Type':'application/json'};
    if(financeWho)headers['X-Finance-Token']=financeToken(financeWho);
    const res=await fetch('http://127.0.0.1:'+port+url,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    const text=await res.text();
    let data=null;if(text){try{data=JSON.parse(text);}catch{data=text;}}
    return {status:res.status,data,text};
  }
  function stored(){return JSON.parse(fs.readFileSync(path.join(root,'users.json'),'utf8'));}
  const resetOwner='/users/'+encodeURIComponent(email('reset-owner'))+'/finance-2fa/reset';
  const resetCeo='/users/'+encodeURIComponent(email('reset-ceo'))+'/finance-2fa/reset';
  const spareUrl='/users/'+encodeURIComponent(email('spare'));

  for(const [method,url] of [['GET','/auth/session'],['GET','/tv/access'],['GET','/tv/todos'],['GET','/workplan/month?start=2026-12-01'],['GET','/projects'],['GET','/users'],['GET','/teams']]){
    const result=await request('tv',url,method);
    assert.equal(result.status,200,method+' '+url+' '+result.text.slice(0,180));
  }
  assert.equal((await request('tv','/auth/session')).data.tvOnly,true);
  assert.equal(JSON.stringify((await request('tv','/users')).data).includes('synthetic-reset-owner'),false);
  for(const [method,url,body] of [['GET','/jobs'],['POST','/users',{email:'tv-made@example.invalid',name:'No'}],['GET','/journals/export'],['POST','/workplan/todos',{planId:'plan',projectId:'missing',text:'No'}]]){
    const result=await request('tv',url,method,body);
    assert.equal(result.status,403,method+' '+url);
    assert.deepEqual(result.data,{error:'TV_READ_ONLY'});
  }

  for(const role of ['vodja','zaposlen','student','racunovodja','tv']){
    const financeWho=role==='racunovodja'?role:undefined;
    const reset=await request(role,resetOwner,'POST',{},financeWho);
    assert.equal(reset.status,403,role+' reset '+reset.text.slice(0,180));
    if(role==='tv')assert.deepEqual(reset.data,{error:'TV_READ_ONLY'});
    else assert.equal(reset.data.error,'Ni dovoljenja');
    for(const [method,url,body] of [
      ['POST','/users',{email:role.replace(/[^a-z]/g,'')+'-new@example.invalid',name:'No'}],
      ['PATCH',spareUrl,{name:'Spare',roles:['CEO']}],
      ['DELETE',spareUrl]
    ]){
      const result=await request(role,url,method,body);
      assert.equal(result.status,403,role+' '+method+' '+url+' '+String(result.text).slice(0,180));
      if(role==='tv')assert.deepEqual(result.data,{error:'TV_READ_ONLY'});
      else assert.equal(result.data.error,'Ni dovoljenja');
    }
    const put=await request(role,spareUrl+'/roles','PUT',{roles:['CEO']});
    if(role==='tv'){
      assert.equal(put.status,403,role+' PUT '+put.text.slice(0,180));
      assert.deepEqual(put.data,{error:'TV_READ_ONLY'});
    }else{
      assert.equal(put.status,404,role+' PUT /users/:email/roles is not a role writer; PATCH /users/:email is');
    }
  }
  assert.deepEqual(stored()[email('spare')].roles,['zaposlen']);
  assert.equal(stored()[email('reset-owner')].finance2fa.secret,'synthetic-reset-owner');

  for(const role of ['owner','ceo']){
    const denied=await request(role,resetOwner,'POST',{});
    assert.equal(denied.status,401,role+' without verified 2FA '+denied.text.slice(0,180));
    assert.match(String(denied.text),/2FA/);
  }
  const foreign=await request('ceo',resetCeo,'POST',{},'owner');
  assert.equal(foreign.status,401);
  assert.equal(stored()[email('reset-owner')].finance2fa.secret,'synthetic-reset-owner');
  assert.equal(stored()[email('reset-ceo')].finance2fa.secret,'synthetic-reset-ceo');

  const ownerReset=await request('owner',resetOwner,'POST',{},'owner');
  assert.equal(ownerReset.status,200,JSON.stringify(ownerReset.data));
  assert.deepEqual(ownerReset.data,{ok:true});
  assert.equal(stored()[email('reset-owner')].finance2fa,undefined);
  assert.equal(stored()[email('reset-owner')].finance2faResetRequestedAt,undefined);
  assert.equal(stored()[email('reset-owner')].authVersion,1);
  const ceoReset=await request('ceo',resetCeo,'POST',{},'ceo');
  assert.equal(ceoReset.status,200,JSON.stringify(ceoReset.data));
  assert.equal(stored()[email('reset-ceo')].finance2fa,undefined);

  const listed=await request('owner','/users');
  assert.equal(listed.status,200);
  assert.deepEqual(listed.data[email('spare')].roles,['zaposlen']);
  const createdEmail='managed@example.invalid';
  const created=await request('ceo','/users','POST',{email:createdEmail,name:'Managed'});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const roles=await request('ceo','/users/'+encodeURIComponent(createdEmail),'PATCH',{name:'Managed',roles:['zaposlen']});
  assert.equal(roles.status,200,JSON.stringify(roles.data));
  assert.deepEqual(roles.data.roles,['zaposlen']);
  const removed=await request('owner','/users/'+encodeURIComponent(createdEmail),'DELETE');
  assert.equal(removed.status,204,String(removed.text));
  assert.equal(stored()[createdEmail],undefined);
  const ownerCreate=await request('owner','/users','POST',{email:'owner-made@example.invalid',name:'Owner Made'});
  assert.equal(ownerCreate.status,201,JSON.stringify(ownerCreate.data));
});
