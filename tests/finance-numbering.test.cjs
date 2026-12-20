const issueFields=require('./legal-issue-fixture.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function taxProfile(){return {issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'};}
function item(id){return {id:'line-'+id, desc:'Delo', qty:1, price:10, discount:0, vat:22, taxCategory:'service'};}
function doc(id, extra={}){
 const row={...issueFields(extra.date||'2026-11-01'),id, type:'invoice', status:'Osnutek', no:'CLIENT-'+id, date:'2026-11-01', customer:{name:'Kupec',address:'Test'}, items:[item(id)], totals:{net:10, vat:2.2, gross:12.2}, taxProfile:taxProfile(), ...extra};
 if(row.type==='advance' && !row.paidDate){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  row.paidDate=row.date<=today?row.date:today;
 }
 return row;
}
async function boot(t, files={}){
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-num-')), secret='synthetic-fin-number-secret-123456789', port=await freePort();
 fs.writeFileSync(path.join(data,'users.json'), JSON.stringify({'owner@example.invalid':{roles:['Owner']}, worker:{name:'Worker', roles:['zaposlen']}, 'finance@example.invalid':{roles:['finance']}, 'books@example.invalid':{roles:['računovodja']}}));
 fs.writeFileSync(path.join(data,'projects.json'), JSON.stringify([{id:'p', name:'Projekt', objects:[]}]));
 for(const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(data, name), JSON.stringify(value));
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:root, env:{...process.env, PORT:String(port), DATA_DIR:data, DATA_BACKEND:'local-json', NODE_ENV:'test', RENDER:'false', JWT_SECRET:secret, FINANCE_REQUIRE_2FA:'false', HT_SANDBOX:'', V5_IMPORT_REFERENCE_CATALOG:'false', ONEDRIVE_CLIENT_ID:'', ONEDRIVE_CLIENT_SECRET:'', ONEDRIVE_REFRESH_TOKEN:'', ONEDRIVE_DRIVE_ID:'', DATABASE_URL:''}, stdio:['ignore','pipe','pipe']});
 let logs=''; child.stdout.on('data', chunk=>logs+=chunk); child.stderr.on('data', chunk=>logs+=chunk);
 t.after(async()=>{child.kill(); await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit', resolve)); fs.rmSync(data,{recursive:true, force:true});});
 await new Promise((resolve, reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)), 25000); child.stdout.on('data', chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer); resolve();}}); child.once('exit', code=>{clearTimeout(timer); reject(new Error('Server exited '+code+'\n'+logs));});});
 const token=jwt.sign({sub:'owner@example.invalid', scope:'access', ver:0}, secret, {expiresIn:'5m', algorithm:'HS256'});
 const headers={Authorization:'Bearer '+token, 'Content-Type':'application/json'};
 const base='http://127.0.0.1:'+port;
 async function put(body){const res=await fetch(base+'/finance/docs',{method:'PUT', headers, body:JSON.stringify(body)}); return {status:res.status, data:await res.json()};}
 function stored(name='finance_docs.json'){const file=path.join(data, name); return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;}
 return {data, base, headers, put, stored, secret};
}
test('official numbers are previewed without writing and assigned only when a draft is issued', {timeout:90000}, async t=>{
 const {data, base, headers, put, stored}=await boot(t);
 const settingsBefore=fs.existsSync(path.join(data,'finance_settings.json'))?fs.readFileSync(path.join(data,'finance_settings.json'),'utf8'):null;
 const docsBefore=fs.existsSync(path.join(data,'finance_docs.json'))?fs.readFileSync(path.join(data,'finance_docs.json'),'utf8'):null;
 const preview=await fetch(base+'/finance/next-number?type=invoice&year=2026',{headers});
 const first=await preview.json();
 assert.equal(preview.status, 200);
 assert.deepEqual(first, {no:'001/2026', seq:1, year:2026, type:'invoice', preview:true});
 const again=await (await fetch(base+'/finance/next-number?type=invoice&year=2026',{headers})).json();
 assert.deepEqual(again, first);
 assert.equal(fs.existsSync(path.join(data,'finance_settings.json'))?fs.readFileSync(path.join(data,'finance_settings.json'),'utf8'):null, settingsBefore);
 assert.equal(fs.existsSync(path.join(data,'finance_docs.json'))?fs.readFileSync(path.join(data,'finance_docs.json'),'utf8'):null, docsBefore);
 assert.equal((await (await fetch(base+'/finance/next-number?type=invoice&year=bad',{headers})).status), 400);
 assert.equal((await (await fetch(base+'/finance/next-number?type=advance&year=2026',{headers})).json()).no, 'A001/2026');
 assert.equal((await (await fetch(base+'/finance/next-number?type=proforma&year=2026',{headers})).json()).no, 'P001/2026');
 assert.equal((await (await fetch(base+'/finance/next-number?type=offer&year=2026',{headers})).json()).no, 'O001/2026');
 assert.equal((await (await fetch(base+'/finance/next-number?type=credit&year=2026',{headers})).json()).no, 'D001/2026');
 assert.equal((await (await fetch(base+'/finance/next-number?type=internal&year=2026',{headers})).json()).no, 'I001/2026');

 const draft=doc('d1', {no:'HACK-1'});
 assert.equal((await put([draft])).status, 200);
 assert.equal(stored().find(d=>d.id==='d1').no, '');
 const issued=await put([{...draft, status:'Izdano', no:'CLIENT-99'}]);
 assert.equal(issued.status, 200, JSON.stringify(issued.data));
 assert.equal(issued.data.find(d=>d.id==='d1').no, '001/2026');
 const prior=await put([stored().find(d=>d.id==='d1'), doc('old', {status:'Izdano', date:'2025-12-31', no:'IGNORE'})]);
 assert.equal(prior.status, 400, JSON.stringify(prior.data));
 assert.equal(prior.data.error,'LEGAL_BLOCKED');
 assert.equal(stored().some(d=>d.id==='old'),false);
 assert.equal((await (await fetch(base+'/finance/next-number?type=invoice&year=2025',{headers})).json()).no,'001/2025');
 const advance=await put([...stored(), doc('adv', {type:'advance', status:'Izdano', no:'NOT-A'})]);
 assert.equal(advance.status, 200, JSON.stringify(advance.data));
 assert.equal(advance.data.find(d=>d.id==='adv').no, 'A001/2026');
 assert.equal((await (await fetch(base+'/finance/next-number?type=invoice&year=2026',{headers})).json()).no, '002/2026');
 const pair=await put([...stored(), doc('n2', {status:'Izdano', no:'X'}), doc('n3', {status:'Izdano', no:'Y'})]);
 assert.equal(pair.status, 200, JSON.stringify(pair.data));
 assert.deepEqual(pair.data.filter(d=>d.id==='n2'||d.id==='n3').map(d=>d.no).sort(), ['002/2026','003/2026']);

 const current=stored();
 const [left, right]=await Promise.all([
  put([...current, doc('p1', {status:'Izdano', no:'SAME'})]),
  put([...current, doc('p2', {status:'Izdano', no:'SAME'})])
 ]);
 assert.deepEqual([left.status, right.status].sort(), [200, 400]);
 const afterParallel=stored();
 const numbers=afterParallel.filter(d=>d.no).map(d=>d.type+' '+d.no);
 assert.equal(new Set(numbers).size, numbers.length);
 const winner=afterParallel.find(d=>d.id==='p1'||d.id==='p2');
 assert.equal(winner.no, '004/2026');
 const otherId=winner.id==='p1'?'p2':'p1';
 const second=await put([...afterParallel, doc(otherId, {status:'Izdano', no:'SAME'})]);
 assert.equal(second.status, 200, JSON.stringify(second.data));
 assert.equal(second.data.find(d=>d.id===otherId).no, '005/2026');

 const changed=await put(stored().map(d=>d.id==='d1'?{...d, no:'009/2026'}:d));
 assert.equal(changed.status, 400);
 assert.equal(stored().find(d=>d.id==='d1').no, '001/2026');
 const external=doc('ext', {status:'Izdano', external:true, no:'001/2026', date:'2026-04-01'});
 const withExternal=await put([...stored(), external]);
 assert.equal(withExternal.status, 200, JSON.stringify(withExternal.data));
 assert.equal(withExternal.data.find(d=>d.id==='ext').no, '001/2026');
 const afterExternal=await put([...withExternal.data, doc('after-ext', {status:'Izdano', no:'001/2026'})]);
 assert.equal(afterExternal.status, 200, JSON.stringify(afterExternal.data));
 assert.equal(afterExternal.data.find(d=>d.id==='after-ext').no, '006/2026');
});
test('duplicate official numbers are rejected and OBR uses max plus one across gaps', {timeout:90000}, async t=>{
 const year=new Date().getFullYear();
 const duplicate={id:'a', type:'invoice', status:'Izdano', no:'001/2026', date:'2026-01-15', customer:{name:'Kupec'}, items:[item('a')], totals:{net:10, vat:2.2, gross:12.2}, taxProfile:taxProfile()};
 const {put, base, headers}=await boot(t, {
  'finance_docs.json':[duplicate, {...duplicate, id:'b'}],
  'finance_work_settlements.json':[
   {id:'s1', number:`OBR-${year}-0001`, title:'Prvi', from:'2026-01-01', to:'2026-01-31', totals:{}, createdAt:1},
   {id:'s3', number:`OBR-${year}-0003`, title:'Tretji', from:'2026-03-01', to:'2026-03-31', totals:{}, createdAt:2}
  ],
  'jobs.json':[{id:'j', projectId:'p', email:'worker', employee:'Worker', hours:8, ts:Date.parse(year+'-10-23T12:00:00Z'), dateISO:year+'-10-23', activity:'Delo'}],
  'finance_settings.json':{companyName:'HOUSETECH', payroll:{members:{worker:{hourlyRate:15}}}}
 });
 const dup=await put([duplicate, {...duplicate, id:'b'}]);
 assert.equal(dup.status, 409);
 assert.deepEqual(dup.data, {error:'DUPLICATE_NUMBER'});
 const created=await fetch(base+'/finance/work-settlements', {method:'POST', headers, body:JSON.stringify({kind:'people', from:`${year}-10-01`, to:`${year}-10-31`})});
 const body=await created.json();
 assert.equal(created.status, 201, JSON.stringify(body));
 assert.equal(body.number, `OBR-${year}-0004`);
});

test('a new calendar year restarts every document series at 001', {timeout:90000}, async t=>{
 const {put,base,headers}=await boot(t);
 const types=['invoice','advance','proforma','offer','credit','internal'];
 const prefix={invoice:'',advance:'A',proforma:'P',offer:'O',credit:'D',internal:'I'};
 let body=[];
 for(const year of [2026,2027]){
  for(const type of types){
   const id=type+'-'+year;
   const projected=await (await fetch(base+'/finance/next-number?type='+type+'&year='+year,{headers})).json();
   assert.equal(projected.no,prefix[type]+'001/'+year);
   const res=await put([...body, doc(id,{type,status:'Izdano',date:year+'-02-02',no:'X',...(type==='credit'?{referenceDocId:'invoice-2026',items:[{...item(id),price:5}]}:{})})]);
   if(year===2027&&!['internal','offer'].includes(type)){
     assert.equal(res.status,400,JSON.stringify(res.data));
     assert.equal(res.data.error,'LEGAL_BLOCKED');
     continue;
   }
   assert.equal(res.status,200,JSON.stringify(res.data));
   assert.equal(res.data.find(d=>d.id===id).no, prefix[type]+'001/'+year);
   body=res.data;
  }
 }
});
test('published reference rows leave the pending catalog review', {timeout:90000}, async t=>{
 const {base,headers}=await boot(t);
 const before=await (await fetch(base+'/finance/v5/workspace',{headers})).json();
 const row=(before.referenceReview||[])[0];
 assert.ok(row&&row.id, 'seed review is loaded');
 const published=await fetch(base+'/finance/v5/catalog/apply',{method:'POST',headers,body:JSON.stringify({confirmed:true,items:[{...row,selected:true}]})});
 const body=await published.json();
 assert.equal(published.status,200,JSON.stringify(body));
 assert.equal(body.referenceReview.some(item=>item.id===row.id), false);
 const after=await (await fetch(base+'/finance/v5/workspace',{headers})).json();
 assert.equal(after.referenceReview.some(item=>item.id===row.id), false);
 assert.ok(after.referenceReview.length<body.referenceReview.length+1);
});
test('pdf download name uses the document number and customer', {timeout:90000}, async t=>{
 const {base,headers,put}=await boot(t);
 const issued=await put([doc('pdf1',{status:'Izdano',no:'X',date:'2026-03-03',customer:{name:'Novak',address:'Test'}})]);
 assert.equal(issued.status,200,JSON.stringify(issued.data));
 const res=await fetch(base+'/finance/docs/pdf1/pdf',{headers:{Authorization:headers.Authorization}});
 const disposition=res.headers.get('content-disposition')||'';
 assert.equal(res.status,200,disposition);
 assert.match(disposition, /filename="001-2026-Novak\.pdf"/);
 assert.match(disposition, /filename\*=UTF-8''001-2026-Novak\.pdf/);
 assert.equal(disposition.includes('Racun_'), false);
 const bytes=Buffer.from(await res.arrayBuffer());
 assert.equal(bytes.subarray(0,4).toString(),'%PDF');
 assert.equal(bytes.includes(Buffer.from('OSNUTEK')), false);
});
test('FIN-P1i an edited predračun keeps lines, price, customer and predmet', {timeout:90000}, async t=>{
 const {base, headers}=await boot(t);
 const customers=await fetch(base+'/finance/customers',{method:'PUT', headers, body:JSON.stringify([
  {id:'c1', name:'Stara', address:'A 1', post:'1000 Ljubljana', country:'SI', vatStatus:'unverified'},
  {id:'c2', name:'Nova', address:'B 2', post:'2000 Maribor', country:'SI', vatStatus:'consumer'}
 ])});
 assert.equal(customers.status, 200);
 const line=(price, name)=>({id:'line-1', name, desc:name, qty:2, price, discount:0, vat:22, uom:'kos', taxCategory:'service'});
 const proforma=(extra)=>({id:'pf1', type:'proforma', status:'Izdano', no:'P001/2026', date:'2026-05-09', dueDate:'2026-06-09', customer:{id:'c1', name:'Stara', address:'A 1', post:'1000 Ljubljana'}, items:[line(10,'Stara postavka')], totals:{net:20, vat:4.4, gross:24.4}, notes:'star predmet', taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'}, ...extra});
 const created=await fetch(base+'/finance/docs',{method:'PUT', headers, body:JSON.stringify([proforma()])});
 assert.equal(created.status, 200, JSON.stringify(await created.clone().json()));
 const edited=proforma({customer:{id:'c2', name:'Nova', address:'B 2', post:'2000 Maribor'}, items:[line(12,'Nova postavka')], totals:{net:24, vat:5.28, gross:29.28}, notes:'nov predmet'});
 const saved=await fetch(base+'/finance/docs',{method:'PUT', headers, body:JSON.stringify([edited])});
 const body=await saved.json();
 assert.equal(saved.status, 200, JSON.stringify(body));
 const row=body.find(d=>d.id==='pf1');
 assert.equal(row.items[0].price, 12);
 assert.equal(row.items[0].name, 'Nova postavka');
 assert.equal(row.customer.name, 'Nova');
 assert.equal(row.notes, 'nov predmet');
 assert.equal(row.no, 'P001/2026');
 const reloaded=await (await fetch(base+'/finance/docs',{headers:{Authorization:headers.Authorization}})).json();
 const again=reloaded.find(d=>d.id==='pf1');
 assert.equal(again.items[0].price, 12);
 assert.equal(again.customer.name, 'Nova');
 assert.equal(again.notes, 'nov predmet');
});
test('a manual customer saves when the FURS check is unavailable', {timeout:90000}, async t=>{
 const {base, headers, data, secret}=await boot(t);
 const lookup=await fetch(base+'/finance/v5/customers/lookup',{method:'POST', headers, body:JSON.stringify({query:'12'})});
 const lookupBody=await lookup.json();
 assert.equal(lookup.status, 400);
 assert.match(lookupBody.error, /ročno|davčn|4 znake|3 znake/);
 const statusRes=await fetch(base+'/finance/v5/customers/register-status',{headers});
 assert.equal(statusRes.status, 200);
 assert.deepEqual(await statusRes.json(), {ready:false, updatedAt:null, count:0});
 const booksToken=jwt.sign({sub:'books@example.invalid', scope:'access', ver:0}, secret, {expiresIn:'5m', algorithm:'HS256'});
 const books=await fetch(base+'/finance/v5/customers/register-status',{headers:{Authorization:'Bearer '+booksToken}});
 assert.equal(books.status, 403);
 const financeJwt=jwt.sign({sub:'finance@example.invalid', scope:'access', ver:0}, secret, {expiresIn:'5m', algorithm:'HS256'});
 const financeStatus=await fetch(base+'/finance/v5/customers/register-status',{headers:{Authorization:'Bearer '+financeJwt}});
 assert.equal(financeStatus.status, 200);
 const saved=await fetch(base+'/finance/customers',{method:'PUT', headers, body:JSON.stringify([{id:'c1', name:'Ročna stranka', address:'Cesta 1', post:'1000 Ljubljana', vatId:'', country:'SI', vatStatus:'unverified', projectIds:[]}] )});
 const rows=await saved.json();
 assert.equal(saved.status, 200, JSON.stringify(rows));
 assert.equal(rows[0].name, 'Ročna stranka');
 assert.equal(rows[0].vatStatus, 'unverified');
 const disk=JSON.parse(fs.readFileSync(path.join(data,'finance_customers.json'),'utf8'));
 assert.equal(disk.find(row=>row.id==='c1').name, 'Ročna stranka');
 const projects=await (await fetch(base+'/projects',{headers:{Authorization:headers.Authorization}})).json();
 assert.ok(Array.isArray(projects));
});
