const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const guard=require('../server/sandbox-guard.cjs');
const init=require('../scripts/sandbox-init.cjs');
const repo=path.resolve(__dirname,'..');
const SECRET='synthetic-sandbox-jwt-secret-32chars-min';
const PASSWORD='db-password-SHOULD-NOT-APPEAR';
const PROD_GOOGLE='prod-google-client-SHOULD-NOT-APPEAR.apps.googleusercontent.com';
const GROQ='groq-key-SHOULD-NOT-APPEAR';
const sha256=text=>crypto.createHash('sha256').update(text).digest('hex');
const OTHER_JWT_HASH=sha256('production-jwt-secret-not-used-by-sandbox');

function tempDir(){return fs.mkdtempSync(path.join(os.tmpdir(),'ht-sandbox-'));}
function baseEnv(extra={}){
  return Object.assign({HT_SANDBOX:'true',DATA_BACKEND:'local-json',HT_SANDBOX_OWNER_NAME:'Jon',JWT_SECRET:SECRET,HT_PROD_DB_HOST:'prod-db.example.internal',HT_PROD_GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_JWT_SHA256:OTHER_JWT_HASH},extra);
}
function writeMarker(dir,extra={}){fs.writeFileSync(path.join(dir,guard.MARKER),JSON.stringify({sandbox:true,createdAt:'2026-11-25T12:00:00.000Z',...extra}));}
function serverEnv(extra){
  const env={...process.env};
  for(const key of Object.keys(env)){
    if(['HT_SANDBOX','DATABASE_URL','DATABASE_IMPORT_LOCAL','RENDER_SERVICE_NAME','HT_PROD_DB_HOST','HT_PROD_GOOGLE_CLIENT_ID','HT_PROD_JWT_SHA256','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','RENDER_GIT_COMMIT','FINANCE_REQUIRE_2FA','JWT_SECRET','DATA_DIR','DATA_BACKEND','PORT','NODE_ENV','DEBUG','NODE_DEBUG'].includes(key)||key.startsWith('GROQ_')||key.startsWith('ONEDRIVE_')||key.startsWith('OPENAI_'))delete env[key];
  }
  return Object.assign(env,extra);
}
function assertClean(text,secrets){for(const secret of secrets)assert.equal(String(text).includes(secret),false,secret);}
function startServer(t,env){
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  let stdout='',stderr='';
  child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));});
  return {child,logs:()=>({stdout,stderr,all:stdout+'\n'+stderr})};
}
async function waitReady(child,logs){
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Startup timeout\n'+logs().all)),45000);
    const check=()=>{if(logs().stdout.includes('Server running')){clearTimeout(timer);resolve();}};
    child.stdout.on('data',check);child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+'\n'+logs().all));});
  });
}
function sessionCookie(response){
  const raw=typeof response.headers.getSetCookie==='function'?response.headers.getSetCookie():[];
  const cookie=raw.find(item=>item.startsWith('housetech_session='));
  assert.ok(cookie,'missing session cookie');
  return cookie.split(';')[0];
}
function cspAllowsSandboxLoginScript(policy){
  const parts=String(policy||'').split(';').map(part=>part.trim()).filter(Boolean);
  const named=prefix=>parts.find(part=>part===prefix||part.startsWith(prefix+' '));
  const directive=named('script-src')||named('default-src');
  if(!directive) return true;
  const sources=directive.split(/\s+/).slice(1);
  return sources.includes("'self'")||sources.includes('/sandbox/login.js')||sources.includes('*');
}

test('sandbox stays off without the env flag and a request cannot turn it on',()=>{
  const dir=tempDir();writeMarker(dir);
  const decision=guard.decide({HT_SANDBOX:'false',RENDER_SERVICE_NAME:'housetech-ops'},dir);
  assert.equal(decision.on,false);assert.equal(decision.refuse,false);
  assert.equal(guard.decide({HT_SANDBOX:'1'},dir).on,false);
});

test('flag without a readable marker keeps sandbox off',()=>{
  const dir=tempDir();
  const missing=guard.decide(baseEnv(),dir);
  assert.equal(missing.on,false);assert.equal(missing.refuse,false);assert.match(missing.reasons.join(' '),/oznaka sandbox manjka/);
  fs.writeFileSync(path.join(dir,guard.MARKER),'{"sandbox":true,"leak":"'+GROQ);
  const broken=guard.decide(baseEnv(),dir);
  assert.equal(broken.on,false);assert.match(broken.reasons.join(' '),/ni berljiva/);
  assertClean(JSON.stringify(broken),[GROQ]);
});

test('hard production indicators refuse startup and soft risks only keep sandbox off',()=>{
  const dir=tempDir();writeMarker(dir);
  const url='postgresql://user:'+PASSWORD+'@prod-db.example.internal/app?sslmode=require';
  for(const env of [
    baseEnv({RENDER_SERVICE_NAME:'housetech-ops',DATABASE_URL:url}),
    baseEnv({DATABASE_URL:url}),
    baseEnv({GOOGLE_CLIENT_ID:PROD_GOOGLE})
  ]){
    const decision=guard.decide(env,dir);
    assert.equal(decision.refuse,true);assert.equal(decision.on,false);assert.match(decision.message,/Sandbox zavrnjen/);
    assertClean(decision.message,[PASSWORD,PROD_GOOGLE,url,'prod-db.example.internal']);
  }
  const groq=guard.decide(baseEnv({GROQ_API_KEY:GROQ}),dir);
  assert.equal(groq.on,false);assert.equal(groq.refuse,false);assertClean(JSON.stringify(groq),[GROQ]);
  assert.equal(guard.decide(baseEnv({ONEDRIVE_CLIENT_SECRET:'onedrive-secret-value'}),dir).on,false);
  assert.equal(guard.decide(baseEnv({DATABASE_IMPORT_LOCAL:'true'}),dir).on,false);
  assert.equal(guard.decide(baseEnv({DATA_BACKEND:'postgres',DATABASE_URL:'postgresql://user:'+PASSWORD+'@127.0.0.1/sandbox'}),dir).on,false);
  assert.equal(guard.decide(baseEnv({DATA_BACKEND:'postgres',DATABASE_URL:'postgresql://user:'+PASSWORD+'@ep-example-pooler.eu-central-1.aws.neon.tech/sandbox?sslmode=require'}),dir).on,false);
  const ready=guard.decide(baseEnv({DATA_BACKEND:'postgres',DATABASE_URL:'postgresql://user:'+PASSWORD+'@127.0.0.1/sandbox?sslmode=require'}),dir);
  assert.equal(ready.on,true);assert.equal(ready.marker.sandbox,true);
  const digest=sha256(SECRET);
  const matched=guard.decide(baseEnv({HT_PROD_JWT_SHA256:digest.toUpperCase()}),dir);
  assert.equal(matched.refuse,true);assert.equal(matched.on,false);assert.match(matched.message,/Sandbox zavrnjen/);
  assertClean(JSON.stringify(matched),[SECRET,digest,digest.toUpperCase()]);
  assert.equal(guard.commitSha({RENDER_GIT_COMMIT:'deadbeefcafebabe'}),'deadbeefcafebabe');
  const ignored=guard.commitSha({RENDER_GIT_COMMIT:GROQ});
  assert.notEqual(ignored,GROQ);
  assert.ok(ignored===null||/^[0-9a-f]{7,64}$/i.test(ignored));
});

test('missing production fingerprints keep sandbox off and a matching JWT hash refuses startup',async t=>{
  const dir=tempDir();writeMarker(dir);
  for(const key of ['HT_PROD_DB_HOST','HT_PROD_GOOGLE_CLIENT_ID','HT_PROD_JWT_SHA256']){
    const env=baseEnv();delete env[key];
    const decision=guard.decide(env,dir);
    assert.equal(decision.on,false);assert.equal(decision.refuse,false);
    assert.match(decision.reasons.join(' '),new RegExp(key+' manjka'));
    assertClean(JSON.stringify(decision),[SECRET,PROD_GOOGLE,OTHER_JWT_HASH,sha256(SECRET)]);
    assert.equal(guard.decide(baseEnv({[key]:'   '}),dir).on,false);
  }
  const bogus='not-a-hash-SHOULD-NOT-APPEAR';
  const invalid=guard.decide(baseEnv({HT_PROD_JWT_SHA256:bogus}),dir);
  assert.equal(invalid.on,false);assert.equal(invalid.refuse,false);assert.match(invalid.reasons.join(' '),/HT_PROD_JWT_SHA256 ni veljaven/);
  assertClean(JSON.stringify(invalid),[bogus,SECRET]);
  const open=guard.decide(baseEnv(),dir);
  assert.equal(open.on,true);assert.equal(open.marker.sandbox,true);
  const port=18825,digest=sha256(SECRET);
  const env=serverEnv({PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'production',JWT_SECRET:SECRET,HT_SANDBOX:'true',HT_PROD_DB_HOST:'prod-db.example.internal',HT_PROD_GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_JWT_SHA256:digest.toUpperCase(),GOOGLE_CLIENT_ID:'sandbox-test-google-client.apps.googleusercontent.com'});
  const started=startServer(t,env);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const code=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{started.child.kill();reject(Error('did not exit\n'+started.logs().all));},20000);started.child.once('exit',value=>{clearTimeout(timer);resolve(value);});});
  assert.notEqual(code,0);
  assert.match(started.logs().all,/Sandbox zavrnjen/);
  assert.equal(started.logs().stdout.includes('Server running'),false);
  assertClean(started.logs().all,[SECRET,digest,digest.toUpperCase(),PROD_GOOGLE,OTHER_JWT_HASH]);
});

test('sandbox-init writes one owner into an empty store and refuses occupied stores',async()=>{
  const dir=tempDir();
  const result=await init.run({env:baseEnv({HT_SANDBOX_OWNER_NAME:'Žan Čeh'}),dataDir:dir});
  assert.equal(result.email,'zan-ceh@example.invalid');
  const users=JSON.parse(fs.readFileSync(path.join(dir,'users.json'),'utf8'));
  assert.deepEqual(Object.keys(users),['zan-ceh@example.invalid']);
  assert.deepEqual(users['zan-ceh@example.invalid'].roles,['Owner']);
  assert.equal(users['zan-ceh@example.invalid'].name,'Žan Čeh');
  const marker=JSON.parse(fs.readFileSync(path.join(dir,guard.MARKER),'utf8'));
  assert.equal(marker.sandbox,true);assert.match(marker.createdAt,/^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(fs.readdirSync(dir).filter(name=>name.endsWith('.json')).sort(),[guard.MARKER,'users.json']);
  await assert.rejects(()=>init.run({env:baseEnv(),dataDir:dir}),/shramba ni prazna/);
  for(const [file,data] of [['projects.json',[{id:'p'}]],['finance_docs.json',[{id:'d'}]]]){
    const fresh=tempDir();fs.writeFileSync(path.join(fresh,file),JSON.stringify(data));
    await assert.rejects(()=>init.run({env:baseEnv(),dataDir:fresh}),/shramba ni prazna/);
    assert.equal(fs.existsSync(path.join(fresh,guard.MARKER)),false);
  }
  const blocked=tempDir();
  await assert.rejects(()=>init.run({env:baseEnv({HT_SANDBOX:'false'}),dataDir:blocked}),/HT_SANDBOX mora biti true/);
  await assert.rejects(()=>init.run({env:baseEnv({RENDER_SERVICE_NAME:'housetech-ops',DATABASE_URL:'postgresql://user:'+PASSWORD+'@prod-db.example.internal/app?sslmode=require'}),dataDir:blocked}),/Sandbox zavrnjen/);
  await assert.rejects(()=>init.run({env:baseEnv({GROQ_API_KEY:GROQ}),dataDir:blocked}),error=>{assertClean(error.message,[GROQ]);assert.match(error.message,/GROQ_API_KEY/);return true;});
  assert.equal(fs.existsSync(path.join(blocked,guard.MARKER)),false);
});

test('sandbox-init fills an empty PGlite store, mirrors the marker, and redacts secrets',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  class Client{async connect(){}on(){}async end(){}async query(sql,params){
    if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
    if(sql.includes('CREATE TABLE')||sql.includes('CREATE INDEX')){await db.exec(sql);return {rows:[]};}
    return db.query(sql,params);
  }}
  const dir=tempDir();
  const databaseUrl='postgresql://sandbox:'+PASSWORD+'@127.0.0.1/sandbox?sslmode=require';
  const env=baseEnv({DATA_BACKEND:'postgres',DATABASE_URL:databaseUrl,HT_SANDBOX_OWNER_NAME:'Jon Novak'});
  t.after(async()=>{await db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const result=await init.run({env,dataDir:dir,Client});
  assert.equal(result.email,'jon-novak@example.invalid');
  const markerRows=await db.query("SELECT id,payload FROM ht_records WHERE collection='sandbox_meta.json' ORDER BY ordinal");
  assert.equal(markerRows.rows.find(row=>row.id==='sandbox').payload,true);
  const userRows=await db.query("SELECT id,payload FROM ht_records WHERE collection='users.json'");
  assert.equal(userRows.rows.length,1);assert.equal(userRows.rows[0].id,'jon-novak@example.invalid');
  fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir);
  await assert.rejects(()=>init.run({env,dataDir:dir,Client}),/shramba ni prazna/);
  assert.equal(Number((await db.query("SELECT count(*)::int AS n FROM ht_records WHERE collection='users.json'")).rows[0].n),1);
  const storage=require('../server/v5-storage');
  const previous={DATA_BACKEND:process.env.DATA_BACKEND,DATABASE_URL:process.env.DATABASE_URL,DATABASE_IMPORT_LOCAL:process.env.DATABASE_IMPORT_LOCAL};
  process.env.DATA_BACKEND='postgres';process.env.DATABASE_URL=databaseUrl;delete process.env.DATABASE_IMPORT_LOCAL;
  t.after(async()=>{await storage.close();Object.assign(process.env,previous);if(previous.DATABASE_IMPORT_LOCAL===undefined)delete process.env.DATABASE_IMPORT_LOCAL;});
  await storage.connect(dir,{Client});
  const mirrored=JSON.parse(fs.readFileSync(path.join(dir,guard.MARKER),'utf8'));
  assert.equal(mirrored.sandbox,true);assert.match(mirrored.createdAt,/^\d{4}-\d{2}-\d{2}T/);
  class Boom{async connect(){throw new Error('connect failed '+databaseUrl);}async end(){}}
  await assert.rejects(()=>init.run({env,dataDir:tempDir(),Client:Boom}),error=>{assertClean(error.message,[PASSWORD,databaseUrl,'127.0.0.1']);assert.match(error.message,/\[redacted\]/);return true;});
});

test('production without the flag keeps sandbox routes hidden and finance 2FA required',async t=>{
  const dir=tempDir(),port=18821;
  fs.writeFileSync(path.join(dir,'users.json'),JSON.stringify({'owner@example.invalid':{name:'Owner',roles:['Owner'],authVersion:0}}));
  const env=serverEnv({PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'production',JWT_SECRET:SECRET,GOOGLE_CLIENT_ID:'sandbox-test-google-client.apps.googleusercontent.com'});
  const started=startServer(t,env);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  await waitReady(started.child,started.logs);
  const base='http://127.0.0.1:'+port;
  for(const url of ['/sandbox/login?HT_SANDBOX=true','/sandbox/switch','/sandbox/version','/sandbox/login.js']){
    const response=await fetch(base+url,{headers:{'x-ht-sandbox':'true',cookie:'HT_SANDBOX=true'}});
    assert.equal(response.status,404);
  }
  const posted=await fetch(base+'/sandbox/login',{method:'POST',headers:{'Content-Type':'application/json','x-ht-sandbox':'true'},body:JSON.stringify({email:'owner@example.invalid'})});
  assert.equal(posted.status,404);
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0,roles:['Owner']},SECRET,{algorithm:'HS256',expiresIn:'5m'});
  const finance=await fetch(base+'/finance/customers',{headers:{Authorization:'Bearer '+token}});
  assert.equal(finance.status,401);
  const status=await fetch(base+'/auth/2fa/status',{headers:{Authorization:'Bearer '+token}});
  assert.equal(status.status,200);assert.equal((await status.json()).enabled,true);
  const home=await fetch(base+'/');
  assert.equal(home.headers.get('x-robots-tag'),null);
  assert.equal(String(await home.text()).includes('SANDBOX – testni način'),false);
});

test('flag without a marker boots in normal mode',async t=>{
  const dir=tempDir(),port=18822;
  fs.writeFileSync(path.join(dir,'users.json'),JSON.stringify({'owner@example.invalid':{name:'Owner',roles:['Owner'],authVersion:0}}));
  const env=serverEnv({PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'production',JWT_SECRET:SECRET,GOOGLE_CLIENT_ID:'sandbox-test-google-client.apps.googleusercontent.com',HT_SANDBOX:'true',HT_PROD_DB_HOST:'prod-db.example.internal',HT_PROD_GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_JWT_SHA256:OTHER_JWT_HASH});
  const started=startServer(t,env);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  await waitReady(started.child,started.logs);
  assert.match(started.logs().stderr,/Sandbox ostane izklopljen/);
  assertClean(started.logs().all,[PROD_GOOGLE,SECRET]);
  const response=await fetch('http://127.0.0.1:'+port+'/sandbox/login');
  assert.equal(response.status,404);
  const hiddenScript=await fetch('http://127.0.0.1:'+port+'/sandbox/login.js');
  assert.equal(hiddenScript.status,404);
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},SECRET,{algorithm:'HS256',expiresIn:'5m'});
  const finance=await fetch('http://127.0.0.1:'+port+'/finance/customers',{headers:{Authorization:'Bearer '+token}});
  assert.equal(finance.status,401);
});

test('flag plus a production service name refuses to start',async t=>{
  const dir=tempDir(),port=18823;
  writeMarker(dir);
  const databaseUrl='postgresql://user:'+PASSWORD+'@127.0.0.1/sandbox?sslmode=require';
  const env=serverEnv({PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'production',JWT_SECRET:SECRET,HT_SANDBOX:'true',RENDER_SERVICE_NAME:'housetech-ops',DATABASE_URL:databaseUrl,GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_DB_HOST:'prod-db.example.internal',HT_PROD_JWT_SHA256:OTHER_JWT_HASH});
  const started=startServer(t,env);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const code=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{started.child.kill();reject(Error('did not exit\n'+started.logs().all));},20000);started.child.once('exit',value=>{clearTimeout(timer);resolve(value);});});
  assert.notEqual(code,0);
  assert.match(started.logs().all,/Sandbox zavrnjen/);
  assert.equal(started.logs().stdout.includes('Server running'),false);
  assertClean(started.logs().all,[PASSWORD,databaseUrl,PROD_GOOGLE,SECRET]);
});

test('activated sandbox logs in by name, skips 2FA, shows the banner, and creates no users',async t=>{
  const dir=tempDir(),port=18824;
  await init.run({env:baseEnv({HT_SANDBOX_OWNER_NAME:'Jon Novak'}),dataDir:dir});
  const marker=JSON.parse(fs.readFileSync(path.join(dir,guard.MARKER),'utf8'));
  marker.note='secret-marker-note-SHOULD-NOT-APPEAR';
  fs.writeFileSync(path.join(dir,guard.MARKER),JSON.stringify(marker));
  const users=JSON.parse(fs.readFileSync(path.join(dir,'users.json'),'utf8'));
  users['ana@example.invalid']={name:'Ana',roles:['zaposlen'],authVersion:0};
  users['ghost@example.invalid']={name:'Ghost',roles:['zaposlen'],disabled:true,authVersion:0};
  fs.writeFileSync(path.join(dir,'users.json'),JSON.stringify(users));
  const databaseUrl='postgresql://sandbox:'+PASSWORD+'@127.0.0.1/sandbox?sslmode=require';
  const env=serverEnv({PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'production',JWT_SECRET:SECRET,HT_SANDBOX:'true',HT_PROD_DB_HOST:'prod-db.example.internal',HT_PROD_GOOGLE_CLIENT_ID:PROD_GOOGLE,HT_PROD_JWT_SHA256:OTHER_JWT_HASH,DATABASE_URL:databaseUrl,RENDER_GIT_COMMIT:'abc1234deadbeef'});
  const started=startServer(t,env);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  await waitReady(started.child,started.logs);
  assertClean(started.logs().all,[PASSWORD,databaseUrl,PROD_GOOGLE,SECRET,OTHER_JWT_HASH,'secret-marker-note-SHOULD-NOT-APPEAR']);
  const base='http://127.0.0.1:'+port;
  const page=await fetch(base+'/sandbox/login');
  const html=await page.text();
  assert.equal(page.status,200);
  assert.match(html,/Jon Novak · Owner/);assert.match(html,/Ana · zaposlen/);
  assert.equal(html.includes('Ghost'),false);
  assert.match(html,/SANDBOX – testni način/);assert.match(html,/href="\/sandbox\/login"/);
  assert.match(html,/src="\/sandbox\/login\.js"/);
  const csp=page.headers.get('content-security-policy')||'';
  assert.equal(cspAllowsSandboxLoginScript(csp),true);
  assert.match(csp,/script-src[^;]*'self'/);
  assert.equal(page.headers.get('x-robots-tag'),'noindex');
  const loginJs=await fetch(base+'/sandbox/login.js');
  assert.equal(loginJs.status,200);
  assert.match(loginJs.headers.get('content-type')||'',/application\/javascript/i);
  assert.match(loginJs.headers.get('content-type')||'',/charset=utf-8/i);
  assert.equal(loginJs.headers.get('x-content-type-options'),'nosniff');
  const loginSource=await loginJs.text();
  assert.match(loginSource,/fetch\(['"]\/sandbox\/switch['"],\{method:'POST',credentials:'include',headers:\{'Content-Type':'application\/json','Accept':'application\/json'\},body:JSON\.stringify\(\{email:email\}\)\}/);
  assert.match(loginSource,/localStorage\.removeItem\(['"]finance_token['"]\)/);
  assert.match(loginSource,/localStorage\.setItem\(['"]jwt['"], data\.access_token\)/);
  assert.match(loginSource,/localStorage\.setItem\(['"]me['"], JSON\.stringify\(data\.user\)\)/);
  assert.match(loginSource,/window\.location\.assign\(['"]\/['"]\)/);
  assert.match(loginSource,/textContent/);
  assert.equal(loginSource.includes('innerHTML'),false);
  assert.equal(loginSource.includes('SANDBOX – testni način'),false);
  const login=await fetch(base+'/sandbox/login',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({email:'jon-novak@example.invalid'})});
  assert.equal(login.status,200);
  const body=await login.json();
  const payload=jwt.verify(body.access_token,SECRET,{algorithms:['HS256']});
  assert.equal(payload.sub,'jon-novak@example.invalid');assert.equal(payload.scope,'access');assert.deepEqual(payload.roles,['Owner']);
  const cookie=sessionCookie(login);
  assert.match(cookie,/housetech_session=/);
  const setCookie=login.headers.getSetCookie().find(item=>item.startsWith('housetech_session='));
  assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);assert.match(setCookie,/SameSite=Lax/);
  assert.equal(decodeURIComponent(cookie.split('=')[1]),body.access_token);
  const session=await fetch(base+'/auth/session',{headers:{cookie}});
  assert.equal(session.status,200);
  assert.equal((await session.json()).email,'jon-novak@example.invalid');
  const created=await fetch(base+'/users',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({email:'nova@example.invalid',name:'Nova'})});
  assert.equal(created.status,201);
  const missing=await fetch(base+'/sandbox/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'nobody@example.invalid',name:'Nobody'})});
  assert.equal(missing.status,404);
  const stored=JSON.parse(fs.readFileSync(path.join(dir,'users.json'),'utf8'));
  assert.equal(stored['nobody@example.invalid'],undefined);
  assert.ok(stored['nova@example.invalid']);
  const switched=await fetch(base+'/sandbox/switch',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'text/html'},body:'email='+encodeURIComponent('ana@example.invalid'),redirect:'manual'});
  assert.equal(switched.status,303);assert.equal(switched.headers.get('location'),'/');
  const jsonSwitch=await fetch(base+'/sandbox/switch',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({email:'ana@example.invalid'})});
  assert.equal(jsonSwitch.status,200);
  const jsonBody=await jsonSwitch.json();
  assert.equal(typeof jsonBody.access_token,'string');
  assert.equal(jsonBody.user.email,'ana@example.invalid');
  assert.equal(jsonBody.user.name,'Ana');
  const jsonCookie=sessionCookie(jsonSwitch);
  assert.match(jsonCookie,/housetech_session=/);
  assert.equal(decodeURIComponent(jsonCookie.split('=')[1]),jsonBody.access_token);
  const jsonSession=await fetch(base+'/auth/session',{headers:{cookie:jsonCookie}});
  assert.equal((await jsonSession.json()).email,'ana@example.invalid');
  const switchedCookie=sessionCookie(switched);
  const switchedSession=await fetch(base+'/auth/session',{headers:{cookie:switchedCookie}});
  assert.equal((await switchedSession.json()).email,'ana@example.invalid');
  const ownerAgain=await fetch(base+'/sandbox/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'jon-novak@example.invalid'})});
  const ownerCookie=sessionCookie(ownerAgain);
  const twofa=await fetch(base+'/auth/2fa/status',{headers:{cookie:ownerCookie}});
  assert.equal((await twofa.json()).enabled,false);
  const finance=await fetch(base+'/finance/customers',{headers:{cookie:ownerCookie}});
  assert.equal(finance.status,200);assert.deepEqual(await finance.json(),[]);
  const health=await fetch(base+'/health');
  assert.equal(health.status,200);assert.equal(health.headers.get('x-robots-tag'),'noindex');
  const home=await fetch(base+'/');
  const homeHtml=await home.text();
  assert.match(homeHtml,/SANDBOX – testni način/);assert.match(homeHtml,/href="\/sandbox\/login"/);
  assert.equal(home.headers.get('x-robots-tag'),'noindex');
  assert.match(homeHtml,/HOUSETECH Ops/);
  const script=await fetch(base+'/todo-policy.js');
  const source=await script.text();
  assert.equal(script.status,200);
  assert.equal(source.includes('SANDBOX – testni način'),false);
  assert.match(source,/todo|module|function|const/);
  const version=await fetch(base+'/sandbox/version');
  const described=await version.json();
  assert.deepEqual(Object.keys(described).sort(),['commit','markerCreatedAt','sandbox','storage']);
  assert.equal(described.commit,'abc1234deadbeef');assert.equal(described.sandbox,true);assert.equal(described.storage,'local-json');
  assert.equal(described.markerCreatedAt,marker.createdAt);
  assertClean(JSON.stringify(described),[PASSWORD,SECRET,PROD_GOOGLE,'secret-marker-note-SHOULD-NOT-APPEAR']);
  const config=await fetch(base+'/auth/config');
  assert.equal(config.headers.get('content-type').includes('application/json'),true);
  assert.equal(String(await config.text()).includes('SANDBOX – testni način'),false);
});
