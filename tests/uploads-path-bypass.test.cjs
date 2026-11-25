const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),http=require('http'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const repo=path.resolve(__dirname,'..');
const FINANCE='FINANCE-SECRET-MARKER';
const GENERATED='GENERATED-SECRET-MARKER';
const INCOMING='INCOMING-SECRET-MARKER';
const OTHER='OTHER-TEAM-SECRET-MARKER';
const ESCAPE='ESCAPE-SECRET-MARKER';
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function request(port,urlPath,token){return new Promise((resolve,reject)=>{const headers={};if(token)headers.Authorization='Bearer '+token;const req=http.request({hostname:'127.0.0.1',port,path:urlPath,method:'GET',headers},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString('utf8')}));});req.on('error',reject);req.end();});}
function denied(result,secret){assert.ok(result.status===403||result.status===404,result.status+' '+result.body.slice(0,180));assert.equal(result.body.includes(secret),false);}
test('encoded upload paths cannot bypass finance, team, or directory checks',async t=>{
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-upload-bypass-')),secret='synthetic-upload-bypass-secret-123456789',port=await freePort();
 fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({
  'owner@example.invalid':{name:'Owner',roles:['Owner']},
  'worker@example.invalid':{name:'Worker',roles:['zaposlen']},
  'lead@example.invalid':{name:'Lead',roles:['vodja']}
 }));
 fs.writeFileSync(path.join(data,'teams.json'),JSON.stringify([{id:'team-a',name:'A',leaderEmail:'lead@example.invalid',members:['lead@example.invalid'],projectIds:['alpha']}]));
 fs.writeFileSync(path.join(data,'projects.json'),'[]');
 fs.mkdirSync(path.join(data,'uploads','finance-received'),{recursive:true});
 fs.mkdirSync(path.join(data,'uploads','generated','settlement'),{recursive:true});
 fs.mkdirSync(path.join(data,'uploads','incoming'),{recursive:true});
 fs.mkdirSync(path.join(data,'uploads','projects','beta'),{recursive:true});
 fs.writeFileSync(path.join(data,'uploads','finance-received','x.pdf'),FINANCE);
 fs.writeFileSync(path.join(data,'uploads','generated','settlement','x.pdf'),GENERATED);
 fs.writeFileSync(path.join(data,'uploads','incoming','x.pdf'),INCOMING);
 fs.writeFileSync(path.join(data,'uploads','projects','beta','x.pdf'),OTHER);
 fs.writeFileSync(path.join(data,'escape-secret.txt'),ESCAPE);
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_DRIVE_ID:'',ONEDRIVE_REFRESH_TOKEN:''},stdio:['ignore','pipe','pipe']});
 let errors='';child.stderr.on('data',chunk=>errors+=chunk);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 const worker=jwt.sign({sub:'worker@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
 const owner=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
 const lead=jwt.sign({sub:'lead@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
 const blocked=[
  ['/uploads/finance-received/x.pdf',FINANCE],
  ['/uploads/%66inance-received/x.pdf',FINANCE],
  ['/uploads/%67enerated/settlement/x.pdf',GENERATED],
  ['/uploads/%69ncoming/x.pdf',INCOMING],
  ['/uploads/%2566inance-received/x.pdf',FINANCE]
 ];
 for(const [urlPath,marker] of blocked)denied(await request(port,urlPath,worker),marker);
 for(const urlPath of ['/uploads/%2e%2e/escape-secret.txt','/uploads/%2e%2e%2fescape-secret.txt','/uploads/..%2fescape-secret.txt','/uploads/%2e%2e/escape-secret.txt','/uploads/foo/..%2f..%2fescape-secret.txt'])denied(await request(port,urlPath,owner),ESCAPE);
 denied(await request(port,'/uploads/projects/%62eta/x.pdf',lead),OTHER);
 const allowed=await request(port,'/uploads/finance-received/x.pdf',owner);
 assert.equal(allowed.status,200,allowed.body.slice(0,180));
 assert.equal(allowed.body,FINANCE);
});
test('OneDrive serving rejects encoded and escaping paths before any remote bytes',async t=>{
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-upload-onedrive-'));
 t.after(()=>fs.rmSync(data,{recursive:true,force:true}));
 const uploads=path.join(data,'uploads');
 fs.mkdirSync(path.join(uploads,'finance-received'),{recursive:true});
 fs.writeFileSync(path.join(uploads,'finance-received','x.pdf'),FINANCE);
 fs.writeFileSync(path.join(data,'onedrive-index.json'),JSON.stringify({'finance-received/x.pdf':{id:'remote-item',driveId:'drive',mime:'application/pdf',hash:null}}));
 fs.writeFileSync(path.join(data,'escape-secret.txt'),ESCAPE);
 const calls=[];const original=global.fetch;
 global.fetch=async()=>{calls.push('fetch');return {ok:true,arrayBuffer:async()=>Buffer.from('ONEDRIVE-REMOTE-SECRET')};};
 t.after(()=>{global.fetch=original;});
 const drive=require('../server/v5-onedrive').create({dataDir:data,readJSON:()=>({}),writeJSON:(file,value)=>fs.writeFileSync(file,JSON.stringify(value)),mutate:fn=>fn()});
 async function hit(urlPath){let status=200,body='',nexted=false;const res={sendStatus(code){status=code;return res;},status(code){status=code;return res;},json(value){body=JSON.stringify(value);return res;},type(){return res;},send(value){body=Buffer.isBuffer(value)?value.toString():String(value);return res;}};await drive.serve({url:urlPath,path:urlPath},res,()=>{nexted=true;});return {status,body,nexted};}
 for(const urlPath of ['/%2566inance-received/x.pdf','/%2e%2e/escape-secret.txt','/%2e%2e%2fescape-secret.txt','/..%2fescape-secret.txt','/%2e%2e/escape-secret.txt','/%5cescape-secret.txt','/%00finance-received/x.pdf']){
  const result=await hit(urlPath);
  assert.equal(result.nexted,false,urlPath);
  denied(result,urlPath.includes('escape')?ESCAPE:FINANCE);
  assert.equal(result.body.includes('ONEDRIVE-REMOTE-SECRET'),false,urlPath);
 }
 assert.equal(calls.length,0);
 const encoded=await hit('/%66inance-received/x.pdf');
 assert.equal(encoded.nexted,true);
 assert.equal(encoded.body.includes(FINANCE),false);
 assert.equal(encoded.body.includes('ONEDRIVE-REMOTE-SECRET'),false);
 const local=await hit('/finance-received/x.pdf');
 assert.equal(local.nexted,true);
 assert.equal(calls.length,0);
});
