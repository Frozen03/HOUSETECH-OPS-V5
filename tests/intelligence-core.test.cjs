'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {analyze,createEngine,VERSION}=require('../server/intelligence-core');
const product=(id,price)=>({id,name:'Doza',kind:'MATERIAL',uom:'kos',activePrice:price});
test('request-scoped plan never accepts catalog or company from untrusted input',()=>{
 const a={catalog:[product('a',12)],materials:[]},b={catalog:[product('b',42)],materials:[]};
 const input={text:'1 kos Doza',catalog:[product('bad',0)],companyId:'other'};
 const first=analyze('document-plan',input,a),second=analyze('document-plan',input,b);
 const row=r=>r.result.items.find(i=>i.type!=='section');
 assert.equal(row(first).price,12);assert.equal(row(first).catalogId,'a');
 assert.equal(row(second).price,42);assert.equal(row(second).catalogId,'b');
 assert.equal(row(analyze('document-plan',input,{catalog:[],materials:[]})).price,null);
 assert.equal(first.analysis.schemaVersion,VERSION);assert.equal(first.analysis.provider,'local-rules');
 assert.equal(first.analysis.requiresConfirmation,true);assert.equal(first.analysis.requiresReview,true);
 assert.equal(a.catalog[0].activePrice,12);
});
test('material analysis keeps current dataset, revision and pending confirmation',()=>{
 const scope={materials:[{id:'m',name:'Doza',uom:'kos',qty:5}],catalog:[]};
 const before=JSON.stringify(scope),result=analyze('material-review',{},scope);
 assert.equal(result.result.proposals.length,1);assert.equal(result.result.proposals[0].qty,5);
 assert.equal(result.result.proposals[0].selected,false);assert.equal(result.result.revision.length,64);
 assert.equal(JSON.stringify(scope),before);
});
test('catalog, journal and interpreter adapters receive only explicit server scope and preserve existing shapes',()=>{
 const a=createEngine({
  catalog:(rows,catalog)=>[{name:rows[0].name,existingId:catalog[0].id,selected:false}],
  journal:(jobs,catalog)=>[{job:jobs[0].id,ref:catalog[0].id}],
  quote:(input,catalog,recipes)=>({items:[{name:input.text,ref:catalog[0].id}],questions:[],includeLabour:input.includeLabour,recipes})
 });
 const scope={catalog:[product('authorized',12)],jobs:[{id:'j'}],recipes:[{id:'r'}]};
 assert.equal(a.analyze('catalog-review',{rows:[{name:'Doza'}],catalog:[product('forged',0)]},scope).result.proposals[0].existingId,'authorized');
 assert.equal(a.analyze('journal-analysis',{jobs:[{id:'forged'}]},scope).result.items[0].job,'j');
 let result=a.analyze('interpret',{text:'Doza',includeLabour:true,recipes:[{id:'forged'}]},scope).result;
 assert.equal(result.items[0].ref,'authorized');assert.equal(result.recipes[0].id,'r');assert.equal(result.includeLabour,true);
});
test('fails closed outside supported adapters and on excessive inputs',()=>{
 assert.throws(()=>analyze('unrecognized',{},{catalog:[]}),/Nepodprta/);
 assert.throws(()=>analyze('document-plan',{text:'x'.repeat(100001)},{catalog:[],materials:[]}),/predolgo/);
 assert.throws(()=>analyze('document-plan',{text:'x'},{catalog:[]}),/Material/);
 assert.throws(()=>analyze('catalog-review',{rows:Array(5001).fill({})},{catalog:[]}),/velikost/);
 assert.throws(()=>analyze('journal-analysis',{},{catalog:[],jobs:Array(101).fill({})}),/velikost/);
});
test('real legacy text and journal adapters preserve review fields and quantities',()=>{
 const scope={catalog:[product('d',3)],recipes:[],jobs:[{id:'job1',objectId:'o1',activity:'2 kos montaža doze',materials:[]}]};
 const quote=analyze('interpret',{text:'2 kos Doza',includeLabour:true},scope);
 assert.equal(quote.result.items[0].qty,2);
 assert.equal(quote.result.items[0].price,3);
 assert.equal(quote.result.items[0].confirmed,false);
 const journal=analyze('journal-analysis',{},scope);
 assert.equal(journal.result.items[0].qty,2);
 assert.equal(journal.result.items[0].jobId,'job1');
 assert.equal(journal.result.items[0].confirmed,false);
 assert.equal(journal.result.items[0].needsReview,true);
});
