const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const removed='Ročni pregled je odstranjen. Samodejno preverjanje dnevnikov poteka ob 01:00 po slovenskem času.';
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
test('manual journal review is removed: authenticated calls return 410 and the session has no journalReviewPending',async t=>{
 const root=fs.mkdtempSync(path.join(__dirname,'journal-review-removed-')),secret='synthetic-review-removed-secret-123456789',port=await freePort();
 fs.writeFileSync(path.join(root,'users.json'),JSON.stringify({owner:{name:'Owner',roles:['Owner']},ceo:{roles:['CEO']},worker:{roles:['zaposlen']}}));
 fs.writeFileSync(path.join(root,'projects.json'),'[]');fs.writeFileSync(path.join(root,'jobs.json'),'[]');
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',x=>errors+=x);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));assert.ok(path.resolve(root).startsWith(path.resolve(__dirname)+path.sep));fs.rmSync(root,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),15000);child.stdout.on('data',x=>{if(String(x).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 const request=async(who,url,body)=>{const headers={'Content-Type':'application/json'};if(who)headers.Authorization='Bearer '+jwt.sign({sub:who,scope:'access'},secret,{expiresIn:'2m'});const r=await fetch('http://127.0.0.1:'+port+url,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
 assert.equal((await request(null,'/journal-review')).status,401);
 assert.equal((await request(null,'/journal-review/confirm',{id:'synthetic',apply:true})).status,401);
 for(const who of ['owner','ceo','worker']){
  const review=await request(who,'/journal-review');assert.equal(review.status,410,JSON.stringify(review.data));assert.equal(review.data.error,removed);
  const confirm=await request(who,'/journal-review/confirm',{id:'synthetic',fingerprint:'synthetic',apply:true});assert.equal(confirm.status,410,JSON.stringify(confirm.data));assert.equal(confirm.data.error,removed);
  const session=await request(who,'/auth/session');assert.equal(session.status,200,JSON.stringify(session.data));assert.equal(Object.hasOwn(session.data,'journalReviewPending'),false);
 }
});
