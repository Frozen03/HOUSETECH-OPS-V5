const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),express=require('express');
const documents=require('./v5-documents'),customers=require('./customer-import'),{validDate}=require('./journal-date');
async function fileDigest(file){
 const hash=crypto.createHash('sha256');
 for await(const chunk of fs.createReadStream(file))hash.update(chunk);
 return hash.digest('hex');
}
const invoiceKey=row=>[row.vatId?String(row.vatId).replace(/\s/g,'').replace(/^si/i,'').toLowerCase():String(row.supplier||'').replace(/[^a-z0-9čšž]/gi,'').toLowerCase(),String(row.no||'').replace(/\s/g,'').toLowerCase(),row.date].join('|');
const importFiles=require('./import-files');
const folderPurpose=require('./folder-purpose');
const {assertReview,reviewWithLegal}=require('./review-core');
const intelligence=require('./intelligence-core');
const {cleanDraft}=require('./import-review-draft');
const zip=require('./bounded-zip'),issued=require('./issued-document-import'),sales=require('./issued-sales-learning');
module.exports=function(app,c){
 const analysisScope=()=>({catalog:c.catalog().items,confirmedRules:c.confirmedRules?.()||[]});
 const router=express.Router(),file=path.join(c.dataDir,'inbound-workspace.json'),dir=path.join(c.dataDir,'inbound-files');fs.mkdirSync(dir,{recursive:true});
 const space=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{folders:[],batches:[]};space.folders||=[];space.batches||=[];space.archive||=[];
 const {assertOwner}=require('./knowledge-context'),company=require('./legal/company').current;
 assertOwner(space);
 if(company)space.companyId=company.companyId;
 for(const batch of space.batches)assertOwner(batch);
 const {event}=require('./transfer-log');
 const {hasDraft}=require('./import-review-draft');
 // Reject and draft share one publication point. Always resolve the latest
 // batch inside the storage lock so an older screen cannot replace a result.
 function updateBatch(id,change){
  return c.storage.mutate(()=>{
   const current=space.batches.find(b=>b.id===id);
   if(!current||sales.purchaseBatch(current))throw Error('Paket ni na voljo za pregled.');
   const next=change(current);
   c.writeJSON(file,{...space,batches:space.batches.map(b=>b===current?next:b)});
   Object.assign(current,next);
   return current;
  });
 }
 function remainingDrafts(batch,done){
  return (batch.drafts||[]).map(d=>({...d,...cleanDraft(batch,{
   ...d,selectedIds:(d.selectedIds||[]).filter(id=>!done.has(id)),edits:d.edits||{}
  })})).filter(hasDraft);
 }
 const save=()=>c.writeJSON(file,space),wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){
  if(c.transfer&&req.method==='POST'){
   const batch=space.batches.find(b=>b.id===(req.params?.id||req.body?.batchId)&&!sales.purchaseBatch(b));
   const requested=req.body?.purpose;
   const kind=batch?.purpose||(['customers','catalog','received','issued-documents','materials'].includes(requested)?requested:'import');
   const entry=event(req.user.email,'failed',{kind,batchId:batch?.id,direction:'import',
    materialsOnly:batch?.materialsOnly||kind==='materials',sourceFile:batch?.sourceFile||req.file?.originalname,
    error:String(e.message).slice(0,250)});
   try{await c.storage.mutate(()=>c.transfer.add(entry));}catch{return res.status(503).json({error:'Zgodovine ni mogoče shraniti.'});}
  }
  res.status(400).json(intelligence.failure(e));
 }};
 c.drive?.setConnectedFolders?.(()=>space.folders,save);
 // Preserve all existing originals; no deletion or migration on service startup.
 function cleanupStaged(files){for(const f of files){const target=path.resolve(f);if(!target.startsWith(path.resolve(dir)+path.sep)||!/^[-a-f0-9]{36}\.(pdf|xlsx|xls|csv)$/i.test(path.basename(target)))continue;try{if(fs.lstatSync(target).isFile()&&!space.batches.some(b=>b.rows.some(r=>!r.applied&&r.localFile===target)))fs.unlinkSync(target);}catch{}}}
 function publicBatch(b,email){
  const catalog=b.purpose==='catalog'?new Map(c.catalog().items.map(i=>[i.id,i])):null;
  const stock=catalog?new Map(c.materials().map(m=>[m.id,m.qty])):null;
  const docs=b.purpose==='issued-documents'?c.docs?.()||[]:[];
  const docById=new Map(docs.map(d=>[d.id,d]));
  const docByNo=new Map(docs.map(d=>[issued.key(d),d]));
  const rows=b.rows.map(({localFile,uploadedOriginal,...r})=>{
   const item=catalog?.get(r.existingId);
   const doc=docById.get(r.duplicateDoc?.id)||(r.no&&r.type&&docByNo.get(issued.key(r)));
   const duplicateDoc=doc?{id:doc.id,no:doc.no,customerName:doc.customer?.name,date:doc.date,
    net:doc.totals?.net,vatAmount:doc.totals?.vat,amount:doc.totals?.gross,canAttach:issued.canAttach(doc,r)}:null;
   return {...r,reviewIssues:require('./review-core').review(b.purpose,r,validDate),hasOriginal:Boolean(uploadedOriginal),
    ...(duplicateDoc&&!r.applied?{duplicateDoc,duplicate:true,canAttach:duplicateDoc.canAttach}:{}),
    ...(item?{currentPrice:item.activePrice,currentStock:stock.get(item.materialId)??null,currentName:item.name,currentSku:item.sku||'',currentUom:item.uom}:{}),
    ...(b.purpose==='received'?{legalReview:reviewWithLegal('received',r,validDate)}:{})};
  });
  return {id:b.id,analysis:intelligence.importReview(b),purpose:b.purpose,materialsOnly:!!b.materialsOnly,sourceFile:b.sourceFile||b.rows[0]?.sourceFile,
   relatedBatchIds:b.purpose==='issued-documents'?(b.relatedBatchIds||[]):[],createdAt:b.createdAt,by:b.by,
   errors:b.errors,rows,draft:(b.drafts||[]).find(d=>d.by===email)||null};
 }
 const localDir=path.join(c.dataDir,'inbound-originals');fs.mkdirSync(localDir,{recursive:true});
 const sourcePath=id=>{if(typeof id!=='string'||!/^[-a-f0-9]{36}\.(pdf|xml|xlsx|xls|csv)$/.test(id))throw new Error('Neveljavna povezava do izvirnika.');return path.join(localDir,id);};
 const localUpload=require('multer')({dest:os.tmpdir(),limits:{fileSize:zip.LIMITS.archive,files:1,fields:4,fieldSize:1000,parts:5}}).single('file');
 let localBusy=false;

 router.use(c.auth,c.finance,(req,res,next)=>{
  try{if(req.body)assertOwner(req.body);}catch{return res.status(403).json({error:'COMPANY_SCOPE_MISMATCH'});}
  res.set('Cache-Control','private, no-store');next();
 });
 router.get('/history',(req,res)=>res.json({events:c.transfer.list(space.batches.filter(b=>!sales.purchaseBatch(b))).map(({ids,...e})=>e)}));
 router.get('/workbooks/:kind',wrap(async(req,res)=>{
  const kind=req.params.kind,format=req.query.format||'xlsx';
  const {count,bytes}=require('./transfer-workbook').download(kind,c,format);
  if(c.transfer)await c.storage.mutate(()=>c.transfer.add(event(req.user.email,'prepared',{kind,format,count,direction:'export'})));
  res.set('X-Content-Type-Options','nosniff').attachment(kind+'.'+format).send(bytes);
 }));
 router.get('/workspace',(req,res)=>{
  const menu=req.query.view==='navigation';
  const batches=[];
  for(const b of space.batches){
   if(sales.purchaseBatch(b))continue;
   let remaining=0,rejected=0;
   for(const r of b.rows){
    if(r.rejected)rejected++;
    else if(!r.applied&&(!r.duplicate||b.purpose==='issued-documents'))remaining++;
   }
   if(menu&&!remaining)continue;
   const draft=(b.drafts||[]).find(d=>d.by===req.user.email);
   batches.push({id:b.id,purpose:b.purpose,sourceType:b.sourceType,materialsOnly:!!b.materialsOnly,sourceFile:b.sourceFile||b.rows[0]?.sourceFile,
    hasDraft:hasDraft(draft),draftAt:draft?.at,rejected,createdAt:b.createdAt,
    count:b.rows.length,remaining,by:b.by,errors:b.errors?.length||0});
  }
  const folders=menu?space.folders.map(({id,name,purpose,question,outputTypes,truncated})=>
   ({id,name,purpose,question,outputTypes,truncated})):space.folders;
  res.set('Cache-Control','private, no-store').json({folders,batches});
 });
 router.get('/folders/:id/files',(req,res)=>{
  const folder=space.folders.find(f=>f.id===req.params.id);
  if(!folder)return res.status(404).json({error:'Mapa ni več na voljo. Osveži seznam map.'});
  const files=(folder.files||[]).map(({id,name,path,size,webUrl})=>({id,name,path,size,webUrl}));
  res.set('Cache-Control','private, no-store').json({files,truncated:!!folder.truncated});
 });
 router.get('/archive',(req,res)=>res.json(space.archive.map(({uploadedOriginal,importHash,...r})=>r)));
 function original(res,row,paths){
  const file=paths.find(f=>fs.lstatSync(f,{throwIfNoEntry:false})?.isFile());
  if(!file)return res.status(404).json({error:'Izvirnik ni dosegljiv. Poišči prvotno datoteko ali preveri varnostno kopijo.'});
  const bytes=require('./import-original').read(file);
  if(row.importHash)require('./import-original').verify(bytes,row.importHash);
  const ext=path.extname(row.uploadedOriginal),name=path.basename(row.sourceFile||'izvirnik');
  res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff').attachment(path.extname(name).toLowerCase()===ext?name:'izvirnik'+ext).send(bytes);
 }
 router.get('/archive/:id/original',wrap(async(req,res)=>{
  const row=space.archive.find(r=>r.id===req.params.id);
  if(!row)return res.sendStatus(404);
  return original(res,row,[sourcePath(row.uploadedOriginal)]);
 }));
 router.get('/batches/:id',(req,res)=>{const b=space.batches.find(b=>b.id===req.params.id);if(!b||sales.purchaseBatch(b))return res.sendStatus(404);res.json(publicBatch(b,req.user.email));});
 router.get('/batches/:id/original/:rowId',wrap(async(req,res)=>{
  const batch=space.batches.find(b=>b.id===req.params.id),row=batch?.rows.find(r=>r.id===req.params.rowId);
  if(!row?.uploadedOriginal||sales.purchaseBatch(batch))return res.sendStatus(404);
  const local=sourcePath(row.uploadedOriginal),published=path.join(c.dataDir,'uploads','finance-received',row.uploadedOriginal);
  if(!row.importHash)throw Error('Ni podatka za preverjanje izvirnika.');
  return original(res,row,[local,published]);
 }));
 router.post('/folders',wrap(async(req,res)=>{
  if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);
  const purpose=String(req.body.purpose||'auto');if(purpose!=='auto'&&!folderPurpose.purposes.includes(purpose))throw new Error('Izberi namen mape.');
  const link=String(req.body.link||'').trim(),listing=await c.drive.listSharedFolder(link),old=space.folders.find(f=>f.link===link),name=String(req.body.name||listing.name).slice(0,200);
  const decision=purpose!=='auto'?{purpose,source:'user',question:''}:old&&(!old.purposeSource||old.purposeSource==='user')&&folderPurpose.purposes.includes(old.purpose)?{purpose:old.purpose,source:'user',question:''}:folderPurpose.classify();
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
 function rethrowLimit(error){
  if(['PDF_LIMIT','IMPORT_LIMIT','RETAIN_FAILED'].includes(error.code))throw error;
 }
 async function stage(files,purpose,useAI,email,materialsOnly=false,sourceFile){
  const retained=[];
  async function retain(f){
   const id=crypto.randomUUID()+path.extname(f.originalname).toLowerCase(),target=sourcePath(id);
   try{
    await fs.promises.copyFile(f.path,target,fs.constants.COPYFILE_EXCL);
    retained.push(target);
    await fs.promises.chmod(target,0o600);
   }catch(cause){
    throw Object.assign(new Error('Izvirnika ni bilo mogoče shraniti.',{cause}),{code:'RETAIN_FAILED'});
   }
   return id;
  }
  let batch;
  try{
  const rows=[],errors=[];for(const f of files){try{
   if(f.load)await f.load();
   const digest=await fileDigest(f.path);
   if(purpose==='customers'){
    const extracted=await customers.extract(f);errors.push(...extracted.errors.map(error=>({file:f.originalname,error})));
    const proposed=customers.preview(extracted.rows,c.customers());
    if(proposed.length){
     const uploadedOriginal=await retain(f);
     rows.push(...proposed.map(r=>({...r,sourceFile:f.originalname,uploadedOriginal,importHash:digest})));
    }
   }else if(purpose==='issued-documents'){
    let data,items=[];try{const layout=require('./invoice-pdf-layout').parse(await require('./pdf-layout').read(f));if(layout){({items,...data}=layout);}}catch(e){rethrowLimit(e);}
    if(!data)try{
     const {text,sourceFormat}=await require('./invoice-analysis').read(f);
     data={...issued.parse(text),sourceFormat};
    }catch(e){rethrowLimit(e);data={...issued.parse(''),analysisError:e.message};}
    if(!items.length)try{items=(await documents.extract(f)).slice(0,500).map(r=>({desc:r.name,uom:r.uom,qty:r.qty,price:r.price,vat:'',discount:r.discount??0}));}catch(e){rethrowLimit(e);}
    const duplicateDoc=(c.docs?.()||[]).find(r=>r.importHash===digest||(data.type&&data.no&&data.date&&issued.key(r)===issued.key(data)));
    const uploadedOriginal=await retain(f);
    rows.push({...data,items,paymentStatus:'',paidDate:'',id:crypto.randomUUID(),sourceFile:f.originalname,uploadedOriginal,importHash:digest,duplicate:!!duplicateDoc,duplicateDoc:duplicateDoc?{id:duplicateDoc.id,no:duplicateDoc.no,customerName:duplicateDoc.customer?.name,date:duplicateDoc.date,amount:duplicateDoc.totals?.gross}:null,selected:false,note:duplicateDoc?'Možno podvajanje – izberi ukrep ob potrditvi.':'Preveri podatke in postavke na izvirniku.'});
   }else if(purpose==='received'){
    let parsed;
    try{parsed=await c.analyzeIncoming(f);}catch(error){rethrowLimit(error);if(!f.localUpload||/\.xml$/i.test(f.originalname))throw error;parsed={supplier:'',no:'',date:'',net:null,vatAmount:null,amount:null,analysisError:String(error.message||error).slice(0,500)};}
    // Keep purchase line evidence in the receipt review only. Never feed sale proposals.
    const {items=[],...data}=parsed;
    data.purchaseLines=items.slice(0,500).map(({name,qty,uom,price,vat,net})=>({name,qty,uom,price,vat,net}));
    const duplicate=c.received().some(r=>r.importHash===digest||(data.no&&data.date&&invoiceKey(r)===invoiceKey(data)));
    let uploadedOriginal=null;
    if(f.localUpload&&!duplicate){uploadedOriginal=await retain(f);}
    rows.push({...data,id:crypto.randomUUID(),sourceFile:f.originalname,importHash:digest,uploadedOriginal,remote:f.remote||null,duplicate,selected:false,status:'Za pregled',note:duplicate?'Račun že obstaja.':data.analysisError?'Besedilo ni zanesljivo prepoznano. Vnesi podatke ročno: '+data.analysisError:'Preveri dobavitelja, številko, datum in skupni znesek.'});
   }else{
    const lines=await documents.extract(f);
    if(!lines.length)throw new Error('Ni razpoznavnega popisa.');
    for(const line of lines){
     if(materialsOnly)line.kind='MATERIAL';
     if(f.localUpload&&/\.(?:xlsx?|csv)$/i.test(f.originalname))line.referenceCatalog=true;
    }
    const proposed=intelligence.analyze('catalog-review',{rows:lines},analysisScope()).result.proposals;
    if(proposed.length){
     const uploadedOriginal=await retain(f);
     const seen=new Set();
     for(const prior of space.batches)if(prior.purpose==='catalog'){
      for(const row of prior.rows)if(row.applied&&row.importHash===digest)seen.add(JSON.stringify([row.sourceSheet,row.sourceRow]));
     }
     for(const r of proposed){
      const repeatedImport=r.sourceRow!=null&&seen.has(JSON.stringify([r.sourceSheet,r.sourceRow]));
      const note=[repeatedImport?'To vrstico iz iste datoteke si že uvozil. Preveri trenutno ceno.':'',r.priceIssue,r.note].filter(Boolean).join(' ');
      rows.push({...r,note,repeatedImport,sourceFile:f.originalname,selected:false,uploadedOriginal,importHash:digest});
     }
    }
   }
  }catch(e){rethrowLimit(e);errors.push({file:f.originalname,error:e.message});}finally{if(f.remote)try{fs.unlinkSync(f.path);}catch{}}
   if(rows.length>5000)throw new Error('Razdeli uvoz na manj kot 5.000 postavk.');
  }
  batch={id:crypto.randomUUID(),purpose,materialsOnly,sourceFile:sourceFile||files[0]?.originalname,rows,errors,createdAt:Date.now(),by:email};
  await c.storage.exclusive(()=>{
   const originals=new Map(rows.filter(r=>r.uploadedOriginal).map(r=>[r.uploadedOriginal,r.importHash]));
   for(const [id,digest] of originals)c.storage.storeOriginal?.(sourcePath(id),digest);
   space.batches.push(batch);save();
  });
  }catch(error){
   if(batch)space.batches=space.batches.filter(b=>b!==batch);
   for(const target of retained)await fs.promises.rm(target,{force:true});
   throw error;
  }
  if(purpose!=='received')cleanupStaged(files.map(f=>f.path));
  return publicBatch(batch,email);
 }
 router.post('/analyze',wrap(async(req,res)=>{
  const folder=space.folders.find(f=>f.id===req.body.folderId);if(!folder)throw new Error('Izberi mapo.');
  if(!['received','issued','catalog','customers'].includes(folder.purpose))throw new Error(folder.purpose==='unknown'?'Najprej odgovori na vprašanje o namenu mape.':'Ta mapa je evidenca imen datotek. Za predlog cenika izberi namen Cenik in materiali.');
  const ids=new Set(req.body.fileIds||[]),selected=folder.files.filter(f=>ids.has(f.id));if(!selected.length||selected.length>10||selected.length!==ids.size)throw new Error('Izberi od 1 do 10 datotek na pregled.');
  if(selected.some(f=>!/\.(pdf|xlsx|xls|csv)$/i.test(f.name)))throw new Error('Za vsebinsko analizo izberi PDF, Excel ali CSV. V evidenci so vidne vse vrste datotek.');
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'housetech-onedrive-')),files=[];
  try{
   for(const entry of selected){const filename=crypto.randomUUID()+path.extname(entry.name).toLowerCase(),target=path.join(temporary,filename);files.push({path:target,load:async()=>fs.writeFileSync(target,await c.drive.download(entry,/\.pdf$/i.test(entry.name)?zip.LIMITS.entry:undefined)),originalname:entry.name,mimetype:entry.mime,remote:{driveId:entry.driveId,itemId:entry.id,etag:entry.etag,webUrl:entry.webUrl||''}});}
   res.json(await stage(files,folder.purpose==='issued'?'catalog':folder.purpose,req.body.useAI===true,req.user.email));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
 }));
 router.post('/local',localUpload,wrap(async(req,res)=>{
  const upload=req.file;let temp,files=[],ownsBusy=false;
  try{
   if(!upload)throw new Error('Izberi datoteko.');
   if(localBusy)throw new Error('Drug uvoz še poteka. Poskusi čez trenutek.');localBusy=true;ownsBusy=true;
   const materialsOnly=req.body.purpose==='materials',purpose=materialsOnly?'catalog':String(req.body.purpose||'');if(!['received','catalog','issued-documents','customers'].includes(purpose))throw new Error('Izberi namen uvoza.');
   const allowed=importFiles.allowed[materialsOnly?'customers':purpose];
   const ext=path.extname(upload.originalname).toLowerCase();
   if(ext==='.zip'&&purpose==='customers')throw Error('Za stranke izberi Excel ali CSV.');
   if(ext==='.zip'){temp=fs.mkdtempSync(path.join(os.tmpdir(),'ht-import-'));files=await zip.unpack(upload,temp,allowed);}
   else{if(!allowed.includes(ext)||upload.size>zip.LIMITS.entry)throw new Error('Nepodprta ali prevelika datoteka (največ 8 MB).');files=[upload];}
   let total=0;
   for(const f of files){
    total+=await importFiles.inspect(f,purpose);
    if(total>zip.LIMITS.total)throw new Error('Razpakirane datoteke presegajo 24 MB.');
    f.localUpload=true;f.workbookChecked=true;
   }
   const result=await stage(files,purpose,false,req.user.email,materialsOnly,upload.originalname);res.json(result);
  }finally{/* Retained original PDFs are never removed by import cleanup. Only temporary upload files are cleaned. */if(temp)fs.rmSync(temp,{recursive:true,force:true});if(upload)try{fs.unlinkSync(upload.path);}catch{}if(ownsBusy)localBusy=false;}
 }));
 router.post('/batches/:id/reject',wrap(async(req,res)=>{
  intelligence.confirm(req.body);
  const batch=space.batches.find(b=>b.id===req.params.id);
  if(!batch||sales.purchaseBatch(batch))return res.sendStatus(404);
  await updateBatch(batch.id,batch=>{
   const {selectedIds}=cleanDraft(batch,{selectedIds:req.body.selectedIds,edits:{}});
   if(!selectedIds.length)throw new Error('Najprej izberi predloge.');
   const ids=new Set(selectedIds);
   const next={...batch,rows:batch.rows.map(r=>ids.has(r.id)?{...r,rejected:true,rejectedBy:req.user.email,rejectedAt:Date.now()}:r)};
   next.events=[...(batch.events||[]),event(req.user.email,'rejected',{count:ids.size})];
   next.drafts=remainingDrafts(next,ids);
   return next;
  });
  res.json(publicBatch(batch,req.user.email));
 }));
 router.post('/batches/:id/draft',wrap(async(req,res)=>{
  const updated=await updateBatch(req.params.id,batch=>{
   const draft={...cleanDraft(batch,req.body),by:req.user.email,at:Date.now()};
   return {...batch,drafts:[...(batch.drafts||[]).filter(d=>d.by!==req.user.email),draft],
    events:[...(batch.events||[]),event(req.user.email,'draft',{count:draft.selectedIds.length})]};
  });
  res.json({draft:updated.drafts.find(d=>d.by===req.user.email)});
 }));
 router.post('/customers',c.upload.single('file'),wrap(async(req,res)=>{if(!req.file||!['.xlsx','.xls','.csv'].includes(path.extname(req.file.originalname).toLowerCase()))throw new Error('Izberi Excel ali CSV seznam strank.');res.json(await stage([req.file],'customers',req.body.useAI==='true',req.user.email));}));
 router.post('/apply',wrap(async(req,res)=>{
  const commit=c.commitImport||((purpose,fn)=>{const result=fn();result.publish?.();return result;});
  intelligence.confirm(req.body,'Potrdi pregled dovoljenega uvoza.');
  const purpose=space.batches.find(b=>b.id===req.body.batchId)?.purpose;
  if(!purpose)throw Error('Paket ne obstaja.');
  const result=await commit(purpose,()=>{
  const current=space.batches.find(b=>b.id===req.body.batchId);
  const batch={...current,rows:current.rows.slice()};
  const next={...space,batches:space.batches.map(b=>b===current?batch:b),archive:space.archive.slice()};
  if(sales.purchaseBatch(batch))throw new Error('Potrdi pregled dovoljenega uvoza. Nabavne cene iz prejetih računov niso prodajni cenik.');
  if(!Array.isArray(req.body.selectedIds)||req.body.selectedIds.length>5000)throw Error('Neveljavna izbira.');
  const ids=new Set(req.body.selectedIds),requested=batch.rows.filter(r=>ids.has(r.id)&&!r.rejected);
  if(!ids.size||requested.length!==ids.size)throw Error('Izberi veljavne predloge.');
  const rows=requested.filter(r=>!r.applied&&(!r.duplicate||batch.purpose==='issued-documents'));
  if(!rows.length)return {reply:{added:0,skipped:requested.length,batch:publicBatch(current,req.user.email)}};
  const verified=new Set();
  for(const source of rows)if(source.uploadedOriginal&&!verified.has(source.uploadedOriginal)){
   verified.add(source.uploadedOriginal);
   const target=sourcePath(source.uploadedOriginal),stat=fs.lstatSync(target,{throwIfNoEntry:false});
   if(!stat)throw Error('Izvirnik ni dosegljiv. Ponovno pripravi pregled iz prvotne datoteke.');
   if(!stat.isFile()||stat.size>zip.LIMITS.entry||crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==source.importHash)
    throw Error('Izvirnik je bil spremenjen. Ponovno pripravi pregled.');
  }

  const edits=cleanDraft(batch,{selectedIds:rows.map(r=>r.id),edits:req.body.edits||{}}).edits;let added=0,skipped=requested.length-rows.length;
  const decisions=new Map();
  if(batch.purpose==='customers'){
   const current=c.customers(),pending=[];for(const source of rows){const input={...source,...edits[source.id]};assertReview('customers',input);const row=customers.clean(input);assertReview('customers',row,validDate);if(!row.name)throw new Error('Stranka potrebuje naziv.');if(row.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))throw new Error('Preveri email stranke '+row.name);
    const existing=[...current,...pending].some(x=>customers.key(customers.clean(x))===customers.key(row));
    decisions.set(source.id,existing?'existing':'imported');
    if(existing){skipped++;continue;}pending.push({...row,id:crypto.randomUUID(),projectIds:[],source:'excel-import',importedAt:Date.now()});}c.addCustomers(pending);added=pending.length;
  }else if(batch.purpose==='issued-documents'){
   if(rows.length!==1)throw new Error('Potrdi posamezen dokument.');
   const source=rows[0],edit={...source,...edits[source.id]};
   const exact=(c.docs?.()||[]).find(x=>x.importHash===source.importHash||x.id===source.duplicateDoc?.id);
   const row=edit.duplicateAction==='skip'&&exact?{type:exact.type,no:exact.no,customerName:exact.customer?.name||'',date:exact.date,dueDate:exact.dueDate||'',net:exact.totals?.net,vatAmount:exact.totals?.vat,amount:exact.totals?.gross}:issued.clean(edit);
   if(!source.uploadedOriginal||!fs.existsSync(sourcePath(source.uploadedOriginal)))throw new Error('Manjka izvirni PDF.');
   const duplicate=edit.duplicateAction==='skip'&&exact?exact:(c.docs?.()||[]).find(x=>x.importHash===source.importHash||issued.key(x)===issued.key(row));
   if(duplicate){
    if(edit.duplicateAction==='skip'){skipped++;next.archive.push({...row,id:crypto.randomUUID(),docId:duplicate.id,sourceFile:source.sourceFile,uploadedOriginal:source.uploadedOriginal,importHash:source.importHash,decision:'skipped',importedAt:Date.now(),importedBy:req.user.email});}
    else if(edit.duplicateAction==='attach'){
     if(!issued.canAttach(duplicate,{...row,customerVatId:edit.customerVatId}))throw new Error('Podatki se razlikujejo od obstoječega dokumenta. Preveri številko, datum, stranko, osnovo, DDV in znesek ali izberi preskok.');
     next.archive.push({...row,id:crypto.randomUUID(),docId:duplicate.id,sourceFile:source.sourceFile,uploadedOriginal:source.uploadedOriginal,importHash:source.importHash,decision:'attached',importedAt:Date.now(),importedBy:req.user.email});skipped++;
    }else throw new Error('Podvojitev: '+duplicate.no+' · '+(duplicate.customer?.name||'')+' · '+duplicate.date+'. Izberi preskok ali povezavo z obstoječim dokumentom.');
   }else{
    if(edit.duplicateAction==='skip'||edit.duplicateAction==='attach')throw new Error('Za izbrani dokument ni več podvojitve. Izberi uvoz novega dokumenta.');
    const matches=c.customers().filter(x=>String(x.name||'').trim().toLowerCase()===row.customerName.toLowerCase());
    const doc=issued.toDocument(edit,edit.items,source,matches.length===1?matches[0]:null,req.user.email,require('../web/finance-calc').issuedDocumentTotals);
    const saleRows=sales.saleRows(doc,c.catalog().items),proposals=saleRows.length?intelligence.analyze('catalog-review',{rows:saleRows},analysisScope()).result.proposals:[];
    c.addHistoricalDocument(doc);
    if(proposals.length){const related={id:crypto.randomUUID(),purpose:'catalog',sourceType:'historical-sale',sourceDocumentId:doc.id,rows:proposals.map(r=>({...r,selected:false,sourceType:'historical-sale',note:'Potrjena izdana postavka; zgodovinska prodajna cena brez DDV pred popustom. Pred objavo preveri vrsto in trenutno ceno.'})),errors:[],createdAt:Date.now(),by:req.user.email};next.batches.push(related);batch.relatedBatchIds=[...(batch.relatedBatchIds||[]),related.id];}
    next.archive.push({...row,id:crypto.randomUUID(),docId:doc.id,sourceFile:source.sourceFile,uploadedOriginal:source.uploadedOriginal,importHash:source.importHash,decision:'imported',importedAt:Date.now(),importedBy:req.user.email});added++;
   }
   const decision=next.archive.at(-1);
   const index=batch.rows.indexOf(source);
   const original=Object.fromEntries(Object.keys(row).map(k=>[k,source[k]??'']));
   batch.rows[index]={...source,...row,original,importDecision:decision.decision,documentId:decision.docId};
  }else if(batch.purpose==='received'){
   const pending=[];for(const source of rows){const allowed={};for(const key of ['supplier','vatId','no','date','dueDate','amount','vatAmount','net','iban','reference','category','serviceDate','documentKind','currency','fxRate','fxDate','fxSource'])if(edits[source.id]?.[key]!==undefined)allowed[key]=edits[source.id][key];
    const row=require('./receipt-fx').receipt(source,allowed,req.user.email);assertReview('received',row,validDate);if(!row.supplier||!row.no||!validDate(row.date)||(row.dueDate&&!validDate(row.dueDate))||['amount','net','vatAmount'].some(k=>row[k]==null||row[k]===''||!Number.isFinite(Number(row[k]))||Number(row[k])<0)||Math.abs(Number(row.net)+Number(row.vatAmount)-Number(row.amount))>0.02)throw new Error('Preveri dobavitelja, številko, datum ter zneske osnova + DDV = skupaj: '+source.sourceFile);
    const existing=[...c.received(),...pending].some(x=>x.importHash===source.importHash||invoiceKey(x)===invoiceKey(row));
    decisions.set(source.id,existing?'existing':'imported');
    if(existing){skipped++;continue;}
    if(!source.remote?.itemId&&!source.uploadedOriginal)throw new Error('Manjka povezava do izvirnika. Ponovno analiziraj datoteko.');
    const {localFile,uploadedOriginal,selected,duplicate,note,...fields}=row;
    if(uploadedOriginal&&!fs.existsSync(sourcePath(uploadedOriginal)))throw new Error('Izvirnik ni več dosegljiv.');
    pending.push({...fields,id:crypto.randomUUID(),amount:Number(row.amount),net:Number(row.net),vatAmount:Number(row.vatAmount),sourceFile:uploadedOriginal?'/finance/v5/imports/batches/'+batch.id+'/original/'+source.id:'',originalFile:source.sourceFile,status:row.fx?'Odprto':'Za pregled',importedAt:Date.now(),importedBy:req.user.email});
   }
   c.addReceived(pending);added=pending.length;
  }else{
   const selected=rows.map(r=>require('./catalog-review-core').reviewEdit(r,edits[r.id]));
   if(batch.materialsOnly&&selected.some(r=>r.kind!=='MATERIAL'))throw Error('Paket materiala sme vsebovati le material.');
   for(const r of selected)assertReview('catalog',r,validDate);
   for(const r of selected)if(!r.name||!r.uom||r.proposedPrice==null||r.proposedPrice===''||!Number.isFinite(Number(r.proposedPrice))||Number(r.proposedPrice)<0||!['MATERIAL','STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ','OSTALO'].includes(r.kind))throw new Error('Preveri naziv, enoto, vrsto in ceno vsake postavke.');
   const validated=require('./knowledge-context').create(analysisScope()).publication(selected);
   const currentItems=new Map(c.catalog().items.map(i=>[i.id,i]));
   const changed=validated.filter(row=>{
    const item=currentItems.get(row.existingId);
    return !item||item.activePrice!==row.proposedPrice||item.name!==row.name||
      (row.description&&item.description!==row.description)||(row.category&&item.category!==row.category);
   });
   skipped+=validated.length-changed.length;
   if(changed.length)added=c.applyCatalog(changed,req.user.email).published;
   const byId=new Map(validated.map(r=>[r.id,r]));
   batch.rows=batch.rows.map(source=>{
    const row=byId.get(source.id);
    if(!row)return source;
    return {...source,name:row.name,kind:row.kind,sku:row.sku,uom:row.uom,proposedPrice:row.proposedPrice,
      original:{name:source.name,kind:source.kind,sku:source.sku||'',uom:source.uom,proposedPrice:source.sourcePrice??source.proposedPrice},
      originalSku:source.sku,priceIssue:'',importDecision:changed.includes(row)?'imported':'existing'};
   });
  }
  const done=new Set(rows.map(r=>r.id));
  batch.rows=batch.rows.map(r=>done.has(r.id)?{...r,importDecision:decisions.get(r.id)||r.importDecision,
   confirmedEdits:edits[r.id]||{},applied:true,appliedBy:req.user.email,appliedAt:Date.now()}:r);
  batch.drafts=remainingDrafts(batch,done);
  batch.events=[...(batch.events||[]),event(req.user.email,'applied',{count:added,skipped})];
  c.writeJSON(file,next);
  const reply={added,skipped,batch:publicBatch(batch,req.user.email)};
  return {reply,publish:()=>Object.assign(space,next)};
  });
  res.json(result.reply);
 }));
 app.use('/finance/v5/imports',router);
};
module.exports.invoiceKey=invoiceKey;
