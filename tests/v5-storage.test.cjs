const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{EventEmitter}=require('events');
test('PostgreSQL transaction mirror commits atomically, restores from database and rolls back errors',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();let rejectInsert=false;
 const clients=[];let dropOnce=false;
 class Client{constructor(){this.onError=null;clients.push(this);}async connect(){}on(event,fn){if(event==='error')this.onError=fn;}async end(){}async query(sql,params){
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
  if(dropOnce&&sql.startsWith('INSERT INTO ht_records')){dropOnce=false;const err=new Error('Connection terminated unexpectedly');err.code='ECONNRESET';throw err;}
  if(rejectInsert&&sql.startsWith('INSERT INTO ht_records'))throw new Error('simulated disk failure');
  if(sql.includes('CREATE TABLE')){await db.exec(sql);return {rows:[]};}
  return db.query(sql,params);
 }}
 const storage=require('../server/v5-storage'),dir=fs.mkdtempSync(path.join(__dirname,'v5-pg-test-'));
 const oldEnv={...process.env};process.env.DATA_BACKEND='postgres';process.env.DATABASE_URL='postgresql://synthetic-only';process.env.DATABASE_IMPORT_LOCAL='true';
 t.after(async()=>{await storage.close();await db.close();process.env=oldEnv;fs.rmSync(dir,{recursive:true,force:true});});
 const file=path.join(dir,'jobs.json');fs.writeFileSync(file,JSON.stringify([{id:'j',hours:8}]));
 // One execution can be referenced by several different document shapes.
 const settlements = {
   'finance_docs.json': [{id:'d',type:'invoice',items:[{sourceJobIds:['j'],qty:8}]}],
   'finance_settlements.json': [{id:'legacy',lines:[{sourceJobId:'j',qty:8}]}],
   'finance_work_settlements.json': [{id:'work',work:[{jobId:'j',qty:8}]}],
   'finance_settlement_editor.json': [{id:'edit',hours:[{sourceJobId:'j',hours:8}]}]
 };
 for(const [name,rows] of Object.entries(settlements)) fs.writeFileSync(path.join(dir,name),JSON.stringify(rows));
 await storage.connect(dir,{Client});await storage.finishStartup();
 const snapshot=await storage.backup();
 for(const [name,rows] of Object.entries(settlements)){
  assert.deepEqual(snapshot.records.filter(row=>row.collection===name).map(row=>row.payload),rows);
  fs.writeFileSync(path.join(dir,name),'[]');
 }
 assert.equal((await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'")).rows[0].h,'8');
 function request(data){return new Promise(resolve=>{class Response extends EventEmitter{constructor(){super();this.statusCode=200;}end(body){resolve({status:this.statusCode,body});}removeHeader(){}setHeader(){}status(n){this.statusCode=n;return this;}json(v){this.end(JSON.stringify(v));}}
  const res=new Response();storage.middleware({},res,()=>{storage.record(file,data);res.end('ok');});});}
 assert.equal((await request([{id:'j',hours:7}])).status,200);
 assert.equal((await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'")).rows[0].h,'7');
 const folder=path.join(dir,'inbound-originals');fs.mkdirSync(folder);
 const name=require('node:crypto').randomUUID()+'.pdf',original=path.join(folder,name);
 const bytes=Buffer.from('%PDF-1.6 synthetic original\n%%EOF');
 const hash=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
 fs.writeFileSync(original,bytes);
 const invoice=path.join(dir,'inbound-workspace.json');
 await storage.exclusive(()=>{storage.storeOriginal(original,hash);storage.record(invoice,{batches:[{id:'one',hash}]});});
 rejectInsert=true;assert.equal((await request([{id:'j',hours:99}])).status,503);rejectInsert=false;
 assert.equal((await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'")).rows[0].h,'7');
 await storage.close();fs.rmSync(folder,{recursive:true});fs.writeFileSync(file,'[]');await storage.connect(dir,{Client});await storage.finishStartup();
 assert.deepEqual(fs.readFileSync(original),bytes);
 for(const [name,rows] of Object.entries(settlements)) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,name))),rows);
 assert.equal(JSON.parse(fs.readFileSync(invoice)).batches[0].hash,hash);
 assert.equal(JSON.parse(fs.readFileSync(file))[0].hours,7);assert.equal(storage.status().connected,true);
 dropOnce=true;
 assert.equal((await request([{id:'j',hours:4}])).status,200);
 assert.equal((await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'")).rows[0].h,'4');
 assert.equal(storage.status().ready,true);
 const current=clients.at(-1);current.onError(Object.assign(new Error('Connection terminated unexpectedly'),{code:'ECONNRESET'}));
 assert.equal(storage.status().ready,true);assert.equal(storage.status().connected,false);
 assert.equal((await request([{id:'j',hours:3}])).status,200);
 assert.equal((await db.query("SELECT payload->>'hours' AS h FROM ht_records WHERE collection='jobs.json'")).rows[0].h,'3');
 assert.equal(storage.status().connected,true);
});
