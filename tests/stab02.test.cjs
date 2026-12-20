const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {recover}=require('../scripts/recovery.cjs');
const {loadAndMigrateJobs}=require('../server/journal-migration');
const {ensureSchema,putCollection}=require('../scripts/sandbox-init.cjs');
const env={DATA_BACKEND:'local-json',HT_SANDBOX:'true',HT_PROD_DB_HOST:'prod.invalid',HT_PROD_GOOGLE_CLIENT_ID:'reserved',HT_PROD_JWT_SHA256:'0'.repeat(64)};
function setup(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'ht-restore-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const source=path.join(base,'data'),destination=path.join(base,'snapshot');
 fs.mkdirSync(path.join(source,'uploads'),{recursive:true});
 const write=(name,data)=>fs.writeFileSync(path.join(source,name),JSON.stringify(data));
 write('sandbox_meta.json',{sandbox:true});
 write('projects.json',[{id:'p',objects:[{id:'a',name:'A'},{id:'b',name:'B'}]}]);
 write('jobs.json',['a','b'].map((objectId,i)=>({id:objectId,projectId:'p',objectId,email:'synthetic',ts:1783836060000+i,hours:3,timeFrom:'07:00',timeTo:'10:00',activity:'Test',materials:[{name:'A',qty:i+1,uom:'m'}]})));
 write('finance_docs.json',[{id:'d',cents:10000,history:[{issued:1}]}]);
 fs.writeFileSync(path.join(source,'uploads','attachment'),Buffer.from([1,0,234]));
 return {action:'backup',source,destination,env};
}
function restore(input,checksum){return {...input,action:'restore',source:input.destination,destination:input.source+'-new',checksum};}
test('STAB02 offline copy, repeat migration and exact rollback preserve attachments, history and totals',async t=>{
 const input=setup(t),{checksum}=await recover(input);
 const out=restore(input,checksum);
 await recover(out);
 const file=path.join(out.destination,'jobs.json');
 const projects=JSON.parse(fs.readFileSync(path.join(out.destination,'projects.json')));
 const first=loadAndMigrateJobs(file,projects);
 assert.equal(first.jobs.length,1);assert.equal(first.jobs[0].materials.reduce((sum,m)=>sum+m.qty,0),3);
 assert.deepEqual(first.jobs[0].mergedJobIds,['a','b']);
 assert.equal(loadAndMigrateJobs(file,projects).changed,false);
 await recover({...out,destination:out.destination+'-rollback'});
 for(const name of ['jobs.json','finance_docs.json','uploads/attachment','projects.json'])
  assert.deepEqual(fs.readFileSync(path.join(out.destination+'-rollback',name)),fs.readFileSync(path.join(input.source,name)));
 await assert.rejects(recover(out),/novo ločeno/);
});
test('STAB02 rejects cross-environment, corruption, symbolic links and unsafe destinations',async t=>{
 const input=setup(t),{checksum}=await recover(input),out=restore(input,checksum);
 await assert.rejects(recover({...out,env:{DATA_BACKEND:'local-json'}}),/Drugo okolje/);
 await assert.rejects(recover({...out,env:{...env,RENDER_SERVICE_NAME:'housetech-ops'}}),/Sandbox zavrnjen/);
 await assert.rejects(recover({...out,checksum:'bad'}),/vsota/);
 await assert.rejects(recover({...out,destination:path.join(__dirname,'never-created')}),/izven repozitorija/);
 fs.appendFileSync(path.join(input.destination,'files','uploads','attachment'),'bad');
 await assert.rejects(recover(out),/popisom/);
 fs.symlinkSync(input.source,path.join(input.source,'linked'));
 await assert.rejects(recover({...input,destination:input.destination+'-2'}),/Povezave/);
 assert.equal(fs.existsSync(out.destination),false);
});
test('STAB02 PostgreSQL takes precedence over mirror, interrupted restore leaves empty target',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
 t.after(()=>db.close());
 let fail=false;
 class Client{
  async connect(){} async end(){}
  async query(sql,args){
   if(sql.includes('pg_try_advisory_xact_lock'))return {rows:[{locked:true}]};
   if(fail&&sql.startsWith('INSERT INTO ht_records')&&args[0]==='sandbox_meta.json')throw Error('interrupted');
   return db.query(sql,args);
  }
 }
 const input={...setup(t),env:{...env,DATA_BACKEND:'postgres',DATABASE_URL:'postgresql://test.invalid/demo?sslmode=require'},Client};
 await ensureSchema(db);
 await putCollection(db,'sandbox_meta.json',{sandbox:true});
 await putCollection(db,'finance_docs.json',[{id:'d',cents:12200,history:['a','b']}]);
 const {checksum}=await recover(input),out=restore(input,checksum);
 await assert.rejects(recover(out),/prazna/);
 await db.query('DELETE FROM ht_collections');
 fail=true;await assert.rejects(recover(out),/interrupted/);fail=false;
 assert.equal((await db.query('SELECT * FROM ht_collections')).rows.length,0);
 assert.equal(fs.existsSync(out.destination),false);
 await recover(out);
 const docs=JSON.parse(fs.readFileSync(path.join(out.destination,'finance_docs.json')));
 assert.equal(docs[0].cents,12200);assert.deepEqual(docs[0].history,['a','b']);
 assert.deepEqual((await db.query("SELECT payload FROM ht_records WHERE collection='finance_docs.json'")).rows[0].payload,docs[0]);
});
test('STAB02 production host and unmarked DB are refused before lock takeover or writes',async t=>{
 const old={...process.env},storage=require('../server/v5-storage'),queries=[];
 t.after(async()=>{await storage.close();process.env=old;});
 Object.assign(process.env,env,{DATA_BACKEND:'postgres',DATABASE_URL:'postgresql://prod.invalid/x?sslmode=require'});
 class Client{on(){} async connect(){} async end(){} async query(sql){queries.push(sql);return {rows:[]};}}
 const {source}=setup(t);
 await assert.rejects(storage.connect(source,{Client}),/Sandbox zavrnjen/);
 assert.equal(queries.length,0);
 process.env.DATABASE_URL='postgresql://sandbox.invalid/test?sslmode=require';
 await assert.rejects(storage.connect(source,{Client}),/oznaka sandbox/);
 assert.equal(queries.length,1);assert.match(queries[0],/^SELECT payload/);
});
