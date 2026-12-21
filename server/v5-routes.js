const express=require('express'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const core=require('./v5-core'),documents=require('./v5-documents');
const legalAdvisory=require('./legal/advisory');
const documentCheck=require('./legal/document-check');
const payrollReview=require('./legal/payroll-review');
const legalSnapshot=require('./legal/snapshot');
const intelligence=require('./intelligence-core');
const knowledge=require('./knowledge-context');
const company=require('./legal/company').current;
const learning=require('./confirmed-learning'),{assertReview}=require('./review-core');
module.exports=function installV5(app,c){
 const router=express.Router(),file=path.join(c.dataDir,'v5-workspace.json');
 let space=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):({pzi:[],meetings:[],recipes:[],plans:[],resources:{workers:{},locations:{}},catalogReviews:[]});
 if(!space||Array.isArray(space)||typeof space!=='object')throw new Error('Neveljavna shramba V5.');
 for(const key of ['pzi','meetings','recipes','plans','catalogReviews'])space[key]||=[];space.resources||={workers:{},locations:{}};space.confirmedAliases||=[];
 knowledge.assertOwner(space);
 if(!Array.isArray(space.confirmedAliases))throw new Error('Neveljavna pravila podjetja.');
 space.confirmedAliases.forEach(r=>knowledge.assertOwner(r));
 // Each installation closes over its own authorized workspace, never the request body.
 const confirmedRules=()=>space.confirmedAliases;
 const analysisScope=(extra={})=>({catalog:c.catalog().items||[],confirmedRules:confirmedRules(),...extra});
 function writeRules(next){
  const updated={...space,...(company?{companyId:company.companyId}:{}),confirmedAliases:next};
  c.writeJSON(file,updated);
  Object.assign(space,updated);
 }
 const referenceReview=path.join(__dirname,'seeds','catalog-review-v5.json');
 if(!company&&!space.referenceReviewVersion&&fs.existsSync(referenceReview)){space.referenceReview=JSON.parse(fs.readFileSync(referenceReview,'utf8')).items;space.referenceReviewVersion=5;c.writeJSON(file,space);}
 const save=()=>c.writeJSON(file,space),wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(400).json(intelligence.failure(e));}};
 function legalCallOptions(body,profile){
  const options={jurisdiction:require('./legal/company').current?.taxJurisdiction||'SI'};
  for(const key of ['companyId','taxJurisdiction','currency','language','context'])if(Object.hasOwn(body||{},key))options[key]=body[key];
  const country=profile&&typeof profile.country==='string'?profile.country:(body&&typeof body.country==='string'?body.country:'');
  if(country)options.jurisdiction=country;
  if(Object.hasOwn(body||{},'jurisdiction'))options.jurisdiction=country&&country!==body.jurisdiction?'XX':body.jurisdiction;
  if(body&&typeof body.date==='string')options.date=body.date;
  return options;
 }
 function legalKind(profile){
  if(!profile||typeof profile!=='object'||Array.isArray(profile))return 'vat';
  if(typeof profile.country==='string'&&profile.country!=='SI')return 'cross_border';
  if(profile.issuerStatus==='exempt94-confirmed')return 'exempt';
  if(profile.construction76a===true)return 'reverse_charge';
  if(profile.housingReducedConfirmed===true)return 'reduced_95';
  return 'vat';
 }
 function safeLegal(kind,body,profile){
  try{return legalAdvisory.legalContext(kind,legalCallOptions(body,profile));}
  catch{return {ok:false,canIssue:false,requiresReview:true,source:null,sources:[],excerpt:'',citations:[],uncertainty:'Pravni pregled ni na voljo. Pregled je obvezen.',ruleVersion:'SI-2026'};}
 }
 function previewDocument(body,items,profile){
  const source=body&&typeof body==='object'&&!Array.isArray(body)?body:{};
  const kind=['invoice','advance','credit_note','proforma'].includes(source.documentKind)?source.documentKind:'invoice';
  const preview={documentKind:source.documentKind??kind,items:items.map(i=>({...i,vat:i.tax?.vat})),taxProfile:profile||{}};
  for(const key of ['date','jurisdiction','taxJurisdiction','companyId','currency','language','dueDate','paidDate','reference','paymentReference','payMethod','paymentMethod','paymentType']){
    if(typeof source[key]==='string')preview[key]=source[key];
  }
  for(const key of ['context','customer','previewTotals','pdfTotals','totals']){
    if(source[key]&&typeof source[key]==='object')preview[key]=source[key];
  }
  return preview;
 }
 function safeDocumentCheck(body){
  try{return documentCheck.checkDocument(body||{}, {purpose:'preview'});}
  catch{return {ok:false,canIssue:false,requiresReview:true,jurisdiction:null,date:null,documentKind:null,blockers:[{code:'invalid-query',ruleId:null,message:'Neveljavno povpraševanje.'}],warnings:[],legalText:'',legalClauses:[],totalsByRate:[],totals:{netCents:0,vatCents:0,grossCents:0,informativeVatCents:0},advisory:{ok:false,canIssue:false,requiresReview:true,source:null,sources:[],excerpt:'',citations:[],uncertainty:'Pravni pregled ni na voljo. Pregled je obvezen.',ruleVersion:'SI-2026'}};}
 }
 const context=()=>({catalog:c.catalog().items||[],projects:c.projects(),users:c.users(),settings:c.settings()});
 const state=()=>{const planned=new Set(c.plannedTasks());return ({...space,...(company?{referenceReview:[]}:{}),approvedLeaves:c.leaves().filter(l=>l.status==='approved').map(({email,from,to})=>({email,from,to})),settingsSummary:{vatIssuerStatus:c.settings().vatIssuerStatus||''},catalog:c.catalog().items,projects:c.projects(),people:Object.entries(c.users()).map(([email,u])=>({email,name:u.name||email,roles:u.roles||[]})),todos:c.todos().filter(t=>!t.done&&!t.planId&&t.audience!=='accountant'&&!planned.has(t.id))});};
 app.get('/finance/onedrive/callback',wrap(async(req,res)=>{
  const cookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ht_onedrive_state='))?.slice(18);
  res.clearCookie('ht_onedrive_state',{path:'/finance/onedrive',sameSite:'lax',httpOnly:true});res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
  await c.drive.personal.complete({state:String(req.query.state||''),code:typeof req.query.code==='string'?req.query.code:'',cookieState:cookie});res.redirect('/Finance.html?onedrive=connected');
 }));
 router.use(c.auth,c.finance);
 router.use(['/learning','/catalog','/materials','/journal-analysis','/recipes','/pzi','/interpret','/documents/import','/document-plan'],(req,res,next)=>{
  if(req.body){
    try{knowledge.assertOwner(req.body);}
    catch{return res.status(403).json({error:'COMPANY_SCOPE_MISMATCH'});}
  }
  res.set('Cache-Control','private, no-store');next();
 });
 router.use(['/tax-preview','/document-check','/document-issue','/payroll-review','/payroll-issue','/document-plan','/quote-document'],require('./legal/company').scopeRequest);
 router.post('/onedrive/connect',wrap(async(req,res)=>{
  if(!req.user.roles.some(r=>['Owner','CEO'].includes(r)))return res.sendStatus(403);
  const result=c.drive.personal.begin();res.cookie('ht_onedrive_state',result.state,{path:'/finance/onedrive',httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:600000});res.set('Cache-Control','no-store');res.json({url:result.url});
 }));
 router.get('/status',(req,res)=>res.json({version:'5.0.0',ai:{configured:false,visionConfigured:false,speechConfigured:false,provider:'none',label:'Ni na voljo'},storage:c.storage.status(),onedrive:c.drive.status(),taxRulesVersion:'SI-2026-reviewed-input-v1',taxSources:['https://spot.gov.si/sl/dejavnosti-in-poklici/dejavnosti/gradnja-stanovanjskih-in-nestanovanjskih-stavb','https://www.fu.gov.si/e_storitve/seznami_davcnih_zavezancev'],templates:'existing-housetech'}));
 const register=require('./customer-register').create(c.dataDir);
 // FURS is on-demand only. Stop the download when the requesting client disconnects.
 router.post('/customers/lookup',wrap(async(req,res)=>{
  const controller=new AbortController();
  const onClose=()=>{if(!res.writableEnded)controller.abort();};
  res.once('close',onClose);
  try{
   const result=await register.lookup(req.body?.query,{signal:controller.signal});
   if(!res.destroyed&&!controller.signal.aborted)res.json(result);
  }catch(error){if(!res.destroyed&&!controller.signal.aborted)throw error;}
  finally{res.removeListener('close',onClose);}
 }));
 router.get('/customers/register-status',(req,res)=>{
  if(!(req.user.roles||[]).some(r=>['Owner','CEO','finance'].includes(r)))return res.sendStatus(403);
  res.json(register.status());
 });
 const canMaintain=user=>user.roles.some(role=>['Owner','CEO'].includes(role));
 function ownReview(email){
  return (space.materialReviews||[]).find(r=>r.by===email)||
   (space.materialReview?.by===email?space.materialReview:null);
 }
 function saveReview(record){
  const reviews=(space.materialReviews||[]).filter(r=>r.by!==record.by&&r.revision===record.revision);
  const old=space.materialReview;
  if(old?.by&&old.by!==record.by&&old.revision===record.revision&&!reviews.some(r=>r.by===old.by))reviews.push(old);
  const next={...space,materialReviews:[...reviews,record],materialReview:null};
  c.writeJSON(file,next);
  Object.assign(space,next);
 }
 function requireReview(req){
  const review=ownReview(req.user.email);
  if(!review||req.body.reviewId!==review.id)throw Error('Pregled ni več aktiven. Ponovi analizo materiala.');
  knowledge.assertOwner(review);
  const material=require('./material-review');
  if(material.revision(c.materials(),context().catalog)!==review.revision)throw Error('Zaloga ali cenik se je spremenil. Ponovi pregled.');
  return review;
 }
 router.get('/catalog/references',(req,res)=>res.set('Cache-Control','private, no-store').json(company?[]:space.referenceReview||[]));
 router.get('/workspace',(req,res)=>{
  // Finance already has /catalog. Details of a PZI are fetched only on use.
  if(req.query?.view==='finance'){
   const {backend,connected}=c.storage.status();
   return res.set('Cache-Control','private, no-store').json({
    storage:{backend,connected},pzi:space.pzi.map(({id,name})=>({id,name})),recipes:space.recipes
   });
  }
  const {materialReviews,materialReview,materialAudit,materialUndo,...view}=state();
  res.set('Cache-Control','private, no-store').json(view);
 });
 // Local OCR only: image bytes never go to an external AI service.
 let photoOcrBusy=false;
 router.post('/document-photo',c.upload.single('photo'),wrap(async(req,res)=>{
  const f=req.file;
  if(!f)throw new Error('Izberi fotografijo popisa.');
  let busy=false;
  try{
   if(photoOcrBusy)throw new Error('Prepoznavanje že poteka. Poskusi znova.');
   if(f.size>10*1024*1024)throw new Error('Fotografija je lahko velika največ 10 MB.');
   photoOcrBusy=true;busy=true;
   const sharp=require('sharp');
   const image=sharp(f.path,{limitInputPixels:24000000});
   const meta=await image.metadata();
   if(!['jpeg','png','webp'].includes(meta.format))throw new Error('Podprte so fotografije JPG, PNG in WEBP.');
   const bytes=await image.rotate().resize({width:2200,height:2600,fit:'inside',withoutEnlargement:false}).grayscale().normalize().png().toBuffer();
   const {spawn}=require('node:child_process');
   const text=await new Promise((resolve,reject)=>{
    const child=spawn('tesseract',['stdin','stdout','-l','slv+eng','--psm','6'],{stdio:['pipe','pipe','pipe']});
    let out='',err='',done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new Error('Prepoznavanje fotografije je trajalo predolgo.'));},45000);
    child.on('error',()=>finish(new Error('Lokalni OCR ni nameščen. Na strežnik namesti Tesseract in jezika slv ter eng.')));
    child.stdout.on('data',b=>{out+=b.toString();if(out.length>100000){child.kill('SIGKILL');finish(new Error('Prepoznano besedilo je predolgo.'));}});
    child.stderr.on('data',b=>{if(err.length<2000)err+=b.toString();});
    child.stdin.on('error',()=>{});
    child.on('close',code=>finish(code===0?null:new Error('Lokalni OCR ni uspel. Preveri namestitev in jezika slv/eng.'),out.trim()));
    child.stdin.end(bytes);
   });
   if(!text)throw new Error('Na fotografiji ni bilo mogoče prepoznati besedila.');
   res.json({text});
  }finally{if(busy)photoOcrBusy=false;try{fs.unlinkSync(f.path);}catch{}}
 }));
 const transfers=require('./transfer-log'),transfer=transfers.open(c);
 const exporting=(kind,fn)=>wrap(async(req,res)=>{
  try{await fn(req,res,documents=>transfer.add(transfers.event(req.user.email,'prepared',{
   kind,count:documents.length,from:req.body.from,to:req.body.to,type:req.body.type||'all',ids:documents.map(d=>d.id)
  })));}
  catch(e){transfer.add(transfers.event(req.user.email,'failed',{kind,error:e.message.slice(0,250)}));throw e;}
 });
 router.use('/exports',require('./legal/company').scopeRequest);
 router.post('/exports/documents',exporting('zip',async(req,res,log)=>{
  const {documents}=require('./document-export').selection(c.docs(),req.body,'zip');
  res.json({documents,exportId:log(documents)});
 }));
 router.post('/exports/excel',exporting('excel',async(req,res,log)=>{
  const lib=require('./document-export'),{selected,documents}=lib.selection(c.docs(),req.body,'excel'),XLSX=require('@e965/xlsx');
  const book=XLSX.utils.book_new(),sheet=XLSX.utils.json_to_sheet(lib.exportRows(selected,documents));
  sheet['!autofilter']={ref:sheet['!ref']};
  sheet['!cols']=[42,20,16,14,30,18,16,16,16].map(wch=>({wch}));
  XLSX.utils.book_append_sheet(book,sheet,'Dokumenti');
  const buffer=XLSX.write(book,{type:'buffer',bookType:'xlsx'});
  log(documents);
  res.set('Cache-Control','private, no-store').attachment('Dokumenti-'+req.body.from+'-'+req.body.to+'.xlsx').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
 }));
 router.post('/exports/:id/result',wrap(async(req,res)=>{
  if(typeof req.body.completed!=='boolean')throw Error('Manjka stanje izvoza.');
  transfer.report(req.user.email,req.params.id,req.body.completed);res.json({ok:true});
 }));
 router.get('/learning/aliases',wrap(async(req,res)=>{res.json({rules:space.confirmedAliases});}));
 router.post('/learning/aliases',wrap(async(req,res)=>{
  const catalog=analysisScope().catalog;
  if(c.settings?.()?.aiLearning==='off')throw Error('Učenje je izklopljeno.');
  const rule=learning.createRule(req.body,catalog,space.confirmedAliases,req.user.email);
  knowledge.assertOwner(catalog.find(item=>item.id===rule.catalogId));
  if(company)rule.companyId=company.companyId;
  writeRules([...space.confirmedAliases,rule]);res.json({rule});
 }));
 router.post('/learning/aliases/:id/revoke',wrap(async(req,res)=>{
  if(req.body.confirmed!==true)throw new Error('Potrdi preklic pravila.');
  const rule=learning.revoke(space.confirmedAliases,req.params.id,req.user.email);writeRules(space.confirmedAliases.map(r=>r.id===rule.id?rule:r));res.json({rule});
 }));
 router.post('/document-plan',wrap(async(req,res)=>{
  if(!['offer','proforma'].includes(req.body.type))throw new Error('Spisek načrtovanih del je namenjen ponudbi ali predračunu.');
  const pzi=req.body.pziId?space.pzi.find(p=>p.id===req.body.pziId):null;
  if(req.body.pziId&&!pzi)throw new Error('Izbrani PZI ne obstaja.');
  const text=String(req.body.text||'').trim();
  if(text.length>100000)throw new Error('Razdeli spisek na manjše dele.');
  const {projectId,customerId,objectId}=req.body;
  if(req.body.choices&&!req.user?.roles?.some(role=>['Owner','CEO'].includes(role)))return res.status(403).json({error:'Razliko med popisom in zapiskom potrdi direktor.'});
  if(pzi&&((projectId&&pzi.projectId&&projectId!==pzi.projectId)||(customerId&&pzi.customerId&&customerId!==pzi.customerId)||
    (objectId&&pzi.objectId&&objectId!==pzi.objectId)))throw Error('Izbrani PZI pripada drugemu projektu, objektu ali stranki. Preveri izbiro.');
  let items=[],planQuestions=[],optionalItems=[],analysis,conflicts=[];
  if(pzi){
   knowledge.assertOwner(pzi);
   const proposal=intelligence.analyze('pzi-plan',{},analysisScope({pziItems:pzi.items}));
   items=proposal.result.items.map((i,index)=>({...i,objectId:i.objectId||pzi.objectId||'',sourceText:pzi.items[index].sourceText||i.description,sourceLine:pzi.items[index].sourceLine||index+1,sourcePziId:pzi.id,sourcePziLineId:pzi.items[index].id,source:'Načrtovani popis PZI: '+pzi.name}));
   analysis=proposal.analysis;planQuestions=proposal.result.questions;
  }
  if(!pzi&&!text)throw new Error('Vnesi spisek načrtovanih del ali izberi PZI.');
  if(text){
   const proposed=intelligence.analyze('document-plan',{text},analysisScope({materials:c.materials()}));
   const plan=proposed.result;
   const notes=plan.items.map(r=>({...r,source:'Zapisek',objectId:objectId||pzi?.objectId||''}));
   if(pzi){
    ({items,conflicts}=require('./quote-sources').combine(items,notes,req.body.choices));
   }else{items=notes;analysis=proposed.analysis;}
   planQuestions=[...planQuestions,...plan.questions];
   optionalItems=(plan.optionalItems||[]).map(r=>({...r,source:'Zapisek'}));
  }
  if(!items.length)throw new Error('V izbranem popisu ni postavk.');
  res.json({legalAdvisory:safeLegal('proforma',req.body,req.body.taxProfile),type:req.body.type,projectId:pzi?.projectId||projectId||'',customerId:pzi?.customerId||customerId||'',objectId:pzi?.objectId||objectId||'',items,optionalItems,conflicts,...(analysis?{analysis}:{}),questions:[...new Set([...planQuestions,...(items.some(i=>i.type!=='section'&&(i.qty==null||i.price==null))?['Dopolni manjkajoče načrtovane količine in cene.']:[])])]});
 }));
 router.post('/document-prepare',c.upload.array('files',5),(req,res)=>{
  for(const f of req.files||[])try{fs.unlinkSync(f.path);}catch{}
  res.status(501).json({error:'AI_UNAVAILABLE',message:'Funkcija ni na voljo brez zunanje AI.'});
 });
 router.use('/materials',(req,res,next)=>canMaintain(req.user)?next():res.sendStatus(403));
 const manager=require('./material-manager');
 const activeStock=()=>manager.sources(c.materials(),context().catalog);
 router.get('/materials/state',wrap(async(req,res)=>{
  const {materials,catalog}=activeStock();
  const current=ownReview(req.user.email),marker=space.materialUndo;
  const revision=require('./material-review').revision(c.materials(),context().catalog);
  const valid=current&&revision===current.revision;
  res.json({revision,items:manager.list(materials,catalog),materialReview:valid?current:null,
   materialAudit:(space.materialAudit||[]).slice(-100),materialUndo:marker?{id:marker.id,at:marker.at}:null});
 }));
 router.get('/materials/backup',wrap(async(req,res)=>{
  res.attachment('material-in-cenik.json').json({version:1,at:Date.now(),...activeStock()});
 }));
 router.post('/materials/review',wrap(async(req,res)=>{
  const review=require('./material-review'),{materials,catalog}=activeStock();
  const revision=review.revision(c.materials(),context().catalog);
  const single=req.body.materialId!=null||req.body.catalogId!=null;
  if(single&&req.body.revision!==revision)throw Error('Zaloga ali cenik se je medtem spremenil. Osveži seznam in znova preveri artikel.');
  const proposal=single?{result:{proposals:[manager.single(req.body,materials,catalog)],possibleMatches:[]}}:
   intelligence.analyze('material-review',{},analysisScope({catalog,materials}));
  const {proposals,possibleMatches}=proposal.result;
  const record={id:crypto.randomUUID(),revision,at:Date.now(),by:req.user.email,usedAI:false,single,analysis:proposal.analysis,proposals,possibleMatches,counts:{materials:materials.length,catalog:catalog.length,journals:c.jobs().length}};
  await c.storage.exclusive(()=>{if(review.revision(c.materials(),context().catalog)!==revision)throw new Error('Med pregledom se je spremenila zaloga ali cenik. Ponovi pregled.');saveReview(record);});res.json(record);
 }));
 const reviewedSources=rows=>require('./material-publication').amendedSources(rows,c.materials(),context().catalog);
 router.post('/materials/amend',wrap(async(req,res)=>{
  const review=requireReview(req),core=require('./material-review');
  const {source,id,field,value}=req.body;
  if(!['material','catalog'].includes(source)||typeof id!=='string'||typeof field!=='string'||typeof value!=='string')
   throw Error('Izberi manjkajoč podatek in vnesi vrednost.');
  const previous=review.proposals.find(r=>(source==='material'?r.materialIds:r.catalogIds).includes(id));
  if(!previous)throw Error('Izbrani vir ni v pregledu.');
  const amendments=[...(previous.amendments||[]),{source,id,field,value:value.trim()}];
  const {materials,catalog}=reviewedSources([{...previous,amendments}]);
  const [fresh]=core.proposals([previous],materials,catalog);
  const updated={...fresh,id:previous.id,selected:previous.selected,amendments};
  const next={...review,id:crypto.randomUUID(),proposals:review.proposals.map(r=>r===previous?updated:r)};
  saveReview(next);
  res.json(next);
 }));
 router.post('/materials/group',wrap(async(req,res)=>{
  const review=requireReview(req),core=require('./material-review');
  if(!Array.isArray(req.body.selectedIds))throw Error('Označi artikle za združitev.');
  const ids=new Set(req.body.selectedIds||[]),selected=review.proposals.filter(r=>ids.has(r.id));
  if(selected.length<2||selected.length!==ids.size||ids.size!==req.body.selectedIds.length)throw new Error('Izberi vsaj dva predloga, ki pomenita isti artikel.');
  const previous=selected[0],name=String(req.body.name||previous.name).trim();
  const {materials,catalog}=reviewedSources(selected);
  const grouped=core.proposals([{materialIds:selected.flatMap(r=>r.materialIds),catalogIds:selected.flatMap(r=>r.catalogIds),name,category:previous.category,reason:'Ročno izbrana združitev. Preveri model, enoto, ceno in dejansko zalogo.'}],materials,catalog)[0];
  grouped.amendments=selected.flatMap(r=>r.amendments||[]);
  grouped.selected=true;
  const next={...review,id:crypto.randomUUID(),proposals:[grouped,...review.proposals.filter(r=>!ids.has(r.id))]};
  saveReview(next);
  res.json(next);
 }));
 router.post(['/materials/preview','/materials/apply'],wrap(async(req,res)=>{
  const previewOnly=req.path==='/materials/preview';
  if(!previewOnly&&req.body.confirmed!==true)throw Error('Najprej potrdi pregled materiala.');
  const review=requireReview(req);
  if(!Array.isArray(req.body.selectedIds)||new Set(req.body.selectedIds).size!==req.body.selectedIds.length)throw Error('Preveri izbor predlogov.');
  const ids=new Set(req.body.selectedIds||[]),rows=review.proposals.filter(r=>ids.has(r.id)).map(r=>({...r}));if(!rows.length||rows.length!==ids.size)throw new Error('Izberi veljavne predloge.');
  const edits=req.body.edits||[];if(!Array.isArray(edits)||edits.length>rows.length||new Set(edits.map(e=>e.id)).size!==edits.length)throw new Error('Neveljavni popravki.');
  for(const edit of edits){
   knowledge.assertOwner(edit);
   const row=rows.find(r=>r.id===edit.id);
   if(!row)throw Error('Popravek ne pripada izbranemu predlogu.');
   const name=typeof edit.name==='string'?edit.name.trim():'';
   if(!name||name.length>300)throw Error('Vnesi veljaven naziv.');
   const price=edit.price===''?null:edit.price;
   if(price!==null&&(!Number.isFinite(price)||price<0))throw Error('Vnesi veljavno ceno.');
   const countedQty=edit.countedQty===''?null:edit.countedQty;
   if(countedQty!=null&&(!Number.isFinite(countedQty)||countedQty<0))throw Error('Prešteta zaloga mora biti nenegativna številka.');
   if(edit.uom!=null&&edit.uom!==row.uom)throw Error('Enote pri uskladitvi zaloge ne moreš spremeniti.');
   manager.attributes(row,edit);
   Object.assign(row,{name,price,targetKey:edit.targetKey,countedQty,priceConfirmed:edit.priceConfirmed===true});
  }

  const {materials,catalog}=reviewedSources(rows);
  const materialCore=require('./material-review');
  for(const row of rows){
   assertReview('stock-merge',row);
   materialCore.assertPriceChoice(row,materials,catalog);
   const options=materialCore.targets(materials.filter(m=>row.materialIds.includes(m.id)),catalog.filter(x=>row.catalogIds.includes(x.id)));
   if((options.length>1||row.targetKey)&&!options.some(x=>x.key===row.targetKey))throw Error('Izberi ciljni artikel v vsaki skupini.');
  }
  const preview=manager.preview({reviewId:review.id,rows,jobs:c.jobs(),docs:c.docs(),space,transactions:c.transactions()});
  if(previewOnly){
   materialCore.apply(rows,{materials,catalog,prices:c.materialPrices()},req.user.email,{requireTarget:true});
   return res.json(preview);
  }
  if((review.single||req.body.previewId!=null||rows.some(r=>r.attributes))&&req.body.previewId!==preview.previewId)
   throw Error('Predogled se ne ujema več s podatki. Ponovno preglej spremembe.');
  const result=c.publishMaterialReview({rows,email:req.user.email,space,file});
  res.json({published:rows.length,...result});
 }));
 router.post('/materials/undo',wrap(async(req,res)=>{
  if(req.body.confirmed!==true||!req.body.undoId||req.body.undoId!==space.materialUndo?.id)throw Error('Potrdi povrnitev zadnje uskladitve.');
  c.publishMaterialReview({restoreId:req.body.undoId,email:req.user.email,space,file});
  res.json({restored:true});
 }));
 router.post('/tax-preview',wrap(async(req,res)=>{
  const profile=req.body.taxProfile||{};
  const scope=require('./legal/registry').resolveLegalScope(legalCallOptions(req.body,profile));
  const items=scope.ok?core.evaluateTax(req.body.items||[],profile):(req.body.items||[]).map(row=>({...row,vat:null,tax:{vat:null,mode:'review',reason:'Za izbrano pristojnost ali valuto ni potrjene stopnje.'}}));
  res.json({items,legalAdvisory:safeLegal(legalKind(profile),req.body,profile),documentCheck:safeDocumentCheck(previewDocument(req.body,items,profile))});
 }));
 router.post('/document-check',wrap(async(req,res)=>{
  res.json(safeDocumentCheck(req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{}));
 }));
 router.post('/document-issue',wrap(async(req,res)=>{
  const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
  try{
    const result=documentCheck.assertDocumentCanIssue(body);
    res.json({ok:true,documentCheck:result});
  }catch(error){
    if(error&&(error.code==='document-blocked'||error.code==='immutable-document'))return res.status(400).json({error:error.code,documentCheck:error.result});
    throw error;
  }
 }));
 router.post('/payroll-review',wrap(async(req,res)=>{
  const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
  res.json(payrollReview.reviewPayroll(body));
 }));
 router.post('/payroll-issue',wrap(async(req,res)=>{
  const decision=payrollReview.payrollIssueDecision(req.body);
  res.status(decision.status).json(decision.body);
 }));
 router.post('/advance-preview',wrap(async(req,res)=>res.json(core.applyAdvances(req.body,c.docs()))));
 router.post('/archive-existing',(req,res,next)=>{if(!req.user.roles.some(r=>['Owner','CEO'].includes(r)))return res.sendStatus(403);next();},wrap(async(req,res)=>{if(req.body.confirmed!==true)throw new Error('Potrdi kopiranje datotek v OneDrive.');res.json(await c.drive.archiveExisting());}));
 router.get('/backup',wrap(async(req,res)=>{if(!(req.user.roles||[]).some(r=>['Owner','CEO'].includes(r)))return res.sendStatus(403);res.attachment('housetech-v5-backup.json').json(await c.storage.backup());}));
 router.post('/documents/import',c.upload.array('files',20),wrap(async(req,res)=>{
  knowledge.assertOwner(req.body||{});
  const all=[],errors=[];for(const f of req.files||[]){try{
   const rows=await documents.extract(f);
   if(!rows.length)errors.push({file:f.originalname,error:'Ni razpoznavnih tabel. Dopolni popis ročno.'});
   all.push(...rows);
  }catch(e){errors.push({file:f.originalname,error:e.message});}}
  const proposal=intelligence.analyze('catalog-review',{rows:all},analysisScope());
  res.json({items:all,proposals:proposal.result.proposals,analysis:proposal.analysis,errors,legalAdvisory:safeLegal('received',req.body)});
 }));
 router.post('/catalog/review',wrap(async(req,res)=>{
  const proposal=intelligence.analyze('catalog-review',{rows:req.body.items||[]},analysisScope());const {proposals}=proposal.result;space.catalogReviews.push({id:crypto.randomUUID(),at:Date.now(),by:req.user.email,proposals});save();res.json({proposals,analysis:proposal.analysis});
 }));
 router.post('/catalog/apply',wrap(async(req,res)=>{
  intelligence.confirm(req.body,'Potrdi pregled cenika.');
  const items=req.body.items||[];if(!Array.isArray(items))throw new Error('Neveljaven seznam postavk.');
  const selected=knowledge.create(analysisScope()).publication(items.filter(i=>i?.selected===true));const result=c.applyCatalog(selected,req.user.email);const gone=new Set(selected.map(i=>i.id).filter(Boolean));space.referenceReview=(space.referenceReview||[]).filter(row=>{if(row.id&&gone.has(row.id))return false;return !selected.some(i=>!i.id&&i.name===row.name&&i.uom===row.uom&&String(i.sourceRow)===String(row.sourceRow));});save();res.json({...result,referenceReview:space.referenceReview});
 }));
 router.post('/interpret',c.upload.single('image'),wrap(async(req,res)=>{
  knowledge.assertOwner(req.body||{});
  const text=String(req.body.text||'');
  const proposal=intelligence.analyze('interpret',{text,includeLabour:req.body.includeLabour===true||req.body.includeLabour==='true'},analysisScope({recipes:space.recipes,materials:c.materials?.()||[]}));const quote=proposal.result;
  const legalKindName=['proforma','advance','credit_note','invoice'].includes(req.body.type)?req.body.type:'invoice';
  res.json({...quote,questions:quote.questions,usedAI:false,analysis:proposal.analysis,legalAdvisory:safeLegal(legalKindName,req.body)});
 }));
 router.post('/journal-analysis',wrap(async(req,res)=>{
  const ids=new Set(req.body.jobIds||[]),jobs=c.jobs().filter(j=>ids.has(j.id));if(jobs.length>100)throw new Error('Razčleni največ 100 dnevnikov naenkrat.');
  const proposal=intelligence.analyze('journal-analysis',{},analysisScope({jobs}));
  res.json({items:proposal.result.items,analysis:proposal.analysis,legalAdvisory:safeLegal('invoice',req.body)});
 }));
 router.post('/recipes',wrap(async(req,res)=>{
  const row=req.body;if(row.confirmed!==true||!context().catalog.some(i=>i.id===row.catalogId))throw new Error('Izberi glavno postavko in potrdi sestavo.');
  if(!Array.isArray(row.parts)||!row.parts.length||row.parts.some(p=>!context().catalog.some(c=>c.id===p.catalogId)||!Number.isFinite(Number(p.perUnit))||Number(p.perUnit)<=0))throw new Error('Sestava potrebuje veljavne artikle in količine na enoto.');
  const recipe={id:crypto.randomUUID(),catalogId:row.catalogId,parts:row.parts.map(p=>({catalogId:p.catalogId,perUnit:Number(p.perUnit)})),confirmed:true,by:req.user.email,at:Date.now()};space.recipes=space.recipes.filter(r=>r.catalogId!==row.catalogId);space.recipes.push(recipe);save();res.json(recipe);
 }));
 const pziUpload=require('multer')({storage:require('multer').memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:0,parts:1}}).single('file');
 let pziReadBusy=false;
 router.post('/pzi/read', (req,res)=>{
  pziUpload(req,res,async err=>{
   if(err||!req.file)return res.status(400).json({error:'Izberi PDF ali TXT do 5 MB.'});
   if(pziReadBusy)return res.status(409).json({error:'Drug popis se še bere. Poskusi znova.'});
   pziReadBusy=true;try{
    const ext=path.extname(req.file.originalname).toLowerCase();let text;
    if(ext==='.txt')text=req.file.buffer.toString('utf8');
    else if(ext==='.pdf'){const layout=require('./pdf-layout');const pages=await layout.read(req.file);text=pages.map(page=>layout.rows(page).map(row=>row.text).join('\n')).join('\n');}
    else throw Error('Podprta sta PDF z besedilom in TXT.');
    if(!text.trim())throw Error('PDF nima berljivega besedila. Prilepi popis ali uporabi fotografijo besedilnega popisa.');
    if(text.length>100000)throw Error('Popis je predolg. Razdeli ga na manjše dele.');
    res.set('Cache-Control','no-store').json({text,analysis:intelligence.proposal('pzi-read',ext==='.pdf'?'pdf-text':'text-file')});
   }catch(e){res.status(400).json(intelligence.failure(e));}finally{pziReadBusy=false;}
  });
 });
 router.post('/pzi',wrap(async(req,res)=>{
  if(!c.projects().some(p=>p.id===req.body.projectId))throw new Error('Izberi projekt.');
  const date=String(req.body.date||'').trim();
  if(date&&!require('./journal-date').validDate(date))throw new Error('Preveri datum različice PZI.');
  const items=core.cleanItems(req.body.items||[]);if(!items.length)throw new Error('Dodaj popis PZI.');
  if(req.body.confirmed===true&&items.some(i=>!i.description.trim()||!i.uom||i.qty==null||i.qty<=0))throw Error('Potrdi opise, enote in pozitivne načrtovane količine. Cene lahko dopolniš pri predračunu.');
  items.forEach((i,index)=>{
   const raw=req.body.items[index];knowledge.assertOwner(raw);
   i.objectId ||= String(req.body.objectId||'');
   i.section=String(raw.section||'').trim().slice(0,200);
   if(typeof raw.includesInstallation==='boolean')i.includesInstallation=raw.includesInstallation;
   i.sourceLine=Number.isSafeInteger(raw.sourceLine)&&raw.sourceLine>0?raw.sourceLine:index+1;
   i.sourceText=String(raw.sourceText||i.description).slice(0,2000);
  });
  const pzi={id:crypto.randomUUID(),date,name:String(req.body.name||'PZI').slice(0,200),projectId:req.body.projectId,objectId:String(req.body.objectId||''),items,createdAt:Date.now(),by:req.user.email,analysis:intelligence.proposal('pzi','reviewed-project-lines')};space.pzi.push(pzi);save();res.status(201).json(pzi);
 }));
 router.patch('/pzi/:id',wrap(async(req,res)=>{
  const original=space.pzi.find(p=>p.id===req.params.id);if(!original)throw new Error('PZI ne obstaja.');const pzi=structuredClone(original);
  for(const input of req.body.items||[]){const row=pzi.items.find(i=>i.id===input.id);if(!row)throw new Error('Postavka PZI ne obstaja.');
   for(const key of ['qty','price','executedQty'])if(input[key]!==undefined){const n=core.amount(input[key]);if(n!=null&&(!Number.isFinite(n)||n<0))throw new Error('Neveljavna količina/cena.');row[key]=n;}
   row.confirmed=input.confirmed===true;
   if(input.confirmed===true){assertReview('pzi',row);row.confirmed=true;row.confirmedBy=req.user.email;row.confirmedAt=Date.now();}
  }space.pzi[space.pzi.indexOf(original)]=pzi;save();res.json(pzi);
 }));
 function billedQty(pziId,lineId){return c.docs().filter(d=>!/^storn/i.test(d.status||'')&&['invoice','credit'].includes(d.type)).reduce((sum,d)=>sum+(d.items||[]).filter(i=>i.sourcePziId===pziId&&i.sourcePziLineId===lineId).reduce((s,i)=>s+Number(i.qty)*(d.type==='credit'?-1:1),0),0);}
 router.get('/pzi/:id/balance',wrap(async(req,res)=>{const pzi=space.pzi.find(p=>p.id===req.params.id);if(!pzi)throw new Error('PZI ne obstaja.');res.json({...pzi,items:pzi.items.map(i=>({...i,billedQty:billedQty(pzi.id,i.id)}))});}));
 async function createDocument(input,req){
  // Hold the same queue as the editor from the duplicate check through PDF
  // preparation and storage. A retried request must see the preceding commit.
  const run=()=>createDraft(input,req);
  return c.withFinanceWrite?c.withFinanceWrite(run):run();
 }
 async function createDraft(input,req){
  const {type='offer',items,projectId,customerId,sourceKey,taxProfile}=input;
  if(!['offer','proforma','invoice','advance','internal'].includes(type))throw new Error('Neveljavna vrsta dokumenta.');
  const customer=c.customers().find(x=>x.id===customerId);if(!customer)throw new Error('Izberi stranko.');
  if(!Array.isArray(items)||!items.length||items.length>2000)throw new Error('Dodaj postavke dokumenta.');for(const item of items)assertReview('document-line',item);
  const requestShape=sourceKey?crypto.createHash('sha256').update(JSON.stringify([
   type,projectId||'',customerId,items.map(i=>[i.description,i.detail,i.qty,i.uom,i.price,i.kind,i.catalogId,i.taxCategory]),
   Object.entries(taxProfile||{}).sort(([a],[b])=>a.localeCompare(b))
  ])).digest('hex'):null;
  if(sourceKey){
   const old=c.docs().find(d=>d.sourceKey===sourceKey&&!/^storn/i.test(d.status||''));
   if(old){
    if(old.type!==type||old.customer?.id&&old.customer.id!==customerId||old.requestShape&&old.requestShape!==requestShape)
     throw Error('Ta zahteva je že shranjena z drugačnimi podatki. Odpri shranjeni dokument ali pripravi nov predlog.');
    return old;
   }
  }
  const evaluated=core.evaluateTax(items.map(i=>({...i,taxCategory:i.taxCategory||(i.kind==='MATERIAL'?'goods':'service')})),taxProfile||{});
  const rows=evaluated.map(i=>{if(!i.description?.trim()||i.qty==null||i.qty<=0||i.price==null||i.price<0)throw new Error('Pred dokumentom dopolni opise, količine in cene.');return {...i,id:crypto.randomUUID(),desc:i.description,discount:require('../web/finance-calc').createDocumentLineDiscount(),vat:i.tax.vat??0,refKind:i.kind==='MATERIAL'?'material':'service',refId:i.catalogId||''};});
  const totals=require('../web/finance-calc').createDocumentTotals(rows);
  const issuedOn=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const project=c.projects().find(p=>p.id===projectId),doc={id:crypto.randomUUID(),type,status:'Osnutek',no:'',date:issuedOn,customer:{...customer},projectId,project:project?.name||'',items:rows,totals,sourceKey,taxProfile,
   taxReview:evaluated.some(i=>i.tax.vat==null),vatMode:'mixed',ddvClause:core.taxClause(rows.map(i=>({...i,vat:i.tax.vat??0}))),settingsSnapshot:c.settings(),createdBy:req.user.email,ts:Date.now(),...(type==='advance'?{paidDate:issuedOn}:{})};
  Object.assign(doc,require('./legal/company').applyScope(doc));
  if(requestShape)doc.requestShape=requestShape;
  await c.addDoc(doc);return doc;
 }
 router.post('/pzi/:id/document',wrap(async(req,res)=>{
  const pzi=space.pzi.find(p=>p.id===req.params.id);if(!pzi)throw new Error('PZI ne obstaja.');const type=req.body.type||'offer',invoice=type==='invoice',execution=['invoice','internal'].includes(type);
  const items=pzi.items.filter(i=>!req.body.lineIds||req.body.lineIds.includes(i.id)).map(i=>{
   if(!i.confirmed)throw new Error('Potrdi postavke PZI pred prenosom v dokument.');
   if(execution&&i.executedQty==null)throw new Error('Za račun potrdi dejansko izvedeno količino.');
   return {...i,qty:execution?Math.max(0,i.executedQty-(invoice?billedQty(pzi.id,i.id):0)):i.qty,sourcePziId:pzi.id,sourcePziLineId:i.id,taxCategory:req.body.taxCategory||i.taxCategory|| (i.kind==='MATERIAL'?'goods':'service')};}).filter(i=>i.qty>0);
  if(!items.length)throw new Error('Ni preostalih potrjenih količin za dokument.');
  res.json(await createDocument({...req.body,type,items,projectId:pzi.projectId,sourceKey:`pzi:${pzi.id}:${type}:${crypto.createHash('sha256').update(JSON.stringify(items.map(i=>[i.id,i.qty,i.price]))).digest('hex')}`},req));
 }));
 router.post('/quote-document',wrap(async(req,res)=>{intelligence.confirm(req.body,'Potrdi pregled postavk.');
  const raw=req.body.items;
  if(!Array.isArray(raw)||!raw.length||raw.length>2000)throw new Error('Preveri seznam postavk.');
  for(const item of raw)assertReview('document-line',{...item,qty:core.amount(item?.qty),price:core.amount(item?.price)});
  res.json(await createDocument({...req.body,items:core.cleanItems(req.body.items),sourceKey:req.body.requestId?'quote:'+req.body.requestId:undefined},req));}));
 router.post('/settlement/:id/document',require('./legal/company').scopeRequest,(req,res)=>c.prepareInvoice(req,res));
 // No local transcription engine is available. Reject before storing any recording.
 router.post('/meeting',(req,res)=>{
  res.status(501).json({error:'AI_UNAVAILABLE',message:'Funkcija ni na voljo brez zunanje AI.'});
 });
 router.post('/meeting/:id/tasks',(req,res,next)=>{if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);next();},wrap(async(req,res)=>{const m=space.meetings.find(m=>m.id===req.params.id);if(!m)throw new Error('Sestanek ne obstaja.');if(req.body.confirmed!==true)throw new Error('Potrdi predlagana opravila.');const added=c.addTasks(m.tasks,m.projectId,m.id,req.user.email);res.json({added});}));
 router.post('/locations/search',(req,res)=>res.status(501).json({error:'ADDRESS_LOOKUP_UNAVAILABLE',message:'Funkcija ni na voljo brez zunanje AI.'}));
 router.put('/resources',(req,res,next)=>{if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);next();},wrap(async(req,res)=>{if(!req.body?.workers||!req.body?.locations)throw new Error('Manjkajo viri.');for(const l of Object.values(req.body.locations))if(l.lat!=null&&(!Number.isFinite(l.lat)||Math.abs(l.lat)>90)||l.lng!=null&&(!Number.isFinite(l.lng)||Math.abs(l.lng)>180))throw new Error('Neveljavna lokacija.');space.resources={workers:req.body.workers,locations:req.body.locations};save();res.json(space.resources);}));
 router.post('/plan',(req,res,next)=>{if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);next();},wrap(async(req,res)=>{
  const days=require('./planning-tools').candidateDays(req.body.days,Date.now(),c.holidays()),config=space.resources,projects=c.projects();const unavailable=c.availability(days);const workers=Object.entries(c.users()).filter(([email,u])=>require('./team-planner').eligible(u)).map(([email,u])=>({...config.workers?.[email],email,roles:u.roles,unavailable:unavailable[email]||[]}));
  const scheduled=new Set(c.plannedTasks());
  const tasks=c.todos().filter(t=>!t.done&&!t.planId&&t.audience!=='accountant'&&!scheduled.has(t.id)).map(t=>({...t,due:require('./planning-tools').dueDate(t.due),hours:req.body.taskDetails?.[t.id]?.hours??t.hours,requiredSkill:String(req.body.taskDetails?.[t.id]?.requiredSkill||t.requiredSkill||''),easyQuick:req.body.taskDetails?.[t.id]?.easyQuick===true,location:require('./planning-tools').locationFor(t,config.locations||{},projects)}));
  for(const t of tasks)if(!Number.isFinite(Number(t.hours))||Number(t.hours)<=0)t.hours=require('./team-planner').kind(t)==='work'?8:1;
  const plan={id:crypto.randomUUID(),...core.planTeams({tasks,workers,days,existing:c.bookings(days,config.locations||{}),maxDistanceKm:Number(req.body.maxDistanceKm)||40}),days,maxDistanceKm:Number(req.body.maxDistanceKm)||40,usedAI:false,automaticDays:!req.body.days?.length,createdAt:Date.now(),status:'predlog'};await c.storage.exclusive(()=>{space.plans.push(plan);save();});res.json(plan);
 }));
 router.post('/plan/:id/confirm',(req,res,next)=>{if(!req.user.roles.some(r=>['Owner','CEO','Admin','admin'].includes(r)))return res.sendStatus(403);next();},wrap(async(req,res)=>{const plan=space.plans.find(p=>p.id===req.params.id);if(!plan)throw new Error('Plan ne obstaja.');if(plan.status==='potrjen')return res.json(plan);if(req.body.confirmed!==true)throw new Error('Potrdi plan.');c.savePlan(plan.assignments,space.resources,plan.maxDistanceKm||40);plan.status='potrjen';plan.confirmedBy=req.user.email;save();res.json(plan);}));
 const legalRouter=express.Router();
 legalRouter.use(c.auth);
 legalRouter.use((req,res,next)=>{
  if(legalSnapshot.canReadCompliance(req.user))return next();
  return res.status(403).json({error:'Ni dovoljenja'});
 });
 legalRouter.get('/compliance',(req,res)=>{
  res.json(legalSnapshot.getComplianceOverview());
 });
 legalRouter.post('/snapshot/verify',(req,res)=>{
  try{
   const body=req.body;
   const record=body&&typeof body==='object'&&!Array.isArray(body)&&Object.hasOwn(body,'snapshot')?body.snapshot:undefined;
   res.json(legalSnapshot.verifySnapshot(record));
  }catch{
   res.json({ok:false,valid:false,reason:'verification-failed',errors:['unhandled']});
  }
 });
 app.use('/legal',legalRouter);
 app.use('/finance/v5/legal',legalRouter);
 app.use('/finance/v5',router);
 require('./v5-inbound-routes')(app,{...c,confirmedRules,transfer});
 return {confirmedRules,pzi:()=>space.pzi};
};
