// Sandbox can be enabled only by HT_SANDBOX=true plus a marker in the data store.
// Request headers, cookies, and URL parameters are never consulted.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),{execFileSync}=require('child_process');
const MARKER='sandbox_meta.json';
const ONE_DRIVE_KEYS=['ONEDRIVE_CLIENT_ID','ONEDRIVE_CLIENT_SECRET','ONEDRIVE_REFRESH_TOKEN'];

function value(env,key){return String(env?.[key]??'').trim();}
function databaseUrl(env){
  const raw=value(env,'DATABASE_URL');
  if(!raw)return {raw:'',url:null,invalid:false};
  try{return {raw,url:new URL(raw),invalid:false};}
  catch{return {raw,url:null,invalid:true};}
}
function jwtDigest(env){return crypto.createHash('sha256').update(String(env?.JWT_SECRET??'')).digest('hex');}
function prodJwtHash(env){return value(env,'HT_PROD_JWT_SHA256').toLowerCase();}
function hardReasons(env){
  const reasons=[];
  if(value(env,'RENDER_SERVICE_NAME')==='housetech-ops')reasons.push('RENDER_SERVICE_NAME je housetech-ops');
  const db=databaseUrl(env);
  const hosts=value(env,'HT_PROD_DB_HOST').split(',').map(item=>item.trim().toLowerCase()).filter(Boolean);
  if(db.url&&hosts.includes(db.url.hostname.toLowerCase()))reasons.push('gostitelj DATABASE_URL je na seznamu HT_PROD_DB_HOST');
  const google=value(env,'GOOGLE_CLIENT_ID'),prod=value(env,'HT_PROD_GOOGLE_CLIENT_ID');
  if(google&&prod&&google===prod)reasons.push('GOOGLE_CLIENT_ID je enak HT_PROD_GOOGLE_CLIENT_ID');
  const expected=prodJwtHash(env);
  if(/^[0-9a-f]{64}$/.test(expected)&&jwtDigest(env)===expected)reasons.push('JWT_SECRET je enak produkcijskemu (HT_PROD_JWT_SHA256)');
  return reasons;
}
function softReasons(env){
  const reasons=[];
  if(!value(env,'HT_PROD_DB_HOST'))reasons.push('HT_PROD_DB_HOST manjka');
  if(!value(env,'HT_PROD_GOOGLE_CLIENT_ID'))reasons.push('HT_PROD_GOOGLE_CLIENT_ID manjka');
  const expected=prodJwtHash(env);
  if(!expected)reasons.push('HT_PROD_JWT_SHA256 manjka');
  else if(!/^[0-9a-f]{64}$/.test(expected))reasons.push('HT_PROD_JWT_SHA256 ni veljaven');
  if(value(env,'DATABASE_IMPORT_LOCAL')==='true')reasons.push('DATABASE_IMPORT_LOCAL je true');
  if(value(env,'GROQ_API_KEY'))reasons.push('GROQ_API_KEY je nastavljen');
  if(ONE_DRIVE_KEYS.some(key=>value(env,key)))reasons.push('OneDrive poverilnice so nastavljene');
  const db=databaseUrl(env);
  if(value(env,'DATA_BACKEND')==='postgres'){
    if(!db.url)reasons.push('postgres URL manjka ali ni veljaven');
    else{
      if(db.url.hostname.includes('-pooler'))reasons.push('postgres URL uporablja -pooler');
      if(db.url.searchParams.get('sslmode')!=='require')reasons.push('postgres URL nima sslmode=require');
    }
  }else if(db.invalid)reasons.push('DATABASE_URL ni veljaven');
  return reasons;
}
function readMarker(dataDir){
  const file=path.join(dataDir,MARKER);
  if(!fs.existsSync(file))return {ok:false,reason:'oznaka sandbox manjka'};
  try{
    const record=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!record||typeof record!=='object'||Array.isArray(record)||record.sandbox!==true)return {ok:false,reason:'oznaka sandbox ni berljiva'};
    return {ok:true,record};
  }catch{return {ok:false,reason:'oznaka sandbox ni berljiva'};}
}
function createdAt(record){
  const stamp=record?.createdAt;
  return typeof stamp==='string'&&stamp.length<=40&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(stamp)?stamp:null;
}
function decide(env,dataDir){
  if(value(env,'HT_SANDBOX')!=='true')return {on:false,refuse:false,reasons:[],message:'',marker:null};
  const hard=hardReasons(env);
  if(hard.length){
    const message='Sandbox zavrnjen: '+hard.join('; ')+'.';
    return {on:false,refuse:true,reasons:hard,message,marker:null};
  }
  const marker=readMarker(dataDir);
  const reasons=[...(!marker.ok?[marker.reason]:[]),...softReasons(env)];
  if(reasons.length)return {on:false,refuse:false,reasons,message:'',marker:null};
  return {on:true,refuse:false,reasons:[],message:'',marker:marker.record};
}
function assertInit(env){
  if(value(env,'HT_SANDBOX')!=='true')throw new Error('Sandbox init zavrnjen: HT_SANDBOX mora biti true.');
  const hard=hardReasons(env);
  if(hard.length)throw new Error('Sandbox zavrnjen: '+hard.join('; ')+'.');
  const soft=softReasons(env);
  if(soft.length)throw new Error('Sandbox init zavrnjen: '+soft.join('; ')+'.');
}
function redact(text,env){
  let out=String(text??'');
  const secrets=[];
  const add=item=>{const token=String(item||'');if(token.length>=4&&!secrets.includes(token))secrets.push(token);};
  for(const key of ['DATABASE_URL','GOOGLE_CLIENT_ID','HT_PROD_GOOGLE_CLIENT_ID','HT_PROD_JWT_SHA256','JWT_SECRET','GROQ_API_KEY',...ONE_DRIVE_KEYS])add(value(env,key));
  add(jwtDigest(env));
  const db=databaseUrl(env);
  if(db.url){
    add(db.url.password);add(encodeURIComponent(db.url.password));
    add(db.url.username);add(db.url.hostname);
  }
  for(const secret of secrets.sort((a,b)=>b.length-a.length))out=out.split(secret).join('[redacted]');
  return out;
}
function commitSha(env=process.env){
  const fromEnv=value(env,'RENDER_GIT_COMMIT');
  if(/^[0-9a-f]{7,64}$/i.test(fromEnv))return fromEnv;
  try{
    const sha=execFileSync('git',['rev-parse','--verify','HEAD'],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']}).trim();
    if(/^[0-9a-f]{7,64}$/i.test(sha))return sha;
  }catch{}
  return null;
}
module.exports={MARKER,decide,assertInit,readMarker,createdAt,redact,commitSha,hardReasons,softReasons};
