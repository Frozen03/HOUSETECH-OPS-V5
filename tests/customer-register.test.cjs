'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {deflateRawSync,crc32}=require('node:zlib');
const {create,parse,viesEndpoint}=require('../server/customer-register');

const poLine=({tax,name,address='Ulica 1',scope='',star='*'})=>scope.padEnd(2)+String(star).padEnd(2)+tax+''.padEnd(30)+name.padEnd(101)+address.padEnd(114);
const dejLine=({tax,name,address='Cesta 2'})=>tax+''.padEnd(19)+name.padEnd(281)+address.padEnd(114);
const foLine=({tax,name,address='Cesta 2',scope=''})=>scope.padEnd(2)+tax+name.padEnd(62)+address.padEnd(110);
function zip(text,{method=8,corrupt=false}={}){
 const raw=Buffer.from(text),body=method===8?deflateRawSync(raw):raw,name=Buffer.from('seznam.txt');
 const crc=(crc32(raw)+(corrupt?1:0))>>>0;
 const local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(method,8);
 local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(name.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(method,10);
 central.writeUInt32LE(crc,16);central.writeUInt32LE(body.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(name.length,28);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(local.length+name.length+body.length,16);
 return Buffer.concat([local,name,body,central,name,end]);
}
const zipBody=(text,opts)=>({ok:true,body:(async function*(){const buffer=zip(text,opts);for(let i=0;i<buffer.length;i+=11)yield buffer.subarray(i,i+11);})()});
const lines=items=>items.length?items.join('\r\n')+'\r\n':'';
function fixture(t, data={}, options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-furs-data-')),calls=[];
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const fetchImpl=async(url,args)=>{
  const key=String(url).match(/_(PO|DEJ|FO)\.zip$/)?.[1];
  calls.push(key||'VIES');assert.ok(args.signal);
  if(!key)return options.vies?{ok:true,json:async()=>options.vies}:{ok:false};
  if(options.fail?.includes(key))return {ok:false};
  return zipBody(lines(data[key]||[]),{method:options.method??8,corrupt:options.corrupt===key});
 };
 return {dir,calls,register:create(dir,{fetch:fetchImpl,timeout:options.timeout||5000})};
}
test('no startup download, registry index or saved lookup data; FURS reads only when asked',async t=>{
 const {dir,calls,register}=fixture(t,{PO:[poLine({tax:'10000001',name:'Tem Čatež d.o.o.'})]});
 // A leftover index from an older deployment is ignored, never parsed or migrated.
 fs.mkdirSync(path.join(dir,'public-register-cache'));
 fs.writeFileSync(path.join(dir,'public-register-cache','furs-index.ndjson'),'not a safe index');
 assert.deepEqual(register.status(),{ready:false,updatedAt:null,count:0});
 await new Promise(resolve=>setTimeout(resolve,30));
 assert.deepEqual(calls,[]);
 const first=await register.lookup('SI10000001');
 assert.equal(first.candidates[0].name,'Tem Čatež d.o.o.');
 assert.equal(first.candidates[0].vatStatus,'regular-si');
 assert.deepEqual(calls,['PO']);
 assert.equal(first.cached,false);
 const second=await register.lookup('10000001');
 assert.equal(second.cached,false);
 assert.deepEqual(calls,['PO','PO']);
 assert.equal(fs.existsSync(path.join(dir,'vat-lookup-cache.json')),false);
 assert.equal(fs.readFileSync(path.join(dir,'public-register-cache','furs-index.ndjson'),'utf8'),'not a safe index');
});
test('name and partial tax searches rank and cap results; preserve actual VAT distinctions',async t=>{
 const data={PO:[
  poLine({tax:'10000001',name:'Tem Čatež d.o.o.'}),
  poLine({tax:'10000002',name:'Tem Čatež Elektrika d.o.o.'}),
  poLine({tax:'10000003',name:'Elektro Tem d.d.',scope:'P'}),
  poLine({tax:'10000004',name:'Tem Market s.p.',star:''}),
  poLine({tax:'10000005',name:'Hišna Elektrika d.o.o.'}),
  poLine({tax:'10000006',name:'Čatež Tem k.d.'}),
  ...Array.from({length:5000},(_,i)=>poLine({tax:String(30000000+i),name:'Beta '+String(i).padStart(4,'0')+' d.o.o.'}))
 ]};
 const {register,calls}=fixture(t,data);
 assert.equal(parse(data.PO[2],'PO').vatStatus,'atypical');
 const ranked=await register.lookup('Tem Čatež');
 assert.deepEqual(ranked.candidates.map(r=>r.taxId),['10000001','10000002','10000006','10000003','10000004']);
 assert.deepEqual(calls,['PO','DEJ','FO']);
 assert.equal((await register.lookup('Čatež Tem')).candidates[0].taxId,'10000006');
 const capped=await register.lookup('Beta');
 assert.equal(capped.candidates.length,12);
 assert.match(capped.candidates.at(-1).name,/Beta 0011/);
 const prefix=await register.lookup('100000');
 assert.equal(prefix.candidates.at(-1).taxId,'10000004');
 assert.equal(prefix.candidates.length,6);
});
test('sole trader retains DEJ name and FO VAT status; failed FO leaves status unverified',async t=>{
 const data={DEJ:[dejLine({tax:'77777771',name:'Obrtnik Janez s.p.',address:'Trg 3'})],FO:[foLine({tax:'77777771',name:'JANEZ NOVAK',address:'Druga 9'})]};
 const {register}=fixture(t,data);
 const result=await register.lookup('77777771');
 assert.equal(result.candidates[0].name,'Obrtnik Janez s.p.');
 assert.equal(result.candidates[0].address,'Trg 3');
 assert.equal(result.candidates[0].vatStatus,'regular-si');
 const unavailable=fixture(t,data,{fail:['FO']});
 const partial=await unavailable.register.lookup('Obrtnik');
 assert.equal(partial.candidates[0].vatStatus,'unverified');
 assert.equal(partial.candidates[0].needsVatReview,true);
 assert.match(partial.note,/nepopolni/);
});
test('VIES fallback is on demand and does not infer a domestic VAT rank',async t=>{
 const {register,calls}=fixture(t,{}, {fail:['PO','DEJ','FO'],vies:{valid:true,name:'TEM D.O.O.',address:'Cesta 1\n1000 Ljubljana'}});
 const result=await register.lookup('12345678');
 assert.equal(result.source,'VIES');
 assert.equal(result.endpoint,viesEndpoint);
 assert.equal(result.candidates[0].vatStatus,'unverified');
 assert.equal(result.candidates[0].vatEvidence.valid,true);
 assert.equal(result.candidates[0].name,'TEM D.O.O.');
 assert.deepEqual(calls,['PO','DEJ','FO','VIES']);
 const bad=fixture(t,{}, {fail:['PO','DEJ','FO'],vies:{valid:false,name:'---'}});
 assert.deepEqual((await bad.register.lookup('12345678')).candidates,[]);
});
test('invalid input and incomplete or corrupt archive do not publish incorrect results',async t=>{
 const {register,calls}=fixture(t,{PO:[poLine({tax:'10000001',name:'Tem Čatež d.o.o.'})]}, {corrupt:'PO'});
 await assert.rejects(register.lookup('12'),/davčn|3 znake/);
 assert.equal(calls.length,0);
 const result=await register.lookup('Tem Čatež');
 assert.deepEqual(result.candidates,[]);
 assert.match(result.note,/dosegljiv/);
});
test('supports uncompressed ZIP and deletes temporary archives after lookup',async t=>{
 const before=new Set(fs.readdirSync(os.tmpdir()).filter(x=>x.startsWith('ht-furs-query-')));
 const {register}=fixture(t,{PO:[poLine({tax:'10000001',name:'Tem Čatež d.o.o.'})]},{method:0});
 assert.equal((await register.lookup('10000001')).candidates[0].taxId,'10000001');
 assert.deepEqual(fs.readdirSync(os.tmpdir()).filter(x=>x.startsWith('ht-furs-query-')&&!before.has(x)),[]);
});
test('only one lookup runs at once; cancellation removes temporary data and releases the slot',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-furs-data-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let entered,enteredRequest=new Promise(resolve=>{entered=resolve;}),mode='slow';
 const register=create(dir,{timeout:5000,fetch:async(url,{signal})=>{
  if(mode==='fast')return zipBody(poLine({tax:'10000001',name:'Tem Čatež d.o.o.'})+'\n');
  entered();
  return await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 }});
 const controller=new AbortController();
 const first=register.lookup('Tem',{signal:controller.signal});
 await enteredRequest;
 const busy=await register.lookup('Beta');assert.match(busy.note,/še v teku/);
 controller.abort();
 assert.match((await first).note,/prekinjeno/);
 mode='fast';
 assert.equal((await register.lookup('10000001')).candidates[0].name,'Tem Čatež d.o.o.');
 assert.deepEqual(fs.readdirSync(dir),[]);
});
test('finance UI performs explicit on-demand searches, cancels and allows sufficient time',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../web/finance.js'),'utf8');
 const start=src.indexOf('const search=async'),end=src.indexOf('const holder=',start);
 const search=src.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.doesNotMatch(search,/innerHTML|queueLookup|setTimeout/);
 assert.match(search,/replaceChildren|createElement\('option'\)|textContent/);
 assert.match(search,/timeout:85000/);
 assert.match(search,/signal:lookupAbort\.signal/);
 assert.match(search,/mRegisterSearch'\)\.onclick=search/);
 assert.match(search,/stopLookup\(\);return saveClick\.call/);
 const routes=fs.readFileSync(path.join(__dirname,'../server/v5-routes.js'),'utf8');
 assert.doesNotMatch(routes,/register\.start\(/);
 assert.match(routes,/register\.lookup\(req\.body\?\.query,\{signal:controller\.signal\}\)/);
 assert.match(routes,/\/customers\/register-status/);
 assert.match(routes,/\['Owner','CEO','finance'\]/);
});
