'use strict';
// Offline recovery only. No HTTP handler and no in-place restore.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const guard=require('../server/sandbox-guard.cjs');
const company=require('../server/legal/company');
const {putCollection,ensureSchema}=require('./sandbox-init.cjs');
const fail=message=>{throw new Error(message);};
const repo=fs.realpathSync(path.resolve(__dirname,'..'));
const inside=(root,file)=>file===root||file.startsWith(root+path.sep);
function safeName(name) {
  if(typeof name!=='string'||name.includes('\\')||name.includes(':')||
     name.split('/').some(part=>!part||part==='.'||part==='..'||part.startsWith('.env')||part==='.git'))
    fail('Neveljavna pot v kopiji.');
  return name;
}
async function digest(file) {
  const hash=crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
async function inventory(root,skip=false) {
  const entries=[];
  async function visit(dir) {
    for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){
      if(skip&&dir===root&&['backups','logs'].includes(entry.name))continue;
      const file=path.join(dir,entry.name);
      const name=safeName(path.relative(root,file).split(path.sep).join('/'));
      if(entry.isDirectory())await visit(file);
      else if(entry.isFile())entries.push({name,bytes:fs.statSync(file).size,sha256:await digest(file)});
      else fail('Povezave in posebne datoteke niso dovoljene.');
    }
  }
  if(!fs.lstatSync(root).isDirectory())fail('Pričakovana je mapa.');
  await visit(root);
  return entries;
}
function copyFiles(source,target,entries) {
  for(const {name} of entries){
    const to=path.join(target,safeName(name));
    fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});
    fs.copyFileSync(path.join(source,name),to,fs.constants.COPYFILE_EXCL);
    fs.chmodSync(to,0o600);
  }
}
function assertMarker(root,sandbox){
  if(fs.existsSync(path.join(root,guard.MARKER))!==sandbox||sandbox&&!guard.readMarker(root).ok)
    fail('Oznaka okolja se ne ujema.');
}
function check(entries,expected){
  if(!entries.length||!isDeepStrictEqual(entries,expected))fail('Vsebina kopije se ne ujema s popisom.');
}
async function exportDatabase(db,target,sandbox){
  const collections=(await db.query('SELECT name,shape FROM ht_collections ORDER BY name')).rows;
  if(!collections.length||collections.some(c=>c.name===guard.MARKER)!==sandbox)fail('Napačna ali prazna baza.');
  for(const {name,shape} of collections){
    if(!safeName(name).endsWith('.json'))fail('Neveljavna zbirka.');
    const {rows}=await db.query('SELECT id,payload FROM ht_records WHERE collection=$1 ORDER BY ordinal',[name]);
    const data=shape==='array'?rows.map(r=>r.payload):shape==='object'?
      Object.fromEntries(rows.map(r=>[r.id,r.payload])):shape==='scalar'&&rows.length===1?rows[0].payload:undefined;
    if(data===undefined)fail('Neveljavna oblika zbirke.');
    const dest=path.join(target,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
    fs.writeFileSync(dest,JSON.stringify(data),{mode:0o600});
  }
  return collections.map(c=>c.name);
}
async function recover({action,source,destination,checksum,env=process.env,Client}){
  if(!['backup','restore'].includes(action)||!source||!destination)fail('Uporaba: backup <vir> <nova mapa> ali restore <kopija> <nova mapa> <sha256>');
  const scope=company.configuration(env);
  const sandbox=String(env.HT_SANDBOX).trim()==='true',pg=env.DATA_BACKEND==='postgres';
  if(sandbox)guard.assertInit(env);
  if(!['local-json','postgres'].includes(env.DATA_BACKEND)||pg&&!env.DATABASE_URL)fail('Izrecno nastavi vrsto shrambe.');
  const from=fs.realpathSync(source),parent=fs.realpathSync(path.dirname(path.resolve(destination)));
  const target=path.join(parent,path.basename(path.resolve(destination)));
  if(inside(repo,target)||inside(from,target)||fs.existsSync(target)||!fs.lstatSync(source).isDirectory())
    fail('Potrebuješ novo ločeno mapo izven repozitorija.');
  const backup=action==='backup',stage=fs.mkdtempSync(path.join(parent,'.recovery-'));
  const root=backup?path.join(stage,'files'):stage;
  let db,transaction=false,published=false;
  try{
    if(pg){
      const Driver=Client||require('pg').Client;
      db=new Driver({connectionString:env.DATABASE_URL,connectionTimeoutMillis:10000});
      await db.connect();
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ'+(backup?' READ ONLY':''));
      transaction=true;
      if(!(await db.query('SELECT pg_try_advisory_xact_lock(725005001) AS locked')).rows[0]?.locked)
        fail('Ustavi zapisovalca pred kopiranjem.');
    }
    let manifest,hash;
    if(backup){
      const files=await inventory(from,true);
      assertMarker(from,sandbox);
      company.checkDirectory(from,scope,false);
      if(pg)await company.checkDatabase(db,scope,false);
      fs.mkdirSync(root,{mode:0o700});
      copyFiles(from,root,files);
      check(await inventory(root),files);
      const collections=pg?await exportDatabase(db,root,sandbox):[];
      assertMarker(root,sandbox);
      company.checkDirectory(root,scope,false);
      check(await inventory(from,true),files);
      manifest={version:1,sandbox,backend:env.DATA_BACKEND,at:new Date().toISOString(),collections,entries:await inventory(root)};
      const file=path.join(stage,'manifest.json');
      fs.writeFileSync(file,JSON.stringify(manifest),{mode:0o600,flag:'wx'});
      hash=await digest(file);
    }else{
      const file=path.join(from,'manifest.json'),data=path.join(from,'files');
      if(!fs.lstatSync(file).isFile()||!checksum||await digest(file)!==checksum)fail('Neveljavna kontrolna vsota popisa.');
      manifest=JSON.parse(fs.readFileSync(file,'utf8'));
      if(manifest.version!==1||manifest.sandbox!==sandbox||manifest.backend!==env.DATA_BACKEND)fail('Drugo okolje, shramba ali različica kopije.');
      check(await inventory(data),manifest.entries);
      copyFiles(data,stage,manifest.entries);
      check(await inventory(stage),manifest.entries);
      assertMarker(stage,sandbox);
      company.checkDirectory(stage,scope,false);
      if(pg){
        await ensureSchema(db);
        if((await db.query('SELECT 1 FROM ht_collections LIMIT 1')).rows.length)fail('Ciljna baza mora biti prazna.');
        for(const name of manifest.collections)
          await putCollection(db,name,JSON.parse(fs.readFileSync(path.join(stage,safeName(name)),'utf8')));
      }
      hash=checksum;
    }
    if(fs.existsSync(target))fail('Ciljna mapa že obstaja.');
    fs.renameSync(stage,target);published=true;
    if(transaction){await db.query('COMMIT');transaction=false;}
    return {action,files:manifest.entries.length,checksum:hash};
  }catch(error){
    if(transaction)await db.query('ROLLBACK').catch(()=>{});
    if(published)fs.renameSync(target,stage);
    throw error;
  }finally{
    fs.rmSync(stage,{recursive:true,force:true});
    if(db)await db.end().catch(()=>{});
  }
}
if(require.main===module){
  const [action,source,destination,checksum]=process.argv.slice(2);
  recover({action,source,destination,checksum}).then(out=>console.log(JSON.stringify(out)))
    .catch(error=>{console.error(guard.redact(error.message,process.env));process.exitCode=1;});
}
module.exports={recover};
