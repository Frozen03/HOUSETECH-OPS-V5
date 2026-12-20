'use strict';
// Read-only analysis contract. Scope comes exclusively from the authenticated
// server instance; user-supplied catalog, companyId or provider is never used.
// No cross-request cache, network, model invocation or persistence here.
const knowledge=require('./knowledge-context');
const VERSION=1;
function array(value,label,max){
 if(!Array.isArray(value)||value.length>max)throw new Error(label+' presega dovoljeno velikost ali ni seznam.');
 return value;
}
function text(value,max){
 if(typeof value!=='string'||value.length>max)throw new Error('Vhodno besedilo ni veljavno ali je predolgo.');
 return value;
}
function proposal(kind,source,issues=[]){
 if(!kind||!source||!Array.isArray(issues))throw new Error('Analiza potrebuje vrsto in vir.');
 return {schemaVersion:VERSION,kind,provider:'local-rules',source,knowledge:knowledge.sources,
  stage:'review',requiresReview:true,requiresConfirmation:true,issues};
}
function envelope(kind,result,source){
 return {result,analysis:proposal(kind,source)};
}
function failure(error,code='REVIEW_FAILED'){
 const message=error.message||'Pregleda ni mogoče dokončati.';
 return {error:message,message,code,issues:Array.isArray(error.issues)?error.issues:[{field:'',severity:'error',message}]};
}
function confirm(body,message){
 if(body?.confirmed!==true)throw Object.assign(new Error(message||'Potrdi pregled.'),{
  issues:[{field:'confirmed',severity:'error',message:message||'Potrdi pregled.'}]
 });
}
function bankReview(transactions,errors){
 const issues=errors.map(e=>({field:'file',source:e.file,severity:'error',message:e.error}));
 for(const t of transactions)if(!t.duplicate&&t.matchStatus==='review')
  issues.push({field:'match',id:t.id,source:t.sourceFile,severity:'warning',message:'Ujemanje ni enolično. Plačilo ostane odprto.'});
 return proposal('bank','bank-statement/open-documents',issues);
}
function settlementReview(report){
 return proposal('settlement','authorized-journals/company-catalog',(report.issues||[]).map(message=>({field:'items',severity:'error',message})));
}
function importReview(batch){
 const issues=(batch.errors||[]).map(e=>({field:'file',source:e.file,message:e.error,severity:'error'}));
 const open=batch.rows.filter(r=>!r.applied&&!r.rejected&&(!r.duplicate||batch.purpose==='issued-documents'));
 const info=proposal(batch.purpose,batch.sourceType|| (batch.rows.some(r=>r.remote)?'onedrive':'uploaded-files'),issues);
 if(!open.length)Object.assign(info,{stage:batch.rows.length?'closed':'failed',requiresReview:false,requiresConfirmation:false});
 return info;
}
function createEngine(adapters={}){
 // Injectable adapters are for local testing, not supplied by HTTP clients.
 const plan=adapters.plan||((input,catalog,materials,rules,ctx)=>require('./planned-quote').prepare(input,catalog,materials,rules,ctx.lookup));
 const material=adapters.material||((materials,catalog)=>{
  const review=require('./material-review');
  return {revision:review.revision(materials,catalog),proposals:review.proposals(review.exactGroups(materials,catalog),materials,catalog),possibleMatches:review.possibleMatches(materials,catalog)};
 });
 const catalog=adapters.catalog||((rows,existing)=>require('./v5-documents').catalogProposal(rows,existing));
 const journal=adapters.journal||((jobs,existing,ctx)=>jobs.flatMap(j=>require('./v5-core').workFromJournal(j,existing,ctx)));
 const quote=adapters.quote||((input,existing,recipes,ctx)=>{
  const core=require('./v5-core');
  const parsed=require('./planned-quote').prepare(input.text,existing,[],[],ctx.lookup);
  const rows=parsed.items.filter(i=>i.type!=='section');
  const result=core.composeQuote(rows,{includeLabour:input.includeLabour===true,recipes,catalog:existing});
  return {...result,optionalItems:parsed.optionalItems,questions:[...new Set([...parsed.questions,...result.questions])]};
 });
 function analyze(kind,input,scope){
  if(!input||typeof input!=='object'||Array.isArray(input)||!scope||typeof scope!=='object'||Array.isArray(scope))throw new Error('Manjka kontekst analize.');
  const existing=array(scope.catalog,'Cenik',50000);
  const ctx=knowledge.create(scope);
  switch(kind){
   case 'pzi-plan':{
    const rows=array(scope.pziItems,'Popis PZI',2000);
    rows.forEach(ctx.check);
    return envelope(kind,ctx.pzi(require('./v5-core').cleanItems(rows)),'authorized-pzi/company-catalog');
   }
   case 'document-plan':
    return envelope(kind,plan(text(input.text,100000),existing,array(scope.materials,'Material',50000),scope.confirmedRules||[],ctx),'field-notes/company-catalog');
   case 'material-review':
    return envelope(kind,ctx.materialNotes(material(array(scope.materials,'Material',50000),existing)),'company-material/catalog');
   case 'catalog-review':
    return envelope(kind,{proposals:ctx.catalogNotes(catalog(ctx.catalogRows(array(input.rows,'Predlog cenika',5000)),existing))},'imported-rows/company-catalog');
   case 'journal-analysis':
    const jobs=array(scope.jobs,'Dnevniki',100);
    for(const job of jobs){
      ctx.check(job);
      for(const entry of job.objectEntries||[])ctx.check(entry);
    }
    return envelope(kind,{items:journal(jobs,existing,ctx)},'authorized-journals/company-catalog');
   case 'interpret':
    const recipes=array(scope.recipes,'Sestave',5000);
    recipes.forEach(ctx.check);
    return envelope(kind,quote({text:text(input.text,120000),includeLabour:input.includeLabour===true},existing,recipes,ctx),'field-notes/company-catalog');
   default:throw new Error('Nepodprta vrsta analize.');
  }
 }
 return Object.freeze({analyze});
}
const engine=createEngine();
module.exports={VERSION,proposal,bankReview,settlementReview,failure,confirm,importReview,createEngine,analyze:engine.analyze};
