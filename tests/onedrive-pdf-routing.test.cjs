const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
function temporary(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pdf-routing-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('every generated document uses its selected folder; missing mappings stay pending and filenames cannot overwrite another document',async t=>{
 const dir=temporary(t),calls=[],drive={status:()=>({configured:true}),pdfDestination:async type=>({folderId:type,name:'Mapa '+type,driveId:'drive',itemId:'folder-'+type}),archive:async(file,options)=>{calls.push({file,options});assert.equal(fs.readFileSync(file.path).subarray(0,4).toString(),'%PDF');return {id:'remote-'+calls.length};}};
 const service=require('../server/finance-pdf').create({dataDir:dir,webDir:path.resolve('web'),drive});
 const record=type=>({id:crypto.randomUUID(),type,no:'001/2026',date:'2026-11-05',status:'Izdano',items:[{desc:'Delo',qty:2,uom:'h',price:10,discount:10,vat:22}],totals:{net:18,vat:3.96,gross:21.96}});
 for(const type of ['invoice','offer','proforma','advance','credit','internal']){const doc=record(type);await service.prepare('document',doc);assert.equal(doc.pdfArchive.status,'archived');assert.equal(doc.pdfArchive.folderId,type);assert.equal(calls.at(-1).options.destination.itemId,'folder-'+type);assert.ok(calls.at(-1).file.originalname.endsWith('.pdf'));}
 const same=record('invoice'),other=record('invoice');await service.prepare('document',same);await service.prepare('document',other);assert.notEqual(same.pdfArchive.filename,other.pdfArchive.filename);
 drive.pdfDestination=async()=>{throw Error('Izberi ciljno mapo.');};const missing=record('offer'),result=await service.prepare('document',missing);assert.equal(missing.pdfArchive.status,'pending');assert.match(missing.pdfArchive.error,/ciljno mapo/);assert.ok(fs.existsSync(result.file));assert.equal(calls.length,8);
});
test('linked PDF upload addresses the selected remote folder, deduplicates by destination and updates only the file index',async t=>{
 const dir=temporary(t),oldEnv={...process.env},oldFetch=global.fetch;t.after(()=>{process.env=oldEnv;global.fetch=oldFetch;});
 Object.assign(process.env,{ONEDRIVE_CLIENT_ID:'test',ONEDRIVE_CLIENT_SECRET:'test',ONEDRIVE_DRIVE_ID:'default-drive',ONEDRIVE_REFRESH_TOKEN:''});
 const calls=[];global.fetch=async(url,options)=>{if(url.includes('login.microsoftonline'))return {ok:true,json:async()=>({access_token:'test',expires_in:3600})};calls.push({url,options});return {ok:true,json:async()=>({id:'pdf-'+calls.length,eTag:'v1'})};};
 const drive=require('../server/v5-onedrive').create({dataDir:dir,writeJSON:(f,v)=>fs.writeFileSync(f,JSON.stringify(v))});
 const folders=[{id:'one',name:'Računi',purpose:'issued',files:[],remote:{driveId:'shared-drive',itemId:'chosen-folder'}},{id:'two',name:'Ponudbe',purpose:'archive',outputTypes:['offer'],files:[],remote:{driveId:'other-drive',itemId:'offers'}}];drive.setConnectedFolders(()=>folders,()=>{});
 const destination=await drive.pdfDestination('invoice');assert.equal(destination.itemId,'chosen-folder');
 fs.mkdirSync(path.join(dir,'uploads'));const file={path:path.join(dir,'uploads','generated.pdf'),originalname:'RAČUN 001.pdf',mimetype:'application/pdf',size:4};fs.writeFileSync(file.path,'%PDF');
 await drive.archive(file,{destination});await drive.archive(file,{destination});assert.equal(calls.length,1);assert.match(calls[0].url,/drives\/shared-drive\/items\/chosen-folder:/);assert.equal(calls[0].options.method,'PUT');assert.equal(calls[0].options.headers['Content-Type'],'application/pdf');assert.equal(folders[0].files.length,1);
 await drive.archive(file,{destination:await drive.pdfDestination('offer')});assert.equal(calls.length,2);assert.match(calls[1].url,/drives\/other-drive\/items\/offers:/);
 await assert.rejects(()=>drive.pdfDestination('credit'),/ciljna mapa/);folders.push({...folders[0],id:'duplicate'});await assert.rejects(()=>drive.pdfDestination('invoice'),/več map/);
});
test('OneDrive analysis deletes temporary originals immediately, also on analysis failure; preserves previously retained originals',async t=>{
 const dir=temporary(t),staged=path.join(dir,'inbound-files');fs.mkdirSync(staged);const oldName=crypto.randomUUID()+'.pdf',oldPath=path.join(staged,oldName);fs.writeFileSync(oldPath,'old');
 const receiptDir=path.join(dir,'uploads','finance-received');fs.mkdirSync(receiptDir,{recursive:true});const copiedName=crypto.randomUUID()+'.pdf',copiedPath=path.join(receiptDir,copiedName);fs.writeFileSync(copiedPath,'old copy');
 const rows=[{remote:{itemId:'remote'},sourceFile:'/uploads/finance-received/'+copiedName}];
 fs.writeFileSync(path.join(dir,'inbound-workspace.json'),JSON.stringify({folders:[{id:'f',purpose:'received',files:[{id:'remote',name:'invoice.pdf',driveId:'drive'},{id:'remote2',name:'invoice2.pdf',driveId:'drive'}]}],batches:[{id:'old',rows:[{localFile:oldPath,remote:{itemId:'remote'}}]}]}));
 let router,fail=false;const paths=[],c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{}},storage:{exclusive:fn=>fn()},writeJSON:(f,v)=>fs.writeFileSync(f,JSON.stringify(v)),drive:{download:async()=>Buffer.from('source PDF')},received:()=>rows,addReceived(){},catalog:()=>({items:[]}),analyzeIncoming:async f=>{assert.ok(paths.every(p=>!fs.existsSync(p)));paths.push(f.path);assert.ok(fs.existsSync(f.path));if(fail)throw Error('AI offline');return {supplier:'Supplier',no:'1',date:'2026-11-05',net:1,vatAmount:0,amount:1,items:[{name:'Delo',qty:1,uom:'h',price:1}]};}};
 require('../server/v5-inbound-routes')({use:(_,r)=>router=r},c);assert.equal(fs.readFileSync(oldPath,'utf8'),'old');assert.equal(fs.readFileSync(copiedPath,'utf8'),'old copy');assert.equal(rows[0].sourceFile,'/uploads/finance-received/'+copiedName);
 async function analyze(){let data;await router.stack.find(l=>l.route?.path==='/analyze').route.stack.at(-1).handle({body:{folderId:'f',fileIds:['remote','remote2']},user:{email:'owner'}},{status:()=>({json:d=>data=d}),json:d=>data=d});return data;}
 const batch=await analyze();assert.equal(batch.rows.length,2);assert.equal(fs.existsSync(paths[0]),false);assert.equal(batch.rows[0].localFile,undefined);assert.equal(batch.rows[0].remote.itemId,'remote');
 fail=true;const failed=await analyze();assert.match(failed.errors[0].error,/offline/);assert.ok(paths.every(p=>!fs.existsSync(p)));assert.deepEqual(fs.readdirSync(staged),[oldName]);assert.ok(!JSON.stringify(batch).includes('localFile'));
});
test('PDF destination changes persist and keep exactly one target per document type without downloading folder files',async t=>{
 const dir=temporary(t),file=path.join(dir,'inbound-workspace.json');fs.writeFileSync(file,JSON.stringify({folders:[{id:'a',link:'a',purpose:'issued',files:[]},{id:'b',link:'b',purpose:'archive',files:[]}],batches:[]}));let router;
 const c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{}},storage:{exclusive:fn=>fn()},writeJSON:(f,v)=>fs.writeFileSync(f,JSON.stringify(v)),drive:{resolveFolder:async link=>({driveId:'drive',itemId:link}),download:()=>assert.fail('Mapping must only resolve folder metadata')}};
 require('../server/v5-inbound-routes')({use:(_,r)=>router=r},c);
 async function change(id,types,roles=['Owner']){let status=200;const res={status:s=>(status=s,res),json:()=>res,sendStatus:s=>(status=s,res)};await router.stack.find(l=>l.route?.path==='/folders/:id/destinations').route.stack.at(-1).handle({params:{id},body:{types},user:{roles}},res);return status;}
 assert.equal(await change('b',['invoice','offer']),200);let saved=JSON.parse(fs.readFileSync(file));assert.deepEqual(saved.folders[0].outputTypes,[]);assert.deepEqual(saved.folders[1].outputTypes,['invoice','offer']);
 assert.equal(await change('a',['invoice']),200);saved=JSON.parse(fs.readFileSync(file));assert.deepEqual(saved.folders[1].outputTypes,['offer']);assert.equal(saved.folders[0].remote.itemId,'a');
 assert.equal(await change('a',['bad']),400);assert.equal(await change('a',['offer'],['finance']),403);
});
