// PostgreSQL is authoritative in postgres mode; disk is a compatibility mirror.
// One writer holds PostgreSQL advisory lock 725005001. All writes in an HTTP request commit together.
// Render starts the new instance before SIGTERM reaches the old one. The new instance waits and
// takes the lock only from an idle housetech-v5-writer session. A ready instance never steals it back.
const fs=require('fs'),path=require('path'),{AsyncLocalStorage}=require('async_hooks');
const companyScope=require('./legal/company');
const original=require('./import-original');
const context=new AsyncLocalStorage();
let client,ClientCtor,root,failed=null,startup=new Map(),ready=false,dead=false,opening=null,inSession=false,superseded=false;
const LOCK_KEY=725005001,WRITER_APP_NAME='housetech-v5-writer';
const LOCK_SQL='SELECT pg_try_advisory_lock('+LOCK_KEY+') AS locked';
const HOLDER_SQL=`SELECT a.pid, a.state, a.application_name
FROM pg_locks l
JOIN pg_stat_activity a ON a.pid = l.pid
WHERE l.locktype = 'advisory' AND l.objid = $1 AND l.granted = true
AND a.datname = current_database() AND a.pid <> pg_backend_pid()
AND a.application_name = $2`;
let lockWaitMs=30000,takeoverDelayMs=2000,pollMs=500,startupTakeover=false;
const DRAIN_MS=10000;
const active=()=>process.env.DATA_BACKEND==='postgres';
const relative=file=>path.relative(root,path.resolve(file)).replace(/\\/g,'/');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function isConnectionError(e){
 const code=String(e&&e.code||'');
 const msg=String(e&&e.message||'');
 return ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','57P01','57P02','57P03','08000','08003','08006','08001','53300'].includes(code)||/connection terminated|terminating connection|ECONNRESET|timeout|server closed the connection|Client has encountered a connection error|the database system is starting up|cannot connect|Connection ended/i.test(msg);
}
function singleWriterError(){
 const err=new Error('V5 PostgreSQL podpira en aktiven strežnik. Drug strežnik že zapisuje podatke.');
 err.singleWriter=true;
 return err;
}
function pickMs(option,fallback,envName){
 if(option!=null&&option!==''){
  const picked=Number(option);
  if(Number.isFinite(picked)&&picked>=0)return picked;
 }
 if(!envName)return fallback;
 return Number(process.env[envName])||fallback;
}
function idleWriterPid(row){
 if(!row||row.application_name!==WRITER_APP_NAME||row.state!=='idle')return null;
 const pid=typeof row.pid==='number'?row.pid:(typeof row.pid==='string'&&/^[1-9]\d*$/.test(row.pid)?Number(row.pid):NaN);
 return Number.isSafeInteger(pid)&&pid>0?pid:null;
}
function bindClient(created){
 created.on('error',e=>{console.error('Podatkovna baza je prekinila povezavo:',e&&e.message||e);if(client===created){dead=true;client=null;}});
}
async function discardClient(){
 const previous=client;client=null;dead=false;
 if(!previous)return;
 try{if(previous.removeAllListeners)previous.removeAllListeners('error');await previous.end();}catch(e){}
}
async function takeoverIdleHolder(created){
 if(ready||!startupTakeover)return;
 let rows=[];
 try{
  const found=await created.query(HOLDER_SQL,[LOCK_KEY,WRITER_APP_NAME]);
  rows=found&&found.rows||[];
 }catch(e){
  if(isConnectionError(e))throw e;
  return;
 }
 const seen=new Set();
 for(const row of rows){
  const pid=idleWriterPid(row);
  if(pid==null||seen.has(pid))continue;
  seen.add(pid);
  await companyScope.checkDatabase(created,companyScope.current,false);
  await created.query('SELECT pg_terminate_backend($1)',[pid]);
 }
}
async function acquireLock(created,allowTakeover){
 const started=Date.now();
 for(;;){
  const lock=await created.query(LOCK_SQL);
  if(lock.rows[0]&&lock.rows[0].locked)return true;
  if(allowTakeover!==true)return false;
  const elapsed=Date.now()-started;
  if(elapsed>=lockWaitMs)return false;
  if(elapsed>=takeoverDelayMs)await takeoverIdleHolder(created);
  const remaining=lockWaitMs-(Date.now()-started);
  if(remaining<=0)return false;
  await sleep(Math.min(pollMs,remaining));
 }
}
async function openSession({allowTakeover=false}={}){
 await discardClient();
 const created=new ClientCtor({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:3000,application_name:WRITER_APP_NAME});
 bindClient(created);client=created;
 try{
  await created.connect();
 // A stale local marker must never enable sandbox access to another database.
 if(String(process.env.HT_SANDBOX).trim()==='true'){
  const marker=await created.query("SELECT payload FROM ht_records WHERE collection=$1 AND id='sandbox'",[require('./sandbox-guard.cjs').MARKER]);
  if(marker.rows[0]?.payload!==true)throw new Error('Manjka oznaka sandbox v bazi.');
 }

  const initial=!ready&&process.env.DATABASE_IMPORT_LOCAL==='true';
  if(!await acquireLock(created,allowTakeover===true)){
   if(ready)superseded=true;
   throw singleWriterError();
  }
  await companyScope.checkDatabase(created,companyScope.current,initial);
  dead=false;
 }catch(e){if(client===created){client=null;dead=true;}try{await created.end();}catch(_){}throw e;}
}
async function ensureSession(){
 if(superseded)throw singleWriterError();
 if(client&&!dead)return;
 if(!opening){
  const allowTakeover=!ready&&startupTakeover;
  opening=openSession({allowTakeover}).finally(()=>{opening=null;});
 }
 await opening;
}
async function withSession(fn){
 if(inSession)return fn();
 let wait=500,last;
 for(let attempt=1;attempt<=4;attempt++){
  try{await ensureSession();inSession=true;try{return await fn();}finally{inSession=false;}}
  catch(e){
   last=e;inSession=false;
   if(e&&e.singleWriter){if(ready){superseded=true;failed=failed||e;}throw e;}
   if(!isConnectionError(e)||attempt===4)throw e;
   console.error('Povezava z bazo se vzpostavlja, poskus',attempt+':',e.message);
   dead=true;await discardClient();await sleep(wait);wait=Math.min(wait*2,4000);
  }
 }
 throw last;
}
async function connect(dataRoot,options={}){
 root=path.resolve(dataRoot);companyScope.checkDirectory(root);if(!active())return;
 const guard=require('./sandbox-guard.cjs');
 const sandbox=String(process.env.HT_SANDBOX).trim()==='true';
 if(sandbox)guard.assertInit(process.env);
 if(!process.env.DATABASE_URL)throw new Error('Za PostgreSQL manjka DATABASE_URL.');
 if(new URL(process.env.DATABASE_URL).hostname.includes('-pooler'))throw new Error('Za izključni zapis V5 uporabi neposredni Neon naslov brez -pooler.');
 ClientCtor=options.Client||require('pg').Client;
 lockWaitMs=pickMs(options.lockWaitMs,30000,'V5_LOCK_WAIT_MS');
 takeoverDelayMs=pickMs(options.takeoverDelayMs,2000,'V5_LOCK_TAKEOVER_DELAY_MS');
 pollMs=pickMs(options.pollMs,500);
 startupTakeover=options.allowTakeover!==false;
 superseded=false;
 await withSession(async()=>{
 await client.query(`CREATE TABLE IF NOT EXISTS ht_collections(name text PRIMARY KEY, shape text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS ht_records(collection text REFERENCES ht_collections(name) ON DELETE CASCADE, id text NOT NULL, ordinal integer NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(collection,id));
 CREATE INDEX IF NOT EXISTS ht_records_project ON ht_records((payload->>'projectId'));
 CREATE INDEX IF NOT EXISTS ht_records_email ON ht_records((payload->>'email'));`);
 // Clear any incomplete write in the compatibility mirror before hydrating the authoritative collections.
 require('./import-transaction').recover(root);
 const collections=(await client.query('SELECT name,shape FROM ht_collections')).rows;
 if(!collections.length){
  if(process.env.DATABASE_IMPORT_LOCAL!=='true')throw new Error('Baza je prazna. Za prvi preverjen uvoz nastavite DATABASE_IMPORT_LOCAL=true.');
  const files=[];function walk(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(['backups','uploads','logs'].includes(e.name))continue;const file=path.join(dir,e.name);if(e.isDirectory())walk(file);else if(e.name.endsWith('.json'))files.push(file);}}walk(root);
  const initial=new Map(files.map(file=>[relative(file),JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))]));await commit(initial);
 }else{
  const backup=path.join(root,'backups','before-postgres-'+Date.now());fs.mkdirSync(backup,{recursive:true});
  for(const c of collections){const target=path.resolve(root,c.name);if(!target.startsWith(root+path.sep)||!c.name.endsWith('.json'))throw new Error('Neveljavna pot podatkovne zbirke.');
   const rows=(await client.query('SELECT id,payload FROM ht_records WHERE collection=$1 ORDER BY ordinal',[c.name])).rows;
   const data=c.shape==='array'?rows.map(r=>r.payload):c.shape==='object'?Object.fromEntries(rows.map(r=>[r.id,r.payload])):rows[0]?.payload;
   if(original.restore(root,c.name,data))continue;
   if(fs.existsSync(target)){const b=path.join(backup,c.name);fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(target,b);}
   fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(data,null,2));
  }
 }
 });
}
async function commit(batch){
 if(!batch||!batch.size)return;
 await withSession(async()=>{
 if(!client){const err=new Error('Connection terminated unexpectedly');err.code='ECONNRESET';throw err;}
 await client.query('BEGIN');try{for(const [name,entry]of batch){
  const data=entry instanceof original.Pending?entry.payload():entry;
  const shape=Array.isArray(data)?'array':data&&typeof data==='object'?'object':'scalar';
  const rows=shape==='array'?data.map((v,i)=>[String(v?.id??i),v]):shape==='object'?Object.entries(data):[['value',data]];
  if(new Set(rows.map(r=>r[0])).size!==rows.length)throw new Error('Podvojeni ID-ji v '+name);
  await client.query('INSERT INTO ht_collections(name,shape) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET shape=$2,updated_at=now()',[name,shape]);
  await client.query('DELETE FROM ht_records WHERE collection=$1',[name]);
  if(rows.length)await client.query("INSERT INTO ht_records(collection,id,ordinal,payload) SELECT $1, value->>'id', (value->>'ordinal')::integer, value->'payload' FROM jsonb_array_elements($2::jsonb) AS value",[name,JSON.stringify(rows.map(([id,payload],ordinal)=>({id,payload,ordinal})))]);
 }await client.query('COMMIT');}catch(e){try{await client.query('ROLLBACK');}catch(_){}throw e;}
 });
}
function record(file,data){
 if(!active())return;const name=relative(file);if(name.startsWith('../')||path.isAbsolute(name))throw new Error('Zapis izven podatkovne mape.');
 const batch=context.getStore();if(batch)batch.set(name,JSON.parse(JSON.stringify(data)));else if(!ready)startup.set(name,JSON.parse(JSON.stringify(data)));else throw new Error('Zapis v bazo brez konteksta zahteve.');
}
function storeOriginal(file,hash){
 if(!active())return;
 const batch=context.getStore();
 if(!batch)throw Error('Manjka kontekst izvirnika.');
 const pending=new original.Pending(root,file,hash);
 batch.set(pending.name,pending);
}
function recordGroup(writes){
 if(!active())return;
 const batch=context.getStore();
 if(!batch)throw Error('Manjka kontekst zapisa uvoza.');
 const group=new Map();
 context.run(group,()=>{for(const [file,value] of writes)record(file,value);});
 for(const [name,value] of group)batch.set(name,value);
 return ()=>{for(const name of group.keys())batch.delete(name);};
}
async function finishStartup(){if(active()){if(!ClientCtor)throw new Error('Za PostgreSQL zaženi aplikacijo prek npm start / server/start.cjs.');await commit(startup);startup.clear();}ready=true;}
let chain=Promise.resolve();
function blocked(res,message){return res.status(503).json({error:message});}
function middleware(req,res,next){
 if(!active())return next();if(failed||superseded)return blocked(res,'Podatkovna baza ni pripravljena. Potrebna je ponovna povezava strežnika.');
 if(req.method==='POST'&&/^\/finance\/v5\/imports\/folders(?:\/[^/]+\/scan)?$/.test(req.path)){req.v5Detached=true;return next();}
 if(['/finance/v5/locations/search','/finance/v5/customers/lookup','/finance/v5/customers/register-status','/finance/v5/interpret','/finance/v5/journal-analysis','/finance/v5/documents/import','/finance/v5/meeting','/finance/v5/materials/review','/finance/v5/plan','/finance/v5/imports/analyze','/finance/v5/imports/customers','/finance/v5/imports/local','/finance/bank/import','/upload'].includes(req.path)){req.v5Detached=true;return next();}
 if(req.method==='POST'&&/^\/projects\/[^/]+\/files\/?$/.test(req.path)){req.v5Detached=true;return next();}
 if(['GET','HEAD'].includes(req.method)&&(req.path==='/'||/^\/(?:vendor|img|docflow|uploads)\//.test(req.path)||/^\/[^/]+\.(?:js|css|html|svg|ico)$/.test(req.path)))return next();
 // Serialize reads too: no request may observe a not-yet-committed in-memory mutation.
 const prior=chain;let release;chain=new Promise(resolve=>release=resolve);
 // A browser may cancel a request while it waits for an earlier request.
 // Keep its place in the chain, but do not enter a handler after its socket closed.
 let closedWhileWaiting=false;
 const markClosed=()=>{closedWhileWaiting=true;};
 res.once('close',markClosed);
 prior.then(()=>{
  res.removeListener('close',markClosed);
  if(closedWhileWaiting||res.destroyed||res.writableEnded||req.aborted){release();return;}
  if(failed||superseded){release();return blocked(res,'Zapis v bazo ni uspel. Potreben je ponovni zagon.');}
  const batch=new Map(),end=res.end.bind(res);let ending=false,released=false,aborted=false;
  const done=()=>{if(!released){released=true;release();}};
  res.once('close',()=>{if(ending)return;aborted=true;if(batch.size){failed=new Error('Prekinjena zahteva med spremembo podatkov; potreben je ponovni zagon.');console.error('Zapis v bazo je ustavljen:',failed.message);}done();});
  res.end=function(...args){if(ending)return res;ending=true;
   if(aborted){done();return res;}
   commit(batch).then(()=>{if(!res.destroyed)end(...args);done();}).catch(e=>{const dropped=isConnectionError(e);if(!dropped)failed=e;console.error('Zapis v bazo ni uspel:',e&&e.message||e);if(!res.destroyed){res.removeHeader('Content-Length');res.statusCode=503;res.setHeader('Content-Type','application/json');end(JSON.stringify({error:dropped?'Povezava z bazo se vzpostavlja, poskusi znova čez nekaj sekund.':'Podatki niso potrjeni v bazi. Ponovni zagon bo obnovil zadnje potrjeno stanje.'}));}done();});return res;};
  context.run(batch,next);
 });
}
async function exclusive(fn){
 if(!active())return fn();if(failed||superseded)throw new Error('Baza zahteva obnovitev povezave.');
 const prior=chain;let release;chain=new Promise(resolve=>release=resolve);await prior;
 const batch=new Map();let committing=false;
 try{if(failed||superseded)throw new Error('Baza zahteva obnovitev povezave.');const result=await context.run(batch,fn);committing=true;await commit(batch);return result;}
 catch(e){if((batch.size||committing)&&!isConnectionError(e))failed=e;throw e;}finally{release();}
}
async function backup(){if(!client)throw new Error('PostgreSQL ni nastavljen.');return {collections:(await client.query('SELECT * FROM ht_collections')).rows,records:(await client.query('SELECT * FROM ht_records ORDER BY collection,ordinal')).rows,at:new Date().toISOString()};}
async function drain(timeoutMs=DRAIN_MS){
 const pending=chain;let timer;
 try{await Promise.race([Promise.resolve(pending).then(()=>{},()=>{}),new Promise(resolve=>{timer=setTimeout(resolve,Math.max(0,Number(timeoutMs)||0));})]);}
 finally{clearTimeout(timer);}
}
async function close(){
 await drain();
 await discardClient();
 ready=false;failed=null;dead=false;superseded=false;startupTakeover=false;startup.clear();chain=Promise.resolve();opening=null;
}
const mutate=fn=>context.getStore()||!active()?fn():exclusive(fn);
module.exports={connect,record,recordGroup,storeOriginal,finishStartup,middleware,exclusive,mutate,backup,drain,close,status:()=>({backend:active()?'postgres':'local-json',connected:!!client&&!failed&&!superseded,ready,superseded,requiresSingleWriter:true})};
