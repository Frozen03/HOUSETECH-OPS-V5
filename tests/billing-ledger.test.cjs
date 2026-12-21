'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {ledger, validate} = require('../server/billing-ledger');

const actor = 'ceo@example.invalid';
const job = {
  id:'j', projectId:'p', objectId:'a', activity:'Preizkus', hours:2, serviceRate:31,
  materials:[{name:'Doza', qty:8, uom:'kos', price:0.63}]
};
const work = {
  jobId:'j', key:'work:j:a', projectId:'p', object:'A',
  description:'Preizkus', qty:2, uom:'h', price:31, vat:22
};
const material = {
  jobId:'j', key:'material:j:a:0', projectId:'p', object:'A',
  description:'Doza', qty:8, uom:'kos', price:0.63, vat:9.5
};
const report = {id:'r', number:'OBR-TEST', kind:'projects', updatedAt:7, work:[work], material:[material]};
function context(docs=[], overrides={}) {
  return structuredClone({
    jobs:[job], catalog:[], projects:[{id:'p', name:'Preizkusni projekt', customerId:'c'}],
    customers:[{id:'c', name:'Preskusna stranka'}], settings:{}, work:[report], editors:[], docs,
    ...overrides
  });
}
const create = (docs, overrides) => ledger(context(docs, overrides));
const request = {confirmed:true, itemIds:[work.key], revision:7, requestId:'first'};

test('a saved draft blocks copied work after renaming, with its material still available', () => {
  const {doc, created} = create().transfer('r', request, actor);
  assert.ok(created);
  assert.equal(doc.status, 'Osnutek');
  assert.equal(doc.no, '');
  assert.equal(doc.totals.net, 62);
  assert.deepEqual(doc.sourceJobIds, ['j']);
  assert.equal(doc.items[0].sourceLineKey, work.key);
  doc.items[0].desc = 'Drugo ime na računu';
  const copy = {...report, id:'copy', title:'Drug naslov', work:[{...work, description:'Drug opis', price:42}]};
  const next = create([doc], {work:[report,copy]});
  assert.deepEqual(next.list().map(r=>r.rows.map(x=>x.remaining)), [[0,8],[0,8]]);
  assert.deepEqual(next.unbilled(job).map(l=>l.key), [material.key]);
  assert.throws(()=>next.transfer('copy', request, actor), {status:409});
  const retry = next.transfer('r', request, actor);
  assert.equal(retry.created, false);
  assert.equal(retry.doc.id, doc.id);
  assert.equal(next.transfer('r', {...request,requestId:'other-tab'}, actor).doc.id, doc.id);
});

test('partial material reservations survive reload, do not consume labour and release on cancellation', () => {
  const pick = {confirmed:true, itemIds:[material.key], quantities:{[material.key]:5}};
  const {doc} = create().transfer('r', pick, actor);
  const remaining = docs => create(docs).list()[0].rows.map(r=>r.remaining);
  assert.deepEqual(remaining([doc]), [2,3]);
  assert.deepEqual(remaining([{...doc,items:[{...doc.items[0],qty:3}]}]), [2,5]);
  assert.deepEqual(remaining([]), [2,8]);
  assert.deepEqual(remaining([{...doc,status:'Stornirano'}]), [2,8]);
  const issued = {...doc, status:'Izdano', no:'TEST-1'};
  const credit = {...doc, type:'credit', id:'credit', status:'Izdano'};
  assert.deepEqual(remaining([issued,credit]), [2,3]);
  assert.throws(()=>create([issued]).transfer('r', pick, actor), {status:409});
  const second = create([issued]).transfer('r', {confirmed:true,itemIds:[material.key]}, actor).doc;
  assert.equal(second.items[0].qty, 3);
  assert.deepEqual(remaining([issued,second]), [2,0]);
});

test('a second settlement for just three remaining pieces uses the journal capacity', () => {
  const first = create().transfer('r', {
    confirmed:true, itemIds:[material.key], quantities:{[material.key]:5}
  }, actor).doc;
  const second = {...report, id:'r2', work:[], material:[{...material,qty:3}]};
  const next = create([{...first,status:'Izdano'}], {work:[second]});
  assert.equal(next.list()[0].rows[0].remaining, 3);
  const {doc} = next.transfer('r2', {confirmed:true,itemIds:[material.key]}, actor);
  assert.equal(doc.items[0].qty, 3);
});

test('legacy invoices resolve unambiguous rows, while a document-only journal needs review', () => {
  const old = {type:'invoice', status:'Izdano', sourceJobIds:['j']};
  assert.deepEqual(create([old]).unbilled(job), []);
  const legacy = {...old, items:[{desc:'Staro ime', sourceJobId:'j', qty:1, uom:'ura'}]};
  assert.deepEqual(create([legacy]).list()[0].rows.map(r=>r.remaining), [1,8]);
  const other = {id:'i', type:'internal', projectId:'p', items:[
    {id:'old', sourceJobIds:['j'], refKind:'material', desc:'Doza', qty:8, uom:'kos', price:0.63}
  ]};
  const {doc} = create([other]).transfer('i', {confirmed:true,itemIds:['old']}, actor);
  assert.equal(doc.items[0].sourceLineKey, material.key);
  assert.deepEqual(create([other,doc]).unbilled(job).map(l=>l.key), [work.key]);
});

test('manual row identity survives a copy while private and personal rows stay outside automatic billing', () => {
  const row = {id:'manual-1', billable:true, description:'Ročno', saleUnit:25, hours:1, uom:'h'};
  const privateRow = {...row, id:'private', billable:false};
  const editor = {id:'original', mode:'custom', hours:[row,privateRow], projects:[{id:'p'}]};
  const copy = {...editor,id:'copy',title:'Kopija',hours:[{...row,description:'Novo ime'}]};
  const editors = [editor,copy,{...editor,id:'personal',mode:'people'}];
  const first = create([], {editors,work:[]});
  assert.deepEqual(first.list().map(r=>r.id), ['original','copy']);
  assert.throws(()=>first.transfer('original',{confirmed:true,itemIds:['private']},actor));
  assert.throws(()=>first.transfer('personal',{confirmed:true,itemIds:['manual-1']},actor));
  const {doc} = first.transfer('original',{confirmed:true,itemIds:['manual-1']},actor);
  assert.equal(create([doc],{editors,work:[]}).list()[1].rows[0].remaining,0);
});

test('stale revision, changed customer, incompatible unit and unconfirmed transfer fail before issue', () => {
  for (const changes of [{revision:6},{customerId:'other'},{confirmed:false},{itemIds:[work.key,work.key]}]) {
    assert.throws(()=>create().transfer('r',{...request,...changes},actor));
  }
  const changed = {...report,work:[{...work,uom:'kos'}]};
  assert.throws(()=>create([],{work:[changed]}).transfer('r', request, actor));
  const mixed = create().transfer('r', {...request,itemIds:[work.key,material.key]}, actor).doc;
  assert.deepEqual(mixed.items.map(i=>i.vat), [22,9.5]);
  assert.deepEqual(mixed.sourceJobIds,['j']);
  assert.equal(mixed.totals.net,67.04);
});

test('changing a draft only reserves the difference and restores its immutable source metadata', () => {
  const {doc} = create().transfer('r', request, actor);
  const edited = structuredClone(doc);
  edited.no = 'predogled';
  edited.items[0].desc = 'Drugo ime';
  edited.items[0].qty = 1.5;
  delete edited.items[0].sourceLineKey;
  delete edited.items[0].sourceJobId;
  delete edited.items[0].sourceJobIds;
  edited.sourceJobIds = [];
  validate(context([doc]), [edited]);
  assert.equal(edited.no, '');
  assert.equal(edited.items[0].sourceLineKey, work.key);
  assert.deepEqual(edited.sourceJobIds, ['j']);
  assert.equal(edited.billingVersion, doc.billingVersion + 1);
  assert.equal(create([edited]).list()[0].rows[0].remaining, 0.5);
  assert.throws(()=>validate(context([edited]), [structuredClone(doc)]), {status:409});
  const changedSource = structuredClone(edited);
  changedSource.items[0].sourceLineKey = material.key;
  assert.throws(()=>validate(context([edited]), [changedSource]), {status:409});
  for (const change of [{customer:{id:'another'}},{projectId:'another'}]) {
    assert.throws(()=>validate(context([edited]), [{...edited,...change}]), {status:409});
  }
});

test('the issue check repeats quantity validation after another reservation or a corrected journal', () => {
  const {doc} = create().transfer('r', request, actor);
  const issue = {...doc, status:'Izdano', no:'TEST-1'};
  assert.throws(()=>validate(context([doc], {jobs:[{...job,hours:1}]}), [structuredClone(issue)]), {status:409});
  const reserved = {
    id:'other',type:'invoice',status:'Izdano',items:[{sourceJobId:'j',qty:1,uom:'h'}]
  };
  assert.throws(()=>validate(context([doc,reserved]), [structuredClone(issue),reserved]), {status:409});
  validate(context([doc]), [issue]);
  assert.equal(issue.no,'TEST-1');
  assert.equal(create([issue]).list()[0].rows[0].remaining,0);
});

test('two import paths cannot reserve the same hours despite different labels or line IDs', () => {
  const a = {id:'prepared',sourceJobId:'j',desc:'Delovni čas',qty:2,uom:'h',price:31};
  const b = {id:'journal',sourceJobIds:['j'],desc:'Delo / projekt',qty:2,uom:'h',price:31};
  for (const items of [[a,b],[b,a]]) {
    const doc = {id:'draft',type:'invoice',status:'Osnutek',items:structuredClone(items)};
    assert.throws(()=>validate(context(),[doc]),{status:409});
  }
  const doc = {id:'draft',type:'invoice',status:'Osnutek',items:[a]};
  validate(context(),[doc]);
  assert.equal(doc.items[0].sourceLineKey,work.key);
  assert.equal(doc.billingVersion,1);
  assert.equal(create([doc]).list()[0].rows[0].remaining,0);
});

test('confirmed split-object quantity survives issue, without granting an unconfirmed direct import', () => {
  const split = {...job, objectId:'', materials:[], objectEntries:[
    {objectId:'a', activity:'Preizkus'},
    {objectId:'b', activity:'Priklop'}
  ]};
  const splitReport = {...report,work:[{...work,qty:1,uom:null}],material:[]};
  const data = {jobs:[split],work:[splitReport]};
  const direct = {id:'direct',status:'Osnutek',type:'invoice',items:[{
    id:'test',sourceJobId:'j',sourceLineKey:work.key,desc:'Preizkus',qty:1,uom:'kos',price:31
  }]};
  assert.throws(()=>validate(context([],data),[direct]),{status:409});
  assert.throws(()=>create([],data).transfer('r',request,actor),{status:400});
  const {doc} = create([],data).transfer('r',{...request,units:{[work.key]:'kos'}},actor);
  const issue = {...doc,status:'Izdano',no:'TEST-2'};
  const exceeded = structuredClone(issue);
  exceeded.items[0].qty = 2;
  assert.throws(()=>validate(context([doc],data),[exceeded]),{status:409});
  const changedUnit = structuredClone(issue);
  changedUnit.items[0].uom = 'h';
  assert.throws(()=>validate(context([doc],data),[changedUnit]),{status:409});
  validate(context([doc],data),[issue]);
  assert.equal(issue.items[0].uom,'kos');
  assert.equal(create([issue],data).list()[0].rows[0].remaining,0);
});
