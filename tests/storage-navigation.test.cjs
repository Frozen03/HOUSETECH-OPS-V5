const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const storage=require('../server/v5-storage');

class Client extends EventEmitter{
 async connect(){}
 async end(){}
 async query(sql){
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
  if(sql.startsWith('SELECT name,shape'))return {rows:[{name:'sample.json',shape:'array'}]};
  if(sql.startsWith('SELECT id,payload'))return {rows:[]};
  return {rows:[]};
 }
}
class Response extends EventEmitter{
 constructor(){super();this.statusCode=200;this.destroyed=false;this.writableEnded=false;}
 end(body){this.writableEnded=true;this.emit('finish',body);}
 close(){this.destroyed=true;this.emit('close');}
 status(n){this.statusCode=n;return this;}
 json(data){this.end(JSON.stringify(data));}
 removeHeader(){}
 setHeader(){}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const timeout=(promise,ms=500)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Request queue did not release')),ms);})]).finally(()=>clearTimeout(timer));};
const request=(res,route,next)=>storage.middleware({method:'GET',path:route},res,next);
test('a navigation cancelled while waiting does not block the next login',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-queue-'));
 const previous={...process.env};
 process.env.DATA_BACKEND='postgres';process.env.DATABASE_URL='postgresql://synthetic-only';
 t.after(async()=>{await storage.close();process.env=previous;fs.rmSync(dir,{recursive:true,force:true});});
 await storage.connect(dir,{Client});await storage.finishStartup();
 const first=new Response();let entered;
 const active=new Promise(resolve=>{entered=resolve;});
 request(first,'/finance/docs',entered);await active;
 const cancelled=new Response();let ran=false;
 request(cancelled,'/auth/session',()=>{ran=true;});
 cancelled.close();
 // The following live navigation must not overtake the first request.
 const login=new Response();let loginRan=false;
 const complete=new Promise(resolve=>login.once('finish',resolve));
 request(login,'/sandbox/login',()=>{loginRan=true;login.end('ok');});
 await tick();assert.equal(loginRan,false);
 first.end('ok');
 assert.equal(await timeout(complete),'ok');assert.equal(ran,false);
});
