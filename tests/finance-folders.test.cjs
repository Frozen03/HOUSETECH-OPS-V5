const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {classify}=require('../server/folder-purpose');
test('folder AI accepts confident known purposes and asks on ambiguity, unavailable AI or failure',async()=>{
 const folder={name:'Finance',files:[{path:'2026/racun.pdf'}]};
 const ai=result=>({status:()=>({configured:true}),json:async()=>result});
 assert.equal((await classify(folder,ai({purpose:'issued',confidence:0.96}))).purpose,'issued');
 for(const result of [{purpose:'received',confidence:0.6},{purpose:'invalid',confidence:1},{purpose:'unknown',question:'Prejeti ali izdani?'}])assert.equal((await classify(folder,ai(result))).purpose,'unknown');
 assert.equal((await classify(folder,{status:()=>({configured:false})})).source,'question');
 assert.equal((await classify(folder,{status:()=>({configured:true}),json:async()=>{throw Error('offline');}})).purpose,'unknown');
});
test('OneDrive paths encode segments, index every file type and do not download content',async t=>{
 const original=global.fetch;t.after(()=>global.fetch=original);const calls=[];
 global.fetch=async url=>{calls.push(url);return {ok:true,json:async()=>url.includes('/root:/')?{id:'folder',name:'Računi',folder:{},parentReference:{driveId:'d'}}:{value:[{id:'a',name:'notes.docx',file:{}},{id:'b',name:'photo.jpg',file:{}},{id:'c',name:'invoice.pdf',file:{}}]}};};
 const drive=require('../server/onedrive-inbound')(async()=> 'token',()=> 'd');
 const result=await drive.listSharedFolder('Finance/Računi 2026');assert.equal(result.files.length,3);assert.match(calls[0],/Finance\/Ra%C4%8Duni%202026$/);assert.ok(calls.every(u=>!u.endsWith('/content')));
 await assert.rejects(()=>drive.listSharedFolder('../secret'),/pot mape/);
});
test('folder answers and stable IDs survive reconnection, scanning and process restart; unknown folders cannot be analyzed',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'finance-folders-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let router;
 const c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{}},storage:{exclusive:fn=>fn()},writeJSON:(p,v)=>fs.writeFileSync(p,JSON.stringify(v)),drive:{listSharedFolder:async()=>({name:'Folder',files:[{id:'file',name:'test.pdf'}]})}};
 const mount=()=>require('../server/v5-inbound-routes')({use:(_,r)=>router=r},c);mount();
 async function call(route,body={},params={},roles=['Owner']){let status=200,data;const res={status:s=>(status=s,res),json:d=>(data=d,res),sendStatus:s=>(status=s,res)};await router.stack.find(l=>l.route?.path===route).route.stack.at(-1).handle({body,params,user:{roles,email:'owner'}},res);return {status,data};}
 const first=(await call('/folders',{link:'Finance',purpose:'archive'})).data;
 assert.equal((await call('/folders/:id/purpose',{purpose:'issued'},{id:first.id},['finance'])).status,403);
 await call('/folders/:id/purpose',{purpose:'issued'},{id:first.id});mount();
 const second=(await call('/folders',{link:'Finance',purpose:'auto',name:'Moji računi'})).data;
 assert.equal(second.id,first.id);assert.equal(second.purpose,'issued');assert.equal(second.purposeSource,'user');
 assert.equal((await call('/folders/:id/scan',{}, {id:first.id})).data.purpose,'issued');
 await call('/folders/:id/purpose',{purpose:'nope'},{id:first.id});
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'inbound-workspace.json')));assert.equal(saved.folders.length,1);assert.equal(saved.folders[0].purpose,'issued');
 saved.folders[0].purpose='unknown';fs.writeFileSync(path.join(dir,'inbound-workspace.json'),JSON.stringify(saved));mount();
 assert.equal((await call('/analyze',{folderId:first.id,fileIds:['file']})).status,400);
});
test('issued invoice analysis creates reviewable catalog suggestions and never received invoices',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'finance-issued-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let router;
 const XLSX=require('@e965/xlsx'),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Naziv','EM','Količina','Cena'],['Kabel','m',10,2]]),'Račun');
 const c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{}},storage:{exclusive:fn=>fn()},writeJSON:(p,v)=>fs.writeFileSync(p,JSON.stringify(v)),drive:{listSharedFolder:async()=>({name:'Izdani',files:[{id:'file',name:'racun.xlsx',path:'racun.xlsx'}]}),download:async()=>XLSX.write(wb,{type:'buffer',bookType:'xlsx'})},catalog:()=>({items:[]}),analyzeIncoming:()=>assert.fail('Issued invoices must not become received invoices')};
 require('../server/v5-inbound-routes')({use:(_,r)=>router=r},c);
 async function call(route,body){let data,status=200;const res={status:s=>(status=s,res),json:d=>(data=d,res)};await router.stack.find(l=>l.route?.path===route).route.stack.at(-1).handle({body,user:{roles:['Owner'],email:'owner'}},res);assert.equal(status,200,JSON.stringify(data));return data;}
 const folder=await call('/folders',{link:'Finance/Izdani',purpose:'issued'}),batch=await call('/analyze',{folderId:folder.id,fileIds:['file'],useAI:false});
 assert.equal(batch.purpose,'catalog');assert.equal(batch.rows.length,1);assert.equal(batch.rows[0].name,'Kabel');assert.equal(batch.rows[0].selected,false);assert.equal(folder.purpose,'issued');
});
