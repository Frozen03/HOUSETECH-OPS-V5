const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),express=require('express');
const documents=require('./v5-documents'),customers=require('./customer-import'),ai=require('./v5-ai'),{validDate}=require('./journal-date');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const invoiceKey=row=>[row.vatId?String(row.vatId).replace(/\s/g,'').replace(/^si/i,'').toLowerCase():String(row.supplier||'').replace(/[^a-z0-9čšž]/gi,'').toLowerCase(),String(row.no||'').replace(/\s/g,'').toLowerCase(),row.date].join('|');
const folderPurpose=require('./folder-purpose');
module.exports=function(app,c){
 const router=express.Router(),file=path.join(c.dataDir,'inbound-workspace.json'),dir=path.join(c.dataDir,'inbound-files');fs.mkdirSync(dir,{recursive:true});
 const space=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{folders:[],batches:[]};space.folders||=[];space.batches||=[];
 const save=()=>c.writeJSON(file,space),wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(400).json({error:e.message});}};
 c.drive?.setConnectedFolders?.(()=>space.folders,save);
 // Retire older durable caches of OneDrive originals; keep extracted data and remote identities.
 let migrated=false;
 for(const b of space.batches)for(const row of b.rows||[])if(row.localFile){delete row.localFile;migrated=true;}
 for(const name of fs.readdirSync(dir))if(/^[-a-f0-9]{36}\.(pdf|xlsx|xls|csv)$/i.test(name)){const target=path.join(dir,name);if(fs.lstatSync(target).isFile())fs.unlinkSync(target);}
 let receivedChanged=false;
 for(const row of c.received?.()||[])if(row.remote?.itemId&&/^\/uploads\/finance-received\/[-a-f0-9]{36}\.(pdf|xlsx|xls|csv)$/i.test(row.sourceFile||'')){
  const target=path.join(c.dataDir,row.sourceFile.slice(1));if(fs.existsSync(target)&&fs.lstatSync(target).isFile())fs.unlinkSync(target);
  row.sourceFile='';receivedChanged=true;
 }
 if(receivedChanged)c.addReceived([]);if(migrated)save();
 function cleanupStaged(files){for(const f of files){const target=path.resolve(f);if(!target.startsWith(path.resolve(dir)+path.sep)||!/^[-a-f0-9]{36}\.(pdf|xlsx|xls|csv)$/i.test(path.basename(target)))continue;try{if(fs.lstatSync(target).isFile()&&!space.batches.some(b=>b.rows.some(r=>!r.applied&&r.localFile===target)))fs.unlinkSync(target);}catch{}}}
 const publicBatch=b=>({id:b.id,purpose:b.purpose,relatedBatchId:b.relatedBatchId,createdAt:b.createdAt,errors:b.errors,rows:b.rows.map(({localFile,...r})=>r)});
 router.use(c.auth,c.finance);
 router.get('/workspace',(req,res)=>res.json({folders:space.folders,batches:space.batches.map(b=>({id:b.id,purpose:b.purpose,createdAt:b.createdAt,count:b.rows.length,remaining:b.rows.filter(r=>!r.applied&&!r.duplicate).length}))}));
 router.get('/batches/:id',(req,res)=>{const b=space.batches.find(b=>b.id===req.params.id);if(!b)return res.sendStatus(404);res.json(publicBatch(b));});
 router.post('/folders',wrap(async(req,res)=>{
  if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);
  const purpose=String(req.body.purpose||'auto');if(purpose!=='auto'&&!folderPurpose.purposes.includes(purpose))throw new Error('Izberi namen mape.');
  const link=String(req.body.link||'').trim(),listing=await c.drive.listSharedFolder(link),old=space.folders.find(f=>f.link===link),name=String(req.body.name||listing.name).slice(0,200);
  const decision=purpose!=='auto'?{purpose,source:'user',question:''}:old&&(!old.purposeSource||old.purposeSource==='user')&&folderPurpose.purposes.includes(old.purpose)?{purpose:old.purpose,source:'user',question:''}:await folderPurpose.classify({name,files:listing.files},ai);
  const row={id:old?.id||crypto.randomUUID(),name,link,purpose:decision.purpose,purposeSource:decision.source,question:decision.question,outputTypes:old?.outputTypes,remote:listing.remote,files:listing.files,truncated:listing.truncated,lastScan:Date.now()};
  await c.storage.exclusive(()=>{const index=space.folders.findIndex(f=>f.link===link);if(index>=0)space.folders[index]=row;else space.folders.push(row);save();});res.json(row);
 }));
 router.post('/folders/:id/destinations',wrap(async(req,res)=>{
  if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);
  const folder=space.folders.find(f=>f.id===req.params.id);if(!folder)throw new Error('Mapa ne obstaja.');
  const types=req.body.types;if(!Array.isArray(types)||types.some(t=>!['invoice','offer','proforma','advance','credit','internal'].includes(t)))throw new Error('Izberi veljavne vrste PDF dokumentov.');
  const remote=await c.drive.resolveFolder(folder.link);
  await c.storage.exclusive(()=>{
   for(const f of space.folders)if(f.id!==folder.id){const previous=f.outputTypes??(f.purpose==='issued'?['invoice']:[]);f.outputTypes=previous.filter(t=>!types.includes(t));}
   folder.outputTypes=[...new Set(types)];folder.remote=remote;save();
  });res.json(folder);
 }));
 router.post('/folders/:id/purpose',wrap(async(req,res)=>{
  if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);
  const folder=space.folders.find(f=>f.id===req.params.id);if(!folder)throw new Error('Mapa ne obstaja.');
  if(!folderPurpose.purposes.includes(req.body.purpose))throw new Error('Izberi namen mape.');
  await c.storage.exclusive(()=>{folder.purpose=req.body.purpose;folder.purposeSource='user';folder.question='';save();});res.json(folder);
 }));
 router.post('/folders/:id/scan',wrap(async(req,res)=>{const folder=space.folders.find(f=>f.id===req.params.id);if(!folder)throw new Error('Mapa ne obstaja.');const listing=await c.drive.listSharedFolder(folder.link);await c.storage.exclusive(()=>{folder.files=listing.files;folder.remote=listing.remote;folder.truncated=listing.truncated;folder.lastScan=Date.now();save();});res.json(folder);}));
 async function stage(files,purpose,useAI,email){
  const rows=[],errors=[],purchaseLines=[];for(const f of files){try{
   if(f.load)await f.load();
   const digest=hash(fs.readFileSync(f.path));
   if(purpose==='customers'){
    const extracted=await customers.extract(f,{useAI,ai});errors.push(...extracted.errors.map(error=>({file:f.originalname,error})));
    rows.push(...customers.preview(extracted.rows,c.customers()).map(r=>({...r,sourceFile:f.originalname})));
   }else if(purpose==='received'){
    const {items:parsedItems,...data}=await c.analyzeIncoming(f,useAI),duplicate=c.received().some(r=>r.importHash===digest||(data.no&&data.date&&invoiceKey(r)===invoiceKey(data)));
    let lines=Array.isArray(parsedItems)?parsedItems:[];if(!lines.length)try{lines=await documents.extract(f);}catch{}
    purchaseLines.push(...lines.filter(r=>String(r.name||'').trim()).map(r=>({...r,sourceFile:f.originalname,referenceCatalog:false})));
    rows.push({...data,id:crypto.randomUUID(),sourceFile:f.originalname,importHash:digest,remote:f.remote||null,duplicate,selected:false,status:'Za pregled',note:duplicate?'Račun že obstaja.':'Preveri dobavitelja, številko, datum in skupni znesek.'});
   }else{
    let lines=await documents.extract(f);
    if(!lines.length&&useAI){const text=await require('./import-core').documentText(f);if(!text.trim())throw new Error('Skeniran dokument potrebuje OCR.');const result=await ai.json('Iz dokumenta preberi dejanske postavke. Vrni {items:[{name,description,qty,uom,price,kind:"MATERIAL"|"STORITVE"}]}. price je enotna cena pred popustom. Manjkajoče cene vrni null. Ne izmišljaj postavk.',{text:text.slice(0,100000)});if(!Array.isArray(result.items))throw new Error('Ni veljavnih postavk.');lines=result.items.map(r=>({...r,sourceFile:f.originalname,referenceCatalog:false}));}
    if(!lines.length)throw new Error('Ni razpoznavnega popisa.');
    rows.push(...documents.catalogProposal(lines,c.catalog().items).map(r=>({...r,sourceFile:f.originalname,selected:false})));
   }
  }catch(e){errors.push({file:f.originalname,error:e.message});if(/omejitev AI/.test(e.message)){errors.push({file:'Preostale datoteke',error:'Dosežena omejitev AI. Preostale datoteke preglej po obnovitvi kvote.'});break;}}finally{if(f.remote)try{fs.unlinkSync(f.path);}catch{}}}
  if(rows.length>5000||purchaseLines.length>5000)throw new Error('Razdeli uvoz na manj kot 5.000 postavk.');
  const batch={id:crypto.randomUUID(),purpose,rows,errors,createdAt:Date.now(),by:email};
  const related=purchaseLines.length?{id:crypto.randomUUID(),purpose:'catalog',rows:documents.catalogProposal(purchaseLines,c.catalog().items).map(r=>({...r,sourcePrice:r.proposedPrice,proposedPrice:null,selected:false,sourceType:'purchase-cost',note:'Nabavna cena '+(r.price??'ni znana')+' EUR. Pred objavo vnesi svojo prodajno ceno.'})),errors:[],createdAt:Date.now(),by:email}:null;
  if(related)batch.relatedBatchId=related.id;
  await c.storage.exclusive(()=>{space.batches.push(batch);if(related)space.batches.push(related);save();});if(purpose!=='received')cleanupStaged(files.map(f=>f.path));return publicBatch(batch);
 }
 router.post('/analyze',wrap(async(req,res)=>{
  const folder=space.folders.find(f=>f.id===req.body.folderId);if(!folder)throw new Error('Izberi mapo.');
  if(!['received','issued','catalog','customers'].includes(folder.purpose))throw new Error(folder.purpose==='unknown'?'Najprej odgovori na vprašanje o namenu mape.':'Ta mapa je evidenca imen datotek. Za predlog cenika izberi namen Cenik in materiali.');
  const ids=new Set(req.body.fileIds||[]),selected=folder.files.filter(f=>ids.has(f.id));if(!selected.length||selected.length>10||selected.length!==ids.size)throw new Error('Izberi od 1 do 10 datotek na pregled.');
  if(selected.some(f=>!/\.(pdf|xlsx|xls|csv)$/i.test(f.name)))throw new Error('Za vsebinsko analizo izberi PDF, Excel ali CSV. V evidenci so vidne vse vrste datotek.');
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'housetech-onedrive-')),files=[];
  try{
   for(const entry of selected){const filename=crypto.randomUUID()+path.extname(entry.name).toLowerCase(),target=path.join(temporary,filename);files.push({path:target,load:async()=>fs.writeFileSync(target,await c.drive.download(entry)),originalname:entry.name,mimetype:entry.mime,remote:{driveId:entry.driveId,itemId:entry.id,etag:entry.etag,webUrl:entry.webUrl||''}});}
   res.json(await stage(files,folder.purpose==='issued'?'catalog':folder.purpose,req.body.useAI===true,req.user.email));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
 }));
 router.post('/customers',c.upload.single('file'),wrap(async(req,res)=>{if(!req.file||!['.xlsx','.xls','.csv'].includes(path.extname(req.file.originalname).toLowerCase()))throw new Error('Izberi Excel ali CSV seznam strank.');res.json(await stage([req.file],'customers',req.body.useAI==='true',req.user.email));}));
 router.post('/apply',wrap(async(req,res)=>{
  const batch=space.batches.find(b=>b.id===req.body.batchId);if(!batch||req.body.confirmed!==true)throw new Error('Potrdi pregled uvoza.');
  const ids=new Set(req.body.selectedIds||[]),rows=batch.rows.filter(r=>ids.has(r.id)&&!r.applied);if(!rows.length||rows.length!==ids.size)throw new Error('Izberi še neuvožene postavke.');
  const edits=req.body.edits||{};let added=0,skipped=0;
  if(batch.purpose==='customers'){
   const current=c.customers(),pending=[];for(const source of rows){const row=customers.clean({...source,...edits[source.id]});if(!row.name)throw new Error('Stranka potrebuje naziv.');if(row.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))throw new Error('Preveri email stranke '+row.name);
    if([...current,...pending].some(x=>customers.key(customers.clean(x))===customers.key(row))){skipped++;continue;}pending.push({...row,id:crypto.randomUUID(),projectIds:[],source:'excel-import',importedAt:Date.now()});}c.addCustomers(pending);added=pending.length;
  }else if(batch.purpose==='received'){
   const pending=[];for(const source of rows){const allowed={};for(const key of ['supplier','vatId','no','date','dueDate','amount','vatAmount','net','iban','reference','category'])if(edits[source.id]?.[key]!==undefined)allowed[key]=edits[source.id][key];
    const row={...source,...allowed};if(!row.supplier||!row.no||!validDate(row.date)||(row.dueDate&&!validDate(row.dueDate))||['amount','net','vatAmount'].some(k=>row[k]==null||row[k]===''||!Number.isFinite(Number(row[k]))||Number(row[k])<0)||Math.abs(Number(row.net)+Number(row.vatAmount)-Number(row.amount))>0.02)throw new Error('Preveri dobavitelja, številko, datum ter zneske osnova + DDV = skupaj: '+source.sourceFile);
    if([...c.received(),...pending].some(x=>x.importHash===source.importHash||invoiceKey(x)===invoiceKey(row))){skipped++;continue;}
    if(!source.remote?.itemId)throw new Error('Manjka povezava do izvirnika v OneDrive. Ponovno analiziraj datoteko.');
    const {localFile,selected,duplicate,note,...fields}=row;pending.push({...fields,id:crypto.randomUUID(),amount:Number(row.amount),sourceFile:'',originalFile:source.sourceFile,status:'Za pregled',importedAt:Date.now(),importedBy:req.user.email});
   }c.addReceived(pending);added=pending.length;
  }else{
   const selected=rows.map(r=>({...r,name:String(edits[r.id]?.name??r.name).trim(),uom:String(edits[r.id]?.uom??r.uom).trim(),kind:String(edits[r.id]?.kind??r.kind),proposedPrice:edits[r.id]?.proposedPrice??r.proposedPrice}));
   for(const r of selected)if(!r.name||!r.uom||r.proposedPrice==null||r.proposedPrice===''||!Number.isFinite(Number(r.proposedPrice))||Number(r.proposedPrice)<0||!['MATERIAL','STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ','OSTALO'].includes(r.kind))throw new Error('Preveri naziv, enoto, vrsto in ceno vsake postavke.');
   added=c.applyCatalog(selected,req.user.email).published;
  }
  rows.forEach(r=>{r.applied=true;});save();res.once?.('finish',()=>{if(res.statusCode<400)cleanupStaged(rows.map(r=>r.localFile).filter(Boolean));});res.json({added,skipped,batch:publicBatch(batch)});
 }));
 app.use('/finance/v5/imports',router);
};
module.exports.invoiceKey=invoiceKey;
