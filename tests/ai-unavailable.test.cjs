const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
const message='Funkcija ni na voljo brez zunanje AI.';
const aiRoutes=[
 ['POST','/finance/ai/catalog-from-samples'],
 ['POST','/finance/v5/document-prepare'],
 ['POST','/finance/v5/meeting'],
 ['GET','/finance/integrations/status'],
 ['POST','/finance/integrations/ai/test'],
 ['POST','/finance/integrations/openai/test']
];
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
test('removed AI module and openai dependency stay gone',()=>{
 assert.equal(fs.existsSync(path.join(root,'server','v5-ai.js')),false);
 assert.equal(fs.existsSync(path.join(root,'server','address-lookup.js')),false);
 const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 assert.equal(pkg.dependencies.openai,undefined);
 assert.equal(pkg.devDependencies?.openai,undefined);
 const lock=fs.readFileSync(path.join(root,'package-lock.json'),'utf8');
 assert.equal(lock.includes('"node_modules/openai"'),false);
 assert.equal(Object.hasOwn(JSON.parse(lock).packages,''),true);
 assert.equal(JSON.parse(lock).packages[''].dependencies.openai,undefined);
});
test('AI routes return 501 for an authenticated user and 401 before that',async t=>{
 const data=fs.mkdtempSync(path.join(__dirname,'ai-unavailable-')),secret='synthetic-ai-unavailable-secret-123456789',port=await freePort();
 fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({owner:{name:'Owner',roles:['Owner']}}));
 fs.writeFileSync(path.join(data,'projects.json'),'[]');
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',GROQ_API_KEY:'',OPENAI_API_KEY:'',LOCAL_AI_URL:'',LOCAL_SPEECH_URL:'',AI_PROVIDER:''},stdio:['ignore','pipe','pipe']});
 let errors='';child.stderr.on('data',chunk=>errors+=chunk);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 const token=jwt.sign({sub:'owner',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
 async function call(method,url,auth){const headers={'Content-Type':'application/json'};if(auth)headers.Authorization='Bearer '+token;const response=await fetch('http://127.0.0.1:'+port+url,{method,headers,body:method==='GET'?undefined:'{}'});const body=await response.json();return {status:response.status,body};}
 for(const [method,url] of aiRoutes){
  assert.equal((await call(method,url,false)).status,401,url);
  const result=await call(method,url,true);
  assert.equal(result.status,501,url+' '+JSON.stringify(result.body));
  assert.deepEqual(result.body,{error:'AI_UNAVAILABLE',message});
 }
 const anonymous=await call('POST','/finance/v5/locations/search',false);
 assert.equal(anonymous.status,401);
 const address=await call('POST','/finance/v5/locations/search',true);
 assert.equal(address.status,501);
 assert.deepEqual(address.body,{error:'ADDRESS_LOOKUP_UNAVAILABLE',message});
});
