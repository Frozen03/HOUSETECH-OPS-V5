'use strict';
// Read-only analysis contract. Scope comes exclusively from the authenticated
// server instance; user-supplied catalog, companyId or provider is never used.
// No cross-request cache, network, model invocation or persistence here.
const VERSION=1;
function array(value,label,max){
 if(!Array.isArray(value)||value.length>max)throw new Error(label+' presega dovoljeno velikost ali ni seznam.');
 return value;
}
function text(value,max){
 if(typeof value!=='string'||value.length>max)throw new Error('Vhodno besedilo ni veljavno ali je predolgo.');
 return value;
}
function envelope(kind,result,source){
 return {result,analysis:{schemaVersion:VERSION,kind,provider:'local-rules',source,requiresReview:true,requiresConfirmation:true}};
}
function createEngine(adapters={}){
 // Injectable adapters are for local testing, not supplied by HTTP clients.
 const plan=adapters.plan||((input,catalog,materials,rules)=>require('./planned-quote').prepare(input,catalog,materials,rules));
 const material=adapters.material||((materials,catalog)=>{
  const review=require('./material-review');
  return {revision:review.revision(materials,catalog),proposals:review.proposals(review.exactGroups(materials,catalog),materials,catalog),possibleMatches:review.possibleMatches(materials,catalog)};
 });
 const catalog=adapters.catalog||((rows,existing)=>require('./v5-documents').catalogProposal(rows,existing));
 const journal=adapters.journal||((jobs,existing)=>jobs.flatMap(j=>require('./v5-core').workFromJournal(j,existing)));
 const quote=adapters.quote||((input,existing,recipes)=>{
  const core=require('./v5-core');
  return core.composeQuote(core.parsedLines(input.text,existing),{includeLabour:input.includeLabour===true,recipes,catalog:existing});
 });
 function analyze(kind,input,scope){
  if(!input||typeof input!=='object'||Array.isArray(input)||!scope||typeof scope!=='object'||Array.isArray(scope))throw new Error('Manjka kontekst analize.');
  const existing=array(scope.catalog,'Cenik',50000);
  switch(kind){
   case 'document-plan':
    return envelope(kind,plan(text(input.text,100000),existing,array(scope.materials,'Material',50000),scope.confirmedRules||[]),'field-notes/company-catalog');
   case 'material-review':
    return envelope(kind,material(array(scope.materials,'Material',50000),existing),'company-material/catalog');
   case 'catalog-review':
    return envelope(kind,{proposals:catalog(array(input.rows,'Predlog cenika',5000),existing)},'imported-rows/company-catalog');
   case 'journal-analysis':
    return envelope(kind,{items:journal(array(scope.jobs,'Dnevniki',100),existing)},'authorized-journals/company-catalog');
   case 'interpret':
    return envelope(kind,quote({text:text(input.text,120000),includeLabour:input.includeLabour===true},existing,array(scope.recipes,'Sestave',5000)),'field-notes/company-catalog');
   default:throw new Error('Nepodprta vrsta analize.');
  }
 }
 return Object.freeze({analyze});
}
const engine=createEngine();
module.exports={VERSION,createEngine,analyze:engine.analyze};
