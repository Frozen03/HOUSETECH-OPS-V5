'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const net=require('node:net');
const {randomBytes,createHmac}=require('node:crypto');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const jwt=require('jsonwebtoken');
const {unpack,LIMITS}=require('../server/bounded-zip');
const pdf=require('../server/pdf-layout');
const root=path.resolve(__dirname,'..');

async function temporary(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ht-stab01-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}

test('STAB01 • a verified cookie wins over a different account and tenant scopes stay distinct',async()=>{
  const values=new Map([['jwt','old'],['finance_token','old'],['me','{']]);
  const user={email:'test@example.invalid',tenantId:'a'};
  const context={window:{},atob,localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    fetch:async(url,options)=>{
      assert.equal(url,'/auth/session');
      assert.equal(options.headers.Authorization,undefined);
      return {ok:true,status:200,json:async()=>user};
    }};
  vm.runInNewContext(await fs.readFile(path.join(root,'web/app-session.js'),'utf8'),context);
  const api=context.window.HTSession;
  assert.equal(await api.restore(),user);
  assert.equal(values.has('jwt'),false);
  assert.equal(values.has('finance_token'),false);
  assert.notEqual(api.scope(user),api.scope({...user,tenantId:'b'}));
  assert.equal(api.scope(user),api.scope({...user,email:user.email.toUpperCase()}));
  assert.throws(()=>api.scope({}));
});

test('STAB01 • compressed ZIP limits, actual decoded size and cleanup after a later entry fails',async t=>{
  const dir=await temporary(t);
  const file={path:path.join(dir,'archive.zip')};
  const zip=new (require('adm-zip'))();
  zip.addFile('a.csv',randomBytes(256*1024));
  zip.addFile('b.csv',randomBytes(128*1024));
  const bytes=zip.toBuffer();
  await fs.writeFile(file.path,bytes);
  const entries=await unpack(file,dir);
  assert.equal(entries.length,2);
  assert.deepEqual(await fs.readFile(entries[0].path),zip.readFile('a.csv'));
  const before=await fs.readdir(dir);
  const cd=bytes.lastIndexOf(Buffer.from([0x50,0x4b,1,2]));
  const header=bytes.readUInt32LE(cd+42);
  bytes.writeUInt32LE(32,cd+24);
  bytes.writeUInt32LE(32,header+22);
  await fs.writeFile(file.path,bytes);
  await assert.rejects(unpack(file,dir),/velikost/);
  assert.deepEqual(await fs.readdir(dir),before);
  await fs.truncate(file.path,LIMITS.archive+1);
  await assert.rejects(unpack(file,dir),/velikost/);
  zip.addFile('c.csv',Buffer.alloc(500000));
  await fs.writeFile(file.path,zip.toBuffer());
  await assert.rejects(unpack(file,dir),/velikost/);
  assert.deepEqual(await fs.readdir(dir),before);
});

test('STAB01 • both PDF readers preserve page order and reject oversized files and page counts',async t=>{
  const {PDFDocument}=require('pdf-lib');
  const doc=await PDFDocument.create();
  doc.addPage().drawText('Page Alpha');
  doc.addPage().drawText('Page Beta');
  const file={buffer:Buffer.from(await doc.save())};
  const text=await pdf.text(file);
  assert.match(text,/Page Alpha[\s\S]*Page Beta/);
  assert.deepEqual((await pdf.read(file)).map(p=>p.words[0].text),['Page Alpha','Page Beta']);
  const large={path:path.join(await temporary(t),'large.pdf')};
  await fs.writeFile(large.path,'%PDF-');
  await fs.truncate(large.path,LIMITS.entry+1);
  while(doc.getPageCount()<51)doc.addPage();
  const long={buffer:Buffer.from(await doc.save())};
  for(const read of [pdf.read,pdf.text]){
    await assert.rejects(read(large),{code:'PDF_LIMIT'});
    await assert.rejects(read(long),/50 strani/);
  }
});

test('STAB01 • 2FA with cookie reload, account mismatch, logout and aggregate memory logs',async t=>{
  const dir=await temporary(t);
  const emails=['one@example.invalid','two@example.invalid'];
  const secret=randomBytes(48).toString('hex');
  const key=randomBytes(20);
  const bits=[...key].map(b=>b.toString(2).padStart(8,'0')).join('');
  const base32=bits.match(/.{5}/g).map(group=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(group,2)]).join('');
  await fs.writeFile(path.join(dir,'users.json'),JSON.stringify({
    [emails[0]]:{roles:['Owner'],finance2fa:{enabled:true,secret:base32}},
    [emails[1]]:{roles:['CEO']}
  }));
  const probe=net.createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{
    PATH:process.env.PATH,NODE_ENV:'test',PUBLIC_URL:origin,PORT:String(port),DATA_DIR:dir,
    HT_SANDBOX:'false',FINANCE_REQUIRE_2FA:'true',JWT_SECRET:secret,DATA_BACKEND:'local-json',
    HT_MEMORY_PROFILE:'1',GOOGLE_CLIENT_ID:'',DATABASE_URL:''
  }});
  let output='';
  const closed=once(child,'close');
  child.stdout.on('data',data=>{output+=data;});
  child.stderr.resume();
  async function stop(){
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await closed;
  }
  t.after(stop);
  for(let i=0;i<200&&!output.includes('Server running');i++){
    assert.equal(child.exitCode,null);
    await new Promise(resolve=>setTimeout(resolve,75));
  }
  assert.ok(output.includes('Server running'));
  const tokens=emails.map(sub=>jwt.sign({sub,scope:'access',ver:0},secret,{expiresIn:'5m'}));
  const call=(i,route,fin='',body)=>fetch(origin+route,{
    method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',
      cookie:'housetech_session='+tokens[i]+(fin?'; housetech_finance='+fin:'')},
    body:body?JSON.stringify(body):undefined,redirect:'error'
  });
  const status='/auth/2fa/status',verify='/auth/2fa/verify';
  assert.equal((await (await call(0,status)).json()).verified,false);
  assert.equal((await call(0,'/finance/docs')).status,401);
  assert.equal((await call(0,verify,'',{code:'invalid'})).status,403);
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const h=createHmac('sha1',key).update(counter).digest();
  const code=String((h.readUInt32BE(h[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
  const verified=await call(0,verify,'',{code});
  assert.equal(verified.status,200);
  const fin=(await verified.json()).finance_token;
  assert.ok(fin&&verified.headers.get('set-cookie').includes('housetech_finance='+fin));
  assert.equal((await (await call(0,status,fin)).json()).verified,true);
  assert.equal((await call(0,'/finance/docs',fin)).status,200);
  assert.equal((await (await call(1,status,fin)).json()).verified,false);
  assert.equal((await call(1,'/finance/docs',fin)).status,401);
  assert.equal((await call(0,'/auth/logout',fin,{})).status,200);
  assert.equal((await call(0,'/finance/docs',fin)).status,401);
  await stop();
  const logs=output.split('\n').filter(line=>line.startsWith('{"event":"ops_memory"')).map(JSON.parse);
  assert.ok(logs.length>=2);
  for(const log of logs){
    assert.ok(log.rss>0&&log.heapUsed>0&&log.heapTotal>=log.heapUsed);
    assert.deepEqual(Object.keys(log).sort(),['arrayBuffers','event','external','heapTotal','heapUsed','peakHeap','peakRss','rss','unit']);
  }
  t.diagnostic(JSON.stringify(logs.at(-1)));
});
