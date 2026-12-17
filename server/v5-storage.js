// PostgreSQL is authoritative in postgres mode; disk is a compatibility mirror.
// One writer holds a PostgreSQL advisory lock. All writes in an HTTP request commit together.
const fs=require('fs'),path=require('path'),{AsyncLocalStorage}=require('async_hooks');
const context=new AsyncLocalStorage();let client,ClientCtor,root,failed=null,startup=new Map(),ready=false,dead=false,opening=null,inSession=false;
const active=()=>process.env.DATA_BACKEND==='postgres';
const relative=file=>path.relative(root,path.resolve(file)).replace(/\\/g,'/');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function isConnectionError(e){
 const code=String(e&&e.code||'');
 const msg=String(e&&e.message||'');
 return ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','57P01','57P02','57P03','08000','08003','08006','08001','53300'].includes(code)||/connection terminated|terminating connection|ECONNRESET|timeout|server closed the connection|Client has encountered a connection error|the database system is starting up|cannot connect|Connection ended/i.test(msg);
}
function bindClient(created){
 created.on('error',e=>{console.error('Podatkovna baza je prekinila povezavo:',e&&e.message||e);if(client===created){dead=true;client=null;}});
}
async function discardClient(){
 const previous=client;client=null;dead=false;
 if(!previous)return;
 try{if(previous.removeAllListeners)previous.removeAllListeners('error');await previous.end();}catch(e){}
}
async function openSession(){
 await discardClient();
 const created=new ClientCtor({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:3000});
 bindClient(created);client=created;
 try{
  await created.connect();
  const lock=await created.query('SELECT pg_try_advisory_lock(725005001) AS locked');
  if(!lock.rows[0]||!lock.rows[0].locked){const err=new Error('V5 PostgreSQL podpira en aktiven strežnik. Drug strežnik že zapisuje podatke.');err.singleWriter=true;throw err;}
  dead=false;
 }catch(e){if(client===created){client=null;dead=true;}try{await created.end();}catch(_){}throw e;}
}
async function ensureSession(){
 if(client&&!dead)return;
 if(!opening)opening=openSession().finally(()=>{opening=null;});
 await opening;
}
async function withSession(fn){
 if(inSession)return fn();
 let wait=500,last;
 for(let attempt=1;attempt<=4;attempt++){
  try{await ensureSession();inSession=true;try{return await fn();}finally{inSession=false;}}
  catch(e){
   last=e;inSession=false;
   if((!e.singleWriter&&!isConnectionError(e))||attempt===4)throw e;
   console.error('Povezava z bazo se vzpostavlja, poskus',attempt+':',e.message);
   dead=true;await discardClient();await sleep(wait);wait=Math.min(wait*2,4000);
  }
 }
 throw last;
}
async function connect(dataRoot,{Client:InjectedClient}={}){
 root=path.resolve(dataRoot);if(!active())return;
 if(!process.env.DATABASE_URL)throw new Error('Za PostgreSQL manjka DATABASE_URL.');
 if(new URL(process.env.DATABASE_URL).hostname.includes('-pooler'))throw new Error('Za izključni zapis V5 uporabi neposredni Neon naslov brez -pooler.');
 ClientCtor=InjectedClient||require('pg').Client;
 await withSession(async()=>{
 await client.query(`CREATE TABLE IF NOT EXISTS ht_collections(name text PRIMARY KEY, shape text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS ht_records(collection text REFERENCES ht_collections(name) ON DELETE CASCADE, id text NOT NULL, ordinal integer NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(collection,id));
 CREATE INDEX IF NOT EXISTS ht_records_project ON ht_records((payload->>'projectId'));
 CREATE INDEX IF NOT EXISTS ht_records_email ON ht_records((payload->>'email'));`);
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
 await client.query('BEGIN');try{for(const [name,data]of batch){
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
async function finishStartup(){if(active()){if(!ClientCtor)throw new Error('Za PostgreSQL zaženi aplikacijo prek npm start / server/start.cjs.');await commit(startup);startup.clear();}ready=true;}
let chain=Promise.resolve();
function middleware(req,res,next){
 if(!active())return next();if(failed)return res.status(503).json({error:'Podatkovna baza ni pripravljena. Potrebna je ponovna povezava strežnika.'});
 if(req.method==='POST'&&/^\/finance\/v5\/imports\/folders(?:\/[^/]+\/scan)?$/.test(req.path)){req.v5Detached=true;return next();}
 if(['/finance/v5/locations/search','/finance/v5/customers/lookup','/finance/v5/customers/register-status','/finance/v5/interpret','/finance/v5/journal-analysis','/finance/v5/documents/import','/finance/v5/meeting','/finance/v5/materials/review','/finance/v5/plan','/finance/v5/imports/analyze','/finance/v5/imports/customers','/upload'].includes(req.path)){req.v5Detached=true;return next();}
 if(req.method==='POST'&&/^\/projects\/[^/]+\/files\/?$/.test(req.path)){req.v5Detached=true;return next();}
 if(['GET','HEAD'].includes(req.method)&&(req.path==='/'||/^\/(?:vendor|img|docflow|uploads)\//.test(req.path)||/^\/[^/]+\.(?:js|css|html|svg|ico)$/.test(req.path)))return next();
 // Serialize reads too: no request may observe a not-yet-committed in-memory mutation.
 const prior=chain;let release;chain=new Promise(resolve=>release=resolve);
 prior.then(()=>{
  if(failed){release();return res.status(503).json({error:'Zapis v bazo ni uspel. Potreben je ponovni zagon.'});}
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
 if(!active())return fn();if(failed)throw new Error('Baza zahteva obnovitev povezave.');
 const prior=chain;let release;chain=new Promise(resolve=>release=resolve);await prior;
 const batch=new Map();let committing=false;
 try{if(failed)throw new Error('Baza zahteva obnovitev povezave.');const result=await context.run(batch,fn);committing=true;await commit(batch);return result;}
 catch(e){if((batch.size||committing)&&!isConnectionError(e))failed=e;throw e;}finally{release();}
}
async function backup(){if(!client)throw new Error('PostgreSQL ni nastavljen.');return {collections:(await client.query('SELECT * FROM ht_collections')).rows,records:(await client.query('SELECT * FROM ht_records ORDER BY collection,ordinal')).rows,at:new Date().toISOString()};}
async function close(){await discardClient();ready=false;failed=null;dead=false;startup.clear();chain=Promise.resolve();}
const mutate=fn=>context.getStore()||!active()?fn():exclusive(fn);
module.exports={connect,record,finishStartup,middleware,exclusive,mutate,backup,close,status:()=>({backend:active()?'postgres':'local-json',connected:!!client&&!failed,ready,requiresSingleWriter:true})};
