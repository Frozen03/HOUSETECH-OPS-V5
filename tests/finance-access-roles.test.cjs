const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
test('finance and payroll routes allow owner, CEO and accountant, and refuse admin',async t=>{
 const root=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(__dirname,'finance-roles-')),secret='synthetic-finance-roles-secret-123456789',port=await freePort();
 const users={};
 for(const [email,roles] of [['owner@example.invalid',['Owner']],['ceo@example.invalid',['CEO']],['accountant@example.invalid',['racunovodja']],['accountant-alt@example.invalid',['računovodja']],['admin@example.invalid',['Admin']],['admin-lower@example.invalid',['admin']]])users[email]={name:email,roles};
 fs.writeFileSync(path.join(data,'users.json'),JSON.stringify(users));
 fs.writeFileSync(path.join(data,'projects.json'),'[]');
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:''},stdio:['ignore','pipe','pipe']});
 let errors='';child.stderr.on('data',chunk=>errors+=chunk);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 async function call(email,url){const token=jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});const response=await fetch('http://127.0.0.1:'+port+url,{headers:{Authorization:'Bearer '+token}});const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,data};}
 const finance='/finance/customers',payroll='/finance/work-settlements';
 for(const email of ['admin@example.invalid','admin-lower@example.invalid']){
  for(const url of [finance,payroll]){
   const result=await call(email,url);
   assert.equal(result.status,403,email+' '+url+' '+JSON.stringify(result.data));
   assert.equal(result.data.error,'FINANCE_ACCESS_DENIED');
  }
 }
 for(const email of ['owner@example.invalid','ceo@example.invalid','accountant@example.invalid','accountant-alt@example.invalid']){
  for(const url of [finance,payroll]){
   const result=await call(email,url);
   assert.equal(result.status,200,email+' '+url+' '+JSON.stringify(result.data));
   assert.ok(Array.isArray(result.data),email+' '+url);
  }
 }
});
