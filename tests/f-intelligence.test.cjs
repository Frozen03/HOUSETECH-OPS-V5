'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const engine=require('../server/intelligence-core');
test('F1 imported reviews identify actual source, file errors and open rows without changing the source',()=>{
 const batch={purpose:'received',rows:[{remote:{itemId:'id'}}],errors:[{file:'a.pdf',error:'Check'}]};
 const before=structuredClone(batch),meta=engine.importReview(batch);
 assert.equal(meta.source,'onedrive');assert.equal(meta.stage,'review');assert.equal(meta.requiresConfirmation,true);
 assert.equal(meta.issues[0].source,'a.pdf');assert.deepEqual(batch,before);
 batch.rows[0].applied=true;assert.equal(engine.importReview(batch).stage,'closed');
 assert.equal(engine.importReview({...batch,rows:[]}).stage,'failed');
});
test('F1 only explicit confirmation passes, errors retain legacy text and field',()=>{
 for(const confirmed of [1,false,'true',null])assert.throws(()=>engine.confirm({confirmed}),e=>{
  const result=engine.failure(e);return result.error===e.message&&result.issues[0].field==='confirmed';
 });
 assert.doesNotThrow(()=>engine.confirm({confirmed:true}));
});
const {assertReview,review}=require('../server/review-core');
test('F2 strict row validation preserves zero and rejects blank and invalid values before publication',()=>{
 const line={name:'A',qty:1,uom:'kos',price:0,vat:0,discount:0};
 for(const kind of ['pzi','document-line']){
  assertReview(kind,line);
  for(const bad of [{price:''},{qty:null},{vat:' '},{discount:101},{name:9},{uom:''}]){
   assert.throws(()=>assertReview(kind,{...line,...bad}),e=>e.issues[0].field===Object.keys(bad)[0]);
  }
 }
 assertReview('stock-merge',{...line,qty:0,price:null});
 assert.throws(()=>assertReview('stock-merge',{...line,countedQty:' '}));
 assert.throws(()=>assertReview('customers',{name:12}));
 assert.throws(()=>assertReview('bank',{amount:1,type:'in',currency:'EUR',date:'2026-02-29'}));
 const doc={type:'credit',no:'A',customerName:'C',date:'2026-02-01',net:-10,vatAmount:0,amount:-10};
 assertReview('issued-documents',doc);
 assert.equal(review('issued-documents',{...doc,amount:null})[0].field,'amount');
});
test('F5 price comparison, missing identity, quantity conservation and unchanged journal history',()=>{
 const lib=require('../server/material-review');
 const materials=[{id:'m',name:'Sensor',model:'A',qty:1,uom:'kos',price:0},{id:'n',name:'Sensor',qty:3,uom:'kos',price:4}];
 const journals=[{materials:structuredClone(materials)}],before=structuredClone(journals);
 const prepare=()=>lib.proposals([{materialIds:['m','n']}],materials,[]);
 assert.deepEqual(prepare()[0].comparison.missing,['model']);
 assert.throws(()=>lib.apply(prepare(),{materials,catalog:[],prices:{}},'test'),/identiteto/);
 materials[1].model='B';assert.throws(prepare,/identitet/);
 materials[1].model='A';assert.deepEqual(prepare()[0].comparison.prices,[0,4]);
 const result=lib.apply(prepare(),{materials,catalog:[],prices:{},journals},'test');
 assert.equal(result.materials[0].qty,4);assert.deepEqual(journals,before);
 assert.equal(materials[1].price,4);assert.equal(materials[0].qty,1);
});
test('F7 bank requires the reviewed evidence and the same reviewer, ambiguous invoices remain open',()=>{
 const match=require('../server/bank-match').match;
 const receipt={amount:80,currency:'EUR',type:'out',reference:'ABC-001',sourceFile:'probe.xml',id:'tx'};
 const doc={no:'ABC-001',amount:80,status:'Odprto',id:'p'};
 assert.equal(match(receipt,[doc,{...doc,id:'q'}]).status,'review');
 const row={...receipt,matchStatus:'review'};
 const proposal=engine.bankReview([row],[]);
 assert.equal(proposal.requiresConfirmation,true);assert.equal(proposal.issues[0].source,'probe.xml');
 let now=10;const previews=require('../server/bank-preview').create(()=>now);
 previews.remember('a',[row],[]);
 assert.equal(previews.verify('a',[row],[]).size,0);
 assert.throws(()=>previews.verify('b',[row],[]));
 assert.throws(()=>previews.verify('a',[{...row,reference:'forged'}],[]));
 now+=31*60*1000;assert.throws(()=>previews.verify('a',[row],[]));
 const settlement=engine.settlementReview({issues:['Check amount']});
 assert.equal(settlement.issues[0].severity,'error');assert.equal(settlement.requiresReview,true);
});
test('F8 corrections are scoped, traceable and reversible without tax or payment overrides',()=>{
 const learning=require('../server/confirmed-learning'),rules=[];
 const input={from:'Old',to:'New',confirmed:true,source:'Line 2'};
 for(const change of [{vat:0},{tax:{mode:'reverse'}},{type:'legal'},{paidDate:'2026-02-01'},{confirmed:false},{source:''}])
  assert.throws(()=>learning.correction({...input,...change}));
 const correction=learning.correction({...input,companyId:'ignored',price:1});
 assert.equal(correction.price,undefined);
 learning.record(rules,correction,'one','local',1);learning.record(rules,correction,'one','local',2);
 assert.equal(rules.length,1);assert.equal(rules[0].companyId,'local');
 learning.record(rules,{...correction,to:'Third'},'two','local',3);
 assert.equal(rules[1].previousId,rules[0].id);assert.equal(rules[0].to,'New');
 assert.equal(rules[0].revokedAt,3);assert.equal(rules[0].revokedBy,'two');
 const revoked=learning.revoke(rules,rules[1].id,'owner',4);
 assert.equal(revoked.source,'Line 2');assert.equal(revoked.revokedBy,'owner');
 assert.equal(revoked.revokedAt,4);
 assert.throws(()=>learning.createRule({...input,alias:'Probe',vat:0},[],[],'test'),/davčnih/);
});
test('F9 approximate EV wording flags a repeat for review only within a single scope',()=>{
 const {prepare}=require('../server/planned-quote');
 const catalog=[{id:'p',name:'Polnilnica',kind:'MATERIAL',activePrice:575,uom:'kos'}];
 const rows=text=>prepare(text,catalog).items.filter(i=>i.type!=='section');
 const first='Predprirpava polnilnice 2x',second='Priprava polnilce';
 const pair=rows(first+'\n'+second);
 assert.deepEqual(pair.map(r=>r.qty),[2,null]);
 assert.ok(pair.every(r=>r.possibleDuplicate && r.kind==='STORITVE' && !r.catalogId && r.price===null));
 for(const text of ['Sklop: A\n'+first+'\nSklop: B\n'+second,first+'\nPriprava polnilnice v garaži',first+'\nDobava polnilnice']){
  const separate=rows(text);
  assert.equal(separate.length,2);
  assert.ok(separate.every(r=>!r.possibleDuplicate));
 }
});
