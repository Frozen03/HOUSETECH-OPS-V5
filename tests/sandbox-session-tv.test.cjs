const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');

const SECRET='synthetic-sandbox-tv-secret-1234567890';
const TV='tv@example.invalid';
const SCREEN='screen@example.invalid';
const OWNER='owner@example.invalid';
const WORKER='worker@example.invalid';
const USERS={
  [TV]:{name:'TV',roles:['TV'],authVersion:0},
  [SCREEN]:{name:'Zaslon',roles:['TV zaslon'],authVersion:0},
  [OWNER]:{name:'Owner',roles:['Owner'],authVersion:0},
  [WORKER]:{name:'Zaposlen',roles:['zaposlen'],authVersion:0}
};

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function tokenFor(email){return jwt.sign({sub:email,scope:'access',ver:0},SECRET,{expiresIn:'5m',algorithm:'HS256'});}
function serverEnv(extra){
  const env={...process.env};
  for(const key of Object.keys(env)){
    if(['HT_SANDBOX','DATABASE_URL','DATABASE_IMPORT_LOCAL','RENDER_SERVICE_NAME','HT_PROD_DB_HOST','HT_PROD_GOOGLE_CLIENT_ID','HT_PROD_JWT_SHA256','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','RENDER_GIT_COMMIT','FINANCE_REQUIRE_2FA','JWT_SECRET','DATA_DIR','DATA_BACKEND','PORT','NODE_ENV','DEBUG','NODE_DEBUG'].includes(key)||key.startsWith('GROQ_')||key.startsWith('ONEDRIVE_')||key.startsWith('OPENAI_')) delete env[key];
  }
  return Object.assign(env,extra);
}
function writeData(root,sandbox){
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify(USERS));
  fs.writeFileSync(path.join(root,'projects.json'),'[]');
  fs.writeFileSync(path.join(root,'teams.json'),'[]');
  fs.writeFileSync(path.join(root,'jobs.json'),'[]');
  if(sandbox) fs.writeFileSync(path.join(root,'sandbox_meta.json'),JSON.stringify({sandbox:true,createdAt:'2026-11-25T12:00:00.000Z'}));
}
async function startServer(t,sandbox){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ht-sandbox-tv-')),port=await freePort();
  writeData(root,sandbox);
  const extra={PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:SECRET,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:sandbox?'true':'',DATABASE_URL:''};
  if(sandbox){
    extra.HT_PROD_DB_HOST='prod-db.example.internal';
    extra.HT_PROD_GOOGLE_CLIENT_ID='prod-google-client.apps.googleusercontent.com';
    extra.HT_PROD_JWT_SHA256=crypto.createHash('sha256').update('production-jwt-secret-not-used-by-sandbox-tv').digest('hex');
  }
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:serverEnv(extra),stdio:['ignore','pipe','pipe']});
  let errors='';
  child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Startup timeout: '+errors)),20000);
    child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});
    child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+' '+errors));});
  });
  return 'http://127.0.0.1:'+port;
}
async function call(base,url,{method='GET',email,accept,body,json=false,form=false}={}){
  const headers={};
  if(email) headers.Authorization='Bearer '+tokenFor(email);
  if(accept) headers.Accept=accept;
  let payload;
  if(json){headers['Content-Type']='application/json';payload=JSON.stringify(body??{});}
  else if(form){headers['Content-Type']='application/x-www-form-urlencoded';payload=body;}
  else if(body!==undefined){headers['Content-Type']='application/json';payload=JSON.stringify(body);}
  const res=await fetch(base+url,{method,headers,body:payload,redirect:'manual'});
  const text=await res.text();
  let data=null;
  if(text){try{data=JSON.parse(text);}catch{data=text;}}
  return {status:res.status,data,text,cache:res.headers.get('cache-control'),location:res.headers.get('location')};
}
function assertFixedHome(location,base){
  assert.equal(typeof location,'string');
  assert.equal(String(location).includes('evil.example'),false,location);
  const resolved=new URL(location,base);
  assert.equal(resolved.pathname,'/');
  assert.equal(resolved.search,'');
  assert.equal(resolved.hostname,new URL(base).hostname);
}
function assertNoStore(cache,label){assert.match(String(cache||''),/(^|,\s*)no-store\b/i,label+' cache: '+cache);}

test('TV kiosk can open only its shell and HTML pages redirect home',async t=>{
  const base=await startServer(t,false);
  for(const email of [TV,SCREEN]){
    for(const [method,url] of [['GET','/'],['GET','/index.html'],['HEAD','/'],['GET','/day-theme.css'],['GET','/day-theme.js'],['HEAD','/day-theme.css'],['GET','/health'],['GET','/img/logo.png'],['GET','/vendor/jspdf.umd.min.js'],['GET','/control.js']]){
      const result=await call(base,url,{method,email,accept:'text/html'});
      assert.equal(result.status,200,email+' '+method+' '+url+' '+String(result.text).slice(0,180));
    }
    const session=await call(base,'/auth/session',{email});
    assert.equal(session.status,200);
    assert.equal(session.data.tvOnly,true);
    assert.equal(session.data.email,email);
    assertNoStore(session.cache,'/auth/session '+email);
    for(const page of ['/Finance.html','/Control.html']){
      const redirected=await call(base,page+'?next=https://evil.example&redirect=https://evil.example/phish',{email,accept:'text/html,application/xhtml+xml'});
      assert.equal(redirected.status,302,email+' '+page+' '+redirected.text.slice(0,180));
      assertFixedHome(redirected.location,base);
      assert.equal(String(redirected.text).includes('evil.example'),false);
    }
    const traversed=await call(base,'/vendor/../Finance.html?next=https://evil.example',{email,accept:'text/html'});
    assert.equal(traversed.status,302,traversed.text.slice(0,180));
    assertFixedHome(traversed.location,base);
    const bareHtml=await call(base,'/Finance.html',{email});
    assert.equal(bareHtml.status,403);
    assert.deepEqual(bareHtml.data,{error:'TV_READ_ONLY'});
    for(const [method,url,body] of [
      ['GET','/jobs'],
      ['GET','/finance/settings'],
      ['GET','/journal-alerts'],
      ['GET','/journals/export'],
      ['GET','/users/'+encodeURIComponent(WORKER)],
      ['GET','/projects/missing'],
      ['POST','/projects',{name:'Ne'}],
      ['POST','/workplan/todos',{text:'Ne'}],
      ['PUT','/users/'+encodeURIComponent(WORKER),{name:'Ne'}],
      ['PATCH','/users/'+encodeURIComponent(WORKER),{roles:['Owner']}],
      ['DELETE','/users/'+encodeURIComponent(WORKER)]
    ]){
      const denied=await call(base,url+'?next=https://evil.example',{method,email,accept:'text/html',body});
      assert.equal(denied.status,403,email+' '+method+' '+url+' '+String(denied.text).slice(0,180));
      assert.deepEqual(denied.data,{error:'TV_READ_ONLY'});
      assert.equal(denied.location,null);
    }
    const sandboxLogin=await call(base,'/sandbox/login',{email,accept:'text/html'});
    assert.notEqual(sandboxLogin.status,200);
    assert.ok(sandboxLogin.status===403||sandboxLogin.status===404,email+' sandbox login '+sandboxLogin.status);
    if(sandboxLogin.status===403) assert.deepEqual(sandboxLogin.data,{error:'TV_READ_ONLY'});
    const sandboxSwitch=await call(base,'/sandbox/switch',{method:'POST',email,accept:'application/json',json:true,body:{email}});
    assert.notEqual(sandboxSwitch.status,200);
    assert.ok(sandboxSwitch.status===403||sandboxSwitch.status===404);
  }
  for(const email of [OWNER,WORKER]){
    const session=await call(base,'/auth/session',{email});
    assert.equal(session.status,200,JSON.stringify(session.data));
    assert.equal(session.data.tvOnly,false);
    assert.equal(session.data.email,email);
    assertNoStore(session.cache,'/auth/session '+email);
    for(const page of ['/Finance.html','/Control.html']){
      const pageResult=await call(base,page,{email,accept:'text/html'});
      assert.equal(pageResult.status,200,email+' '+page+' '+String(pageResult.text).slice(0,120));
      assert.equal(pageResult.location,null);
      assertNoStore(pageResult.cache,page);
    }
  }
  for(const page of ['/','/index.html','/Finance.html','/Control.html']){
    const anonymous=await call(base,page,{accept:'text/html'});
    assert.equal(anonymous.status,200,page+' '+anonymous.status);
    assertNoStore(anonymous.cache,page);
  }
});

test('sandbox switch is a single tvOnly source and is closed outside sandbox',async t=>{
  const base=await startServer(t,true);
  for(const email of [TV,SCREEN]){
    const login=await call(base,'/sandbox/login',{email,accept:'text/html'});
    assert.equal(login.status,200,email+' login '+String(login.text).slice(0,180));
    assert.match(String(login.text),/Sandbox prijava/);
    const switched=await call(base,'/sandbox/switch',{method:'POST',email,accept:'application/json',json:true,body:{email}});
    assert.equal(switched.status,200,email+' switch '+String(switched.text).slice(0,180));
    assert.equal(switched.data.user.email,email);
    assert.equal(switched.data.user.tvOnly,true);
    assert.equal(typeof switched.data.access_token,'string');
    assertNoStore(switched.cache,'POST /sandbox/switch '+email);
    const home=await call(base,'/',{email,accept:'text/html'});
    assert.equal(home.status,200);
    assertNoStore(home.cache,'sandbox GET /');
  }
  for(const email of [OWNER,WORKER]){
    const session=await call(base,'/auth/session',{email});
    assert.equal(session.data.tvOnly,false);
    const switched=await call(base,'/sandbox/switch',{method:'POST',email,accept:'application/json',json:true,body:{email}});
    assert.equal(switched.status,200,email+' '+String(switched.text).slice(0,180));
    assert.equal(switched.data.user.tvOnly,false);
    assert.equal(switched.data.user.email,email);
    assertNoStore(switched.cache,'POST /sandbox/switch '+email);
  }
  const htmlSwitch=await call(base,'/sandbox/switch',{method:'POST',email:OWNER,accept:'text/html',form:true,body:'email='+encodeURIComponent(WORKER)});
  assert.equal(htmlSwitch.status,303,String(htmlSwitch.text).slice(0,180));
  assertFixedHome(htmlSwitch.location,base);
  assertNoStore(htmlSwitch.cache,'HTML /sandbox/switch');
  const finance=await call(base,'/Finance.html',{email:OWNER,accept:'text/html'});
  assert.equal(finance.status,200);
  assertNoStore(finance.cache,'sandbox Finance.html');
});
