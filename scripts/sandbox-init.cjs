// Writes the sandbox marker and exactly one Owner into an empty store.
const fs=require('fs'),path=require('path');
const guard=require('../server/sandbox-guard.cjs');
const CHECKS=['users.json','projects.json','finance_docs.json'];
const EMPTY='Sandbox init zavrnjen: shramba ni prazna (uporabniki, projekti ali finančni dokumenti).';

function slug(name){
  const folded=String(name).replace(/đ/g,'d').replace(/Đ/g,'d').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const out=folded.replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,64);
  if(!out)throw new Error('Sandbox init zavrnjen: HT_SANDBOX_OWNER_NAME nima veljavnega imena.');
  return out;
}
function countRecords(data){
  if(data==null)return 0;
  if(Array.isArray(data))return data.length;
  if(typeof data==='object')return Object.keys(data).length;
  return 1;
}
function loadJson(file){
  if(!fs.existsSync(file))return null;
  try{return JSON.parse(fs.readFileSync(file,'utf8'));}
  catch{throw new Error('Sandbox init zavrnjen: datoteka '+path.basename(file)+' ni berljiva.');}
}
function localOccupied(dataDir){
  for(const name of CHECKS)if(countRecords(loadJson(path.join(dataDir,name)))>0)return true;
  return false;
}
function writeLocal(dataDir,files){
  fs.mkdirSync(dataDir,{recursive:true});
  const temps=[];
  try{
    for(const [name,data] of Object.entries(files)){
      if(name!==path.basename(name))throw new Error('Sandbox init zavrnjen: neveljavno ime zapisa.');
      const target=path.resolve(dataDir,name),root=path.resolve(dataDir);
      if(target!==path.join(root,name))throw new Error('Sandbox init zavrnjen: neveljavna pot zapisa.');
      const tmp=target+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify(data,null,2));
      temps.push([tmp,target]);
    }
    for(const [tmp,target] of temps)fs.renameSync(tmp,target);
  }catch(error){
    for(const [tmp] of temps){try{fs.rmSync(tmp,{force:true});}catch{}}
    throw error;
  }
}
async function putCollection(client,name,data){
  const shape=Array.isArray(data)?'array':data&&typeof data==='object'?'object':'scalar';
  const rows=shape==='array'?data.map((value,index)=>[String(value?.id??index),value]):shape==='object'?Object.entries(data):[['value',data]];
  if(new Set(rows.map(row=>row[0])).size!==rows.length)throw new Error('Podvojeni ID-ji v '+name);
  await client.query('INSERT INTO ht_collections(name,shape) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET shape=$2,updated_at=now()',[name,shape]);
  await client.query('DELETE FROM ht_records WHERE collection=$1',[name]);
  if(rows.length)await client.query("INSERT INTO ht_records(collection,id,ordinal,payload) SELECT $1, value->>'id', (value->>'ordinal')::integer, value->'payload' FROM jsonb_array_elements($2::jsonb) AS value",[name,JSON.stringify(rows.map(([id,payload],ordinal)=>({id,payload,ordinal})))]);
}
async function ensureSchema(client){
  await client.query('CREATE TABLE IF NOT EXISTS ht_collections(name text PRIMARY KEY, shape text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
  await client.query('CREATE TABLE IF NOT EXISTS ht_records(collection text REFERENCES ht_collections(name) ON DELETE CASCADE, id text NOT NULL, ordinal integer NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(collection,id))');
  await client.query("CREATE INDEX IF NOT EXISTS ht_records_project ON ht_records((payload->>'projectId'))");
  await client.query("CREATE INDEX IF NOT EXISTS ht_records_email ON ht_records((payload->>'email'))");
}
async function postgresOccupied(client){
  for(const name of CHECKS){
    const result=await client.query('SELECT count(*)::int AS n FROM ht_records WHERE collection=$1',[name]);
    if(Number(result.rows[0]?.n||0)>0)return true;
  }
  return false;
}
async function writePostgres(env,files,Client){
  const ClientImpl=Client||require('pg').Client;
  const client=new ClientImpl({connectionString:env.DATABASE_URL,connectionTimeoutMillis:15000});
  let started=false;
  try{
    await client.connect();
    await ensureSchema(client);
    await client.query('BEGIN');started=true;
    if(await postgresOccupied(client))throw new Error(EMPTY);
    for(const [name,data] of Object.entries(files))await putCollection(client,name,data);
    await client.query('COMMIT');started=false;
  }catch(error){
    if(started)await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally{if(typeof client.end==='function')await client.end().catch(()=>{});}
}
async function execute(env,dataDir,Client){
  guard.assertInit(env);
  const ownerName=String(env.HT_SANDBOX_OWNER_NAME||'').trim();
  if(!ownerName)throw new Error('Sandbox init zavrnjen: HT_SANDBOX_OWNER_NAME manjka.');
  const email=slug(ownerName)+'@example.invalid';
  const root=path.resolve(dataDir);
  if(localOccupied(root))throw new Error(EMPTY);
  const createdAt=new Date().toISOString();
  const files={
    [guard.MARKER]:{sandbox:true,createdAt},
    'users.json':{[email]:{name:ownerName,roles:['Owner'],authVersion:0}}
  };
  if(String(env.DATA_BACKEND||'').trim()==='postgres')await writePostgres(env,files,Client);
  writeLocal(root,files);
  return {email,ownerName,createdAt,marker:guard.MARKER};
}
async function run(options={}){
  const env=options.env||process.env;
  const dataDir=options.dataDir||env.DATA_DIR||path.resolve(__dirname,'../server/data');
  try{return await execute(env,dataDir,options.Client);}
  catch(error){throw new Error(guard.redact(error?.message||'neznana napaka',env));}
}
if(require.main===module){
  const root=path.resolve(__dirname,'..');
  require('dotenv').config({path:path.join(root,'.env')});
  require('dotenv').config({path:path.join(root,'server','.env')});
  require('dotenv').config({path:'/etc/secrets/.env'});
  run({env:process.env}).then(result=>{
    console.log('Sandbox pripravljen. Lastnik: '+result.ownerName+' <'+result.email+'>.');
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={run,slug,putCollection,ensureSchema};
