const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),XLSX=require('@e965/xlsx');
const customers=require('../server/customer-import'),{candidateDays,objectScope,dueDate}=require('../server/planning-tools');
function excel(matrix){const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(matrix),'Stranke');return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});}
test('automatic plan dates use ten future workdays, skip weekends/known holidays and reject invalid explicit dates',()=>{
 const days=candidateDays([],Date.parse('2026-10-30T12:00Z'),[{date:'2026-11-02'}]);assert.equal(days.length,10);assert.equal(days[0],'2026-11-03');assert.ok(days.every(d=>![0,6].includes(new Date(d+'T12:00Z').getUTCDay())));
 assert.deepEqual(candidateDays(['2026-11-03','2026-11-02','2026-11-03']),['2026-11-02','2026-11-03']);assert.throws(()=>candidateDays(['2026-02-30']));assert.equal(dueDate(Date.parse('2026-11-02T12:00Z')),'2026-11-02');
});
test('plan object scope includes its project tasks and its own bound tasks but never other objects/plans/projects',()=>{
 const scope={projectId:'p',objectId:'a',planId:'plan'};
 assert.equal(objectScope({projectId:'p',objectId:'a'},scope),true);assert.equal(objectScope({projectId:'p'},scope),true);
 for(const todo of [{projectId:'q',objectId:'a'},{projectId:'p',objectId:'b'},{projectId:'p',objectId:'a',planId:'other'}])assert.equal(objectScope(todo,scope),false);
 assert.equal(objectScope({projectId:'p',objectId:'a',planId:'plan'},scope),true);
});
test('Excel customers preserve source data, leading postal zeros and unverified VAT; duplicates are suggestions, never overwrites',async t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'customer-import-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'clients.xlsx');
 fs.writeFileSync(file,excel([['Naziv','Davčna številka','Naslov','Pošta','Email','Telefon'],['Žiga d.o.o.','SI12345678','Ulica 1','0100 Ljubljana','INFO@EXAMPLE.SI','040 123 456'],['Žiga d.o.o.','12345678','Ulica 1','0100 Ljubljana','INFO@EXAMPLE.SI','040 123 456']]));
 const result=await customers.extract({path:file});assert.equal(result.rows.length,2);const rows=customers.preview(result.rows,[]);assert.equal(rows[0].email,'info@example.si');assert.equal(rows[0].post,'0100 Ljubljana');assert.equal(rows[0].vatStatus,'unverified');assert.equal(rows[0].selected,false);assert.equal(rows[1].duplicate,true);assert.equal(customers.preview(result.rows,[{id:'existing',name:'Old name',vatId:'12345678'}])[0].existingId,'existing');
});
test('OneDrive shared links use Graph, traverse pages/subfolders and reject credential-bearing pagination off Graph',async t=>{
 const old=global.fetch,oldEnv={...process.env};t.after(()=>{global.fetch=old;process.env=oldEnv;});process.env.ONEDRIVE_CLIENT_ID='test';process.env.ONEDRIVE_CLIENT_SECRET='test';
 const calls=[];global.fetch=async(url,opts)=>{calls.push({url,opts});const body=url.includes('/shares/')?{id:'root',folder:{},name:'Invoices',parentReference:{driveId:'drive'}}:url.includes('page=2')?{value:[{id:'b',name:'B.xlsx',file:{},size:5}]}:{value:[{id:'a',name:'A.pdf',file:{},size:5}],'@odata.nextLink':'https://graph.microsoft.com/v1.0/drives/drive/items/root/children?page=2'};return {ok:true,json:async()=>body};};
 const drive=require('../server/onedrive-inbound')(async()=> 'test-token');const result=await drive.listSharedFolder('https://1drv.ms/f/test');assert.equal(result.files.length,2);assert.ok(calls[0].url.includes('u!'));assert.equal(calls[0].opts.headers.Authorization,'Bearer test-token');await assert.rejects(()=>drive.listSharedFolder('https://evil.example/folder'),/OneDrive/);
 global.fetch=async(url)=>({ok:true,json:async()=>url.includes('/shares/')?{id:'root',folder:{},parentReference:{driveId:'drive'}}:{value:[],'@odata.nextLink':'https://evil.example/token-steal'}});await assert.rejects(()=>drive.listSharedFolder('https://1drv.ms/f/test'),/Graph/);
 await assert.rejects(()=>drive.download({size:30*1024*1024}),/25 MB/);
});
test('inbound received/customer batches require confirmation, preserve remote receipt references without local copies and skip repeat imports',async t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'inbound-route-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let router;const received=[],clients=[],published=[];
 const files=[{id:'pdf',name:'invoice.pdf',driveId:'drive',size:10},{id:'xlsx',name:'clients.xlsx',driveId:'drive',size:100}];
 const context={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{}},storage:{exclusive:fn=>fn()},writeJSON:(file,value)=>fs.writeFileSync(file,JSON.stringify(value)),drive:{listSharedFolder:async()=>({name:'Folder',files}),download:async f=>f.id==='pdf'?Buffer.from('synthetic receipt'):excel([['Naziv','Davčna številka'],['Nov kupec','SI12345678']])},received:()=>received,customers:()=>clients,addReceived:rows=>received.push(...rows),addCustomers:rows=>clients.push(...rows),catalog:()=>({items:[]}),analyzeIncoming:async()=>({supplier:'Dobavitelj',vatId:'SI87654321',no:'R-001',date:'2026-10-31',amount:122,net:100,vatAmount:22,items:[{name:'Kabel',qty:2,uom:'m',price:5,kind:'MATERIAL'}]}),applyCatalog:rows=>{published.push(...rows);return {published:rows.length};}};
 require('../server/v5-inbound-routes')({use:(route,r)=>router=r},context);
 async function call(route,body={},params={}){let status=200,data;const res={status:s=>{status=s;return res;},json:d=>{data=d;return res;},sendStatus:s=>{status=s;return res;}};const layer=router.stack.find(l=>l.route?.path===route&&l.route.methods.post);await layer.route.stack.at(-1).handle({body,params,user:{email:'owner',roles:['Owner']}},res);return {status,data};}
 const folder=await call('/folders',{link:'https://1drv.ms/f/test',purpose:'received'});assert.equal(folder.status,200);
 let batch=(await call('/analyze',{folderId:folder.data.id,fileIds:['pdf'],useAI:false})).data;assert.equal(batch.rows.length,1);assert.equal(batch.rows[0].localFile,undefined);assert.equal(received.length,0);
 const cost=JSON.parse(fs.readFileSync(path.join(dir,'inbound-workspace.json'),'utf8')).batches.find(b=>b.id===batch.relatedBatchId);assert.equal(cost.rows[0].sourcePrice,5);assert.equal(cost.rows[0].proposedPrice,null);assert.equal((await call('/apply',{batchId:cost.id,selectedIds:[cost.rows[0].id],confirmed:true})).status,400);assert.equal(published.length,0);assert.equal((await call('/apply',{batchId:cost.id,selectedIds:[cost.rows[0].id],edits:{[cost.rows[0].id]:{proposedPrice:10}},confirmed:true})).status,200);assert.equal(published[0].proposedPrice,10);
 const input={batchId:batch.id,selectedIds:[batch.rows[0].id]};assert.equal((await call('/apply',input)).status,400);assert.equal(received.length,0);
 let applied=await call('/apply',{...input,confirmed:true});assert.equal(applied.data.added,1);assert.equal(received[0].status,'Za pregled');assert.equal(received[0].sourceFile,'');assert.equal(received[0].remote.itemId,'pdf');assert.equal(fs.readdirSync(path.join(dir,'inbound-files')).length,0);assert.equal(received[0].no,'R-001');
 batch=(await call('/analyze',{folderId:folder.data.id,fileIds:['pdf'],useAI:false})).data;assert.equal(batch.rows[0].duplicate,true);applied=await call('/apply',{batchId:batch.id,selectedIds:[batch.rows[0].id],confirmed:true});assert.equal(applied.data.skipped,1);assert.equal(received.length,1);
 const folder2=await call('/folders',{link:'https://1drv.ms/f/clients',purpose:'customers'});batch=(await call('/analyze',{folderId:folder2.data.id,fileIds:['xlsx'],useAI:false})).data;
 applied=await call('/apply',{batchId:batch.id,selectedIds:[batch.rows[0].id],confirmed:true});assert.equal(applied.data.added,1);assert.equal(clients[0].vatStatus,'unverified');assert.equal(clients[0].name,'Nov kupec');
});
