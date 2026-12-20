const {describe,test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),{EventEmitter}=require('events');
const storage=require('../server/v5-storage');
const repo=path.resolve(__dirname,'..');
const ENV_KEYS=['DATA_BACKEND','DATABASE_URL','DATABASE_IMPORT_LOCAL','V5_LOCK_WAIT_MS','V5_LOCK_TAKEOVER_DELAY_MS'];

function restoreEnv(saved){
 for(const key of ENV_KEYS){
  if(saved[key]===undefined)delete process.env[key];
  else process.env[key]=saved[key];
 }
}
function usePostgres(extra={}){
 const saved={};
 for(const key of ENV_KEYS)saved[key]=process.env[key];
 process.env.DATA_BACKEND='postgres';
 process.env.DATABASE_URL='postgresql://synthetic-only';
 process.env.DATABASE_IMPORT_LOCAL='true';
 delete process.env.V5_LOCK_WAIT_MS;
 delete process.env.V5_LOCK_TAKEOVER_DELAY_MS;
 for(const [key,value] of Object.entries(extra)){
  if(value==null)delete process.env[key];
  else process.env[key]=String(value);
 }
 return saved;
}
function tempDir(){return fs.mkdtempSync(path.join(os.tmpdir(),'infra-lock1-'));}
async function seedJobs(db,hours){
 await db.exec(`CREATE TABLE IF NOT EXISTS ht_collections(name text PRIMARY KEY, shape text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ht_records(collection text REFERENCES ht_collections(name) ON DELETE CASCADE, id text NOT NULL, ordinal integer NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(collection,id));
INSERT INTO ht_collections(name,shape) VALUES('jobs.json','array');
INSERT INTO ht_records(collection,id,ordinal,payload) VALUES('jobs.json','j',0,'{"id":"j","hours":${Number(hours)}}'::jsonb);`);
}
async function hoursOf(db){
 const result=await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'");
 return result.rows[0]?result.rows[0].h:null;
}
function request(file,data){
 return new Promise(resolve=>{
  class Response extends EventEmitter{
   constructor(){super();this.statusCode=200;this.destroyed=false;}
   end(body){resolve({status:this.statusCode,body});}
   removeHeader(){}
   setHeader(){}
   status(code){this.statusCode=code;return this;}
   json(value){this.end(JSON.stringify(value));}
  }
  const res=new Response();
  storage.middleware({method:'POST',path:'/jobs'},res,()=>{storage.record(file,data);res.end('ok');});
 });
}
function pgClient({db,onQuery,clients,terminated}){
 return class Client{
  constructor(config){this.config=config;this.closed=false;this.onError=null;clients.push(this);}
  async connect(){}
  on(event,fn){if(event==='error')this.onError=fn;}
  removeAllListeners(){this.onError=null;}
  async end(){this.closed=true;}
  async query(sql,params){
   if(this.closed)throw new Error('query after lock release');
   const text=String(sql);
   if(onQuery){const custom=await onQuery(text,params,this);if(custom)return custom;}
   if(text.includes('pg_terminate_backend')){terminated.push(params&&params[0]);throw new Error('unexpected terminate');}
   if(text.includes('CREATE TABLE')||text.includes('CREATE INDEX')){await db.exec(text);return {rows:[]};}
   return db.query(text,params);
  }
 };
}

describe('INFRA-LOCK1 advisory lock handoff',{concurrency:1},()=>{
 test('new instance waits for a voluntary release, does not terminate, and loads the latest committed rows',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[],inspected=[];
  let tries=0;
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:1}]));
  await seedJobs(db,9);
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_locks')){inspected.push(text);return {rows:[]};}
   if(text.includes('pg_try_advisory_lock')){tries+=1;return {rows:[{locked:tries>=2}]};}
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:15000,takeoverDelayMs:10000,pollMs:20});
  assert.equal(clients[0].config.application_name,'housetech-v5-writer');
  assert.equal(clients[0].config.connectionTimeoutMillis,3000);
  assert.ok(tries>=2);
  assert.deepEqual(terminated,[]);
  assert.deepEqual(inspected,[]);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8'))[0].hours,9);
  assert.equal(await hoursOf(db),'9');
  assert.equal(storage.status().connected,true);
  assert.equal(storage.status().superseded,false);
  await storage.finishStartup();
  assert.equal(storage.status().ready,true);
 });

 test('rolling deploy terminates only an idle housetech-v5-writer and waits through active transactions',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[],seen=[];
  const states=['active','idle in transaction','idle'];
  let phase=0;
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:1}]));
  await seedJobs(db,4);
  const Client=pgClient({db,clients,terminated,onQuery(text,params){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:terminated.length>0}]};
   if(text.includes('pg_locks')){
    const state=states[Math.min(phase,states.length-1)];
    phase+=1;
    seen.push(state);
    assert.deepEqual(params,[725005001,'housetech-v5-writer']);
    assert.match(text,/l\.locktype = 'advisory'/);
    assert.match(text,/l\.objid = \$1/);
    assert.match(text,/l\.granted = true/);
    assert.match(text,/a\.pid <> pg_backend_pid\(\)/);
    assert.match(text,/a\.application_name = \$2/);
    return {rows:[
     {pid:4242,state,application_name:'housetech-v5-writer'},
     {pid:7777,state:'idle',application_name:'psql'}
    ]};
   }
   if(text.includes('pg_terminate_backend')){
    const current=states[Math.min(phase-1,states.length-1)];
    if(current!=='idle')throw new Error('terminated during '+current);
    if(params[0]!==4242)throw new Error('terminated unexpected pid '+params[0]);
    assert.equal(text,'SELECT pg_terminate_backend($1)');
    assert.equal(typeof params[0],'number');
    terminated.push(params[0]);
    return {rows:[{pg_terminate_backend:true}]};
   }
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:2000,takeoverDelayMs:40,pollMs:25});
  await storage.finishStartup();
  assert.deepEqual(seen,['active','idle in transaction','idle']);
  assert.deepEqual(terminated,[4242]);
  assert.equal(clients[0].config.application_name,'housetech-v5-writer');
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8'))[0].hours,4);
  assert.equal(storage.status().connected,true);
  assert.equal(storage.status().superseded,false);
 });

 test('a foreign lock holder is never terminated and startup fails closed after lockWaitMs',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir();
  const saved=usePostgres({V5_LOCK_WAIT_MS:'30000'});
  const clients=[],terminated=[],inspected=[];
  const Client=pgClient({db,clients,terminated,onQuery(text,params){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:false}]};
   if(text.includes('pg_locks')){
    inspected.push(params);
    return {rows:[{pid:55,state:'idle',application_name:'psql'}]};
   }
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  // Measure the lock timeout separately from WebAssembly startup.
  await db.waitReady;
  const started=Date.now();
  await assert.rejects(()=>storage.connect(dir,{Client,lockWaitMs:180,takeoverDelayMs:30,pollMs:20}),error=>{
   assert.equal(error.singleWriter,true);
   assert.match(error.message,/en aktiven strežnik/);
   return true;
  });
  const elapsed=Date.now()-started;
  assert.ok(elapsed>=150,'elapsed '+elapsed);
  assert.ok(elapsed<2000,'elapsed '+elapsed);
  assert.deepEqual(terminated,[]);
  assert.ok(inspected.length>0);
  assert.deepEqual(inspected[0],[725005001,'housetech-v5-writer']);
  assert.equal(storage.status().connected,false);
  assert.equal(storage.status().ready,false);
  assert.equal(storage.status().superseded,false);
  assert.equal(clients[0].config.application_name,'housetech-v5-writer');
 });

 test('unsupported or empty lock lookups do not terminate and still fail closed',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir();
  const saved=usePostgres({V5_LOCK_WAIT_MS:'160'});
  const terminated=[];
  let mode='unsupported';
  const clients=[];
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:false}]};
   if(text.includes('pg_locks')){
    if(mode==='unsupported')throw new Error('pg_locks is not available');
    return {rows:[]};
   }
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  const first=Date.now();
  await assert.rejects(()=>storage.connect(dir,{Client,takeoverDelayMs:20,pollMs:20}),error=>error.singleWriter===true);
  assert.ok(Date.now()-first>=130);
  assert.deepEqual(terminated,[]);
  await storage.close();
  mode='empty';
  const second=Date.now();
  await assert.rejects(()=>storage.connect(dir,{Client,takeoverDelayMs:20,pollMs:20}),error=>error.singleWriter===true);
  assert.ok(Date.now()-second>=130);
  assert.deepEqual(terminated,[]);
  assert.equal(storage.status().superseded,false);
 });

 test('allowTakeover false during connect does not terminate an idle writer',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir();
  const saved=usePostgres();
  const clients=[],terminated=[],inspected=[];
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:false}]};
   if(text.includes('pg_locks')){inspected.push(text);return {rows:[{pid:4242,state:'idle',application_name:'housetech-v5-writer'}]};}
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  // Measure the lock timeout separately from WebAssembly startup.
  await db.waitReady;
  const started=Date.now();
  await assert.rejects(()=>storage.connect(dir,{Client,allowTakeover:false,lockWaitMs:5000,takeoverDelayMs:0,pollMs:20}),error=>error.singleWriter===true);
  assert.ok(Date.now()-started<1000);
  assert.deepEqual(terminated,[]);
  assert.deepEqual(inspected,[]);
  assert.equal(storage.status().superseded,false);
 });

 test('a ready instance that loses the lock does not steal it back and refuses writes with 503',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[],inspected=[];
  let competing=false;
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:8}]));
  const Client=pgClient({db,clients,terminated,onQuery(text,params){
   if(text.includes('pg_terminate_backend')){terminated.push(params&&params[0]);throw new Error('ready instance terminated a writer');}
   if(text.includes('pg_locks')){inspected.push(text);throw new Error('ready instance inspected holders');}
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:!competing}]};
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:1000,takeoverDelayMs:0,pollMs:20});
  await storage.finishStartup();
  assert.equal(await hoursOf(db),'8');
  competing=true;
  clients.at(-1).onError(Object.assign(new Error('Connection terminated unexpectedly'),{code:'ECONNRESET'}));
  assert.equal(storage.status().connected,false);
  assert.equal(storage.status().superseded,false);
  const denied=await request(file,[{id:'j',hours:1}]);
  assert.equal(denied.status,503);
  assert.equal(storage.status().connected,false);
  assert.equal(storage.status().superseded,true);
  assert.equal(storage.status().ready,true);
  assert.equal(await hoursOf(db),'8');
  const again=await request(file,[{id:'j',hours:2}]);
  assert.equal(again.status,503);
  await assert.rejects(()=>storage.exclusive(()=>{storage.record(file,[{id:'j',hours:3}]);}),/obnovitev povezave|zapisovalnik|aktiven strežnik/);
  assert.equal(await hoursOf(db),'8');
  assert.deepEqual(terminated,[]);
  assert.deepEqual(inspected,[]);
  assert.equal(clients.length,2);
 });

 test('a transient ECONNRESET with no competing writer reconnects and commits',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[];
  let dropOnce=false;
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:8}]));
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
   if(dropOnce&&text.startsWith('INSERT INTO ht_records')){
    dropOnce=false;
    const error=new Error('Connection terminated unexpectedly');
    error.code='ECONNRESET';
    throw error;
   }
  }});
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:1000,takeoverDelayMs:0,pollMs:20});
  await storage.finishStartup();
  dropOnce=true;
  assert.equal((await request(file,[{id:'j',hours:5}])).status,200);
  assert.equal(await hoursOf(db),'5');
  assert.equal(storage.status().connected,true);
  assert.equal(storage.status().superseded,false);
  clients.at(-1).onError(Object.assign(new Error('Connection terminated unexpectedly'),{code:'ECONNRESET'}));
  assert.equal(storage.status().connected,false);
  assert.equal(storage.status().superseded,false);
  assert.equal((await request(file,[{id:'j',hours:3}])).status,200);
  assert.equal(await hoursOf(db),'3');
  assert.equal(storage.status().connected,true);
  assert.equal(storage.status().ready,true);
  assert.equal(storage.status().superseded,false);
  assert.deepEqual(terminated,[]);
 });

 test('close waits for an in-flight exclusive commit before releasing the lock',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[],order=[];
  let release=()=>{},released=false;
  const gate=new Promise(resolve=>{release=()=>{released=true;resolve();};});
  let entered=()=>{};
  const enteredGate=new Promise(resolve=>{entered=resolve;});
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:8}]));
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
   if(text.includes('COMMIT'))order.push('commit');
  }});
  const origEnd=Client.prototype.end;
  Client.prototype.end=async function(){order.push('end');return origEnd.call(this);};
  t.after(async()=>{if(!released)release();await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:1000,pollMs:20,takeoverDelayMs:1000});
  await storage.finishStartup();
  const running=storage.exclusive(async()=>{storage.record(file,[{id:'j',hours:4}]);entered();await gate;});
  await enteredGate;
  let closed=false;
  const closing=storage.close().then(()=>{closed=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,false);
  assert.equal(order.includes('end'),false);
  release();
  await running;
  await closing;
  assert.equal(closed,true);
  assert.ok(order.indexOf('commit')>=0&&order.indexOf('commit')<order.indexOf('end'));
  assert.equal(await hoursOf(db),'4');
  assert.equal(storage.status().connected,false);
 });

 test('close waits for an in-flight middleware commit before releasing the lock',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
  const dir=tempDir(),file=path.join(dir,'jobs.json');
  const saved=usePostgres();
  const clients=[],terminated=[],order=[];
  let entered=()=>{};
  const enteredGate=new Promise(resolve=>{entered=resolve;});
  fs.writeFileSync(file,JSON.stringify([{id:'j',hours:8}]));
  const Client=pgClient({db,clients,terminated,onQuery(text){
   if(text.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
   if(text.includes('COMMIT'))order.push('commit');
  }});
  const origEnd=Client.prototype.end;
  Client.prototype.end=async function(){order.push('end');return origEnd.call(this);};
  t.after(async()=>{await storage.close();await db.close();restoreEnv(saved);fs.rmSync(dir,{recursive:true,force:true});});
  await storage.connect(dir,{Client,lockWaitMs:1000,pollMs:20,takeoverDelayMs:1000});
  await storage.finishStartup();
  class Response extends EventEmitter{
   constructor(){super();this.statusCode=200;this.destroyed=false;}
   end(){this.ended=true;}
   removeHeader(){}
   setHeader(){}
   status(code){this.statusCode=code;return this;}
   json(){this.end();}
  }
  const res=new Response();
  storage.middleware({method:'POST',path:'/jobs'},res,()=>{storage.record(file,[{id:'j',hours:6}]);entered();});
  await enteredGate;
  let closed=false;
  const closing=storage.close().then(()=>{closed=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,false);
  assert.equal(order.includes('end'),false);
  res.end('ok');
  await closing;
  assert.equal(closed,true);
  assert.ok(order.indexOf('commit')>=0&&order.indexOf('commit')<order.indexOf('end'));
  assert.equal(await hoursOf(db),'6');
 });
});

function freePort(){
 return new Promise((resolve,reject)=>{
  const server=net.createServer();
  server.once('error',reject);
  server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});
 });
}
async function bootAndSignal(t,signal){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'infra-lock1-'+signal.toLowerCase()+'-'));
 const port=await freePort();
 const logs={out:'',err:''};
 const child=spawn(process.execPath,['server/start.cjs'],{
  cwd:repo,
  env:{...process.env,PORT:String(port),DATA_DIR:dir,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:'synthetic-infra-lock1-secret-1234567890',FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',DATABASE_URL:'',DATABASE_IMPORT_LOCAL:'',V5_LOCK_WAIT_MS:'',V5_LOCK_TAKEOVER_DELAY_MS:''},
  stdio:['ignore','pipe','pipe']
 });
 child.stdout.on('data',chunk=>{logs.out+=chunk;});
 child.stderr.on('data',chunk=>{logs.err+=chunk;});
 const exited=new Promise(resolve=>child.once('exit',(code,sig)=>resolve({code,sig})));
 t.after(async()=>{if(child.exitCode===null&&child.signalCode==null)child.kill('SIGKILL');await exited;fs.rmSync(dir,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('startup timeout\n'+logs.out+'\n'+logs.err)),20000);
  const onExit=code=>{clearTimeout(timer);reject(new Error('exited early '+code+'\n'+logs.out+'\n'+logs.err));};
  child.on('exit',onExit);
  const ready=()=>{if(!logs.out.includes('Server running'))return;clearTimeout(timer);child.off('exit',onExit);resolve();};
  child.stdout.on('data',ready);
  ready();
 });
 child.kill(signal);
 const result=await Promise.race([exited,new Promise((_,reject)=>setTimeout(()=>reject(new Error(signal+' hang\n'+logs.out+'\n'+logs.err)),8000))]);
 assert.equal(result.code,0,logs.err);
 assert.equal(result.sig,null);
}

test('SIGTERM closes the listener and exits 0',{timeout:30000},async t=>{await bootAndSignal(t,'SIGTERM');});
test('SIGINT closes the listener and exits 0',{timeout:30000},async t=>{await bootAndSignal(t,'SIGINT');});
