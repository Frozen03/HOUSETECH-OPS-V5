const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
test('zaposlen is blocked on a locked project; unlocked projects and Owner stay open',async t=>{
 const root=fs.mkdtempSync(path.join(__dirname,'project-lock-')),secret='synthetic-project-lock-secret-123456789',port=await freePort();
 fs.writeFileSync(path.join(root,'users.json'),JSON.stringify({'zaposlen@example.invalid':{name:'Zaposlen',roles:['zaposlen']},'owner@example.invalid':{name:'Owner',roles:['Owner']}}));
 fs.writeFileSync(path.join(root,'projects.json'),JSON.stringify([{id:'locked',name:'Zaklenjen',locked:true,objects:[],files:[]},{id:'open',name:'Odprt',locked:false,objects:[],files:[]}]));
 fs.writeFileSync(path.join(root,'jobs.json'),'[]');fs.writeFileSync(path.join(root,'todos.json'),'[]');
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',x=>errors+=x);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));assert.ok(path.resolve(root).startsWith(path.resolve(__dirname)+path.sep));fs.rmSync(root,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),15000);child.stdout.on('data',x=>{if(String(x).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 const request=async(who,url)=>{const r=await fetch('http://127.0.0.1:'+port+url,{headers:{Authorization:'Bearer '+jwt.sign({sub:who,scope:'access'},secret,{expiresIn:'2m'})}});return {status:r.status,data:await r.json()};};
 for(const route of ['/media','/files','/todos']){
  const denied=await request('zaposlen@example.invalid','/projects/locked'+route);
  assert.equal(denied.status,403,route+' '+JSON.stringify(denied.data));
  assert.deepEqual(denied.data,{error:'PROJECT_LOCKED'});
  const open=await request('zaposlen@example.invalid','/projects/open'+route);
  assert.equal(open.status,200,route+' '+JSON.stringify(open.data));
  assert.ok(Array.isArray(open.data),route);
  const owner=await request('owner@example.invalid','/projects/locked'+route);
  assert.equal(owner.status,200,route+' '+JSON.stringify(owner.data));
  assert.ok(Array.isArray(owner.data),route);
 }
});
