'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildSettlement} = require('../server/settlement-core');
const {linesForJob, resolveLine} = require('../server/billing-sources');

const job = {
  id: 'j', projectId: 'p', email: 'worker@example.invalid', dateISO: '2026-11-02',
  hours: 2, serviceRate: 31, activity: 'Preizkus',
  materials: [{name: 'Doza', qty: 8, price: '0,63', uom: 'kos'}]
};

test('one journal has one hourly source regardless of the path or edited title', () => {
  const lines = linesForJob(job);
  assert.equal(lines.length, 2);
  const [work, material] = lines;
  assert.deepEqual(work, {key:'work:j:', jobId:'j', kind:'work', description:'Preizkus', objectId:'', qty:2, uom:'h', price:31});
  assert.equal(work.qty * work.price, 62);
  assert.equal(material.price, 0.63);
  assert.equal(material.qty, 8);
  for (const row of [
    {sourceLineKey:work.key, desc:'Spremenjen naslov'},
    {key:work.key, jobId:'j', refKind:'service'},
    {sourceJobId:'j', description:'Novo ime', uom:'ura'},
    {sourceJobIds:['j'], refKind:'journal', desc:'Delo / projekt', uom:'h'}
  ]) assert.equal(resolveLine(lines, row), work);
  assert.equal(resolveLine(lines, {sourceJobIds:['j'], uom:'kom', qty:5}), material);
  assert.equal(linesForJob({...job, activity:'Drug naziv'})[0].key, work.key);
});

test('project settlement keys distinguish objects, clauses and original material positions', () => {
  const j = {...job, objectEntries:[
    {objectId:'a', activity:'Montaža 3 kos; Priklop 2 kos', materials:[
      {name:'Odpisano', qty:0}, {name:'Doza', qty:5, uom:'kos', price:0}
    ]},
    {objectId:'b', activity:'Polaganje 4,5 m', materials:[{name:'Doza', qty:3, uom:'kos'}]}
  ], materials:[{name:'Doza', qty:3, uom:'kos', price:0.63, objectId:'b'}]};
  const before = structuredClone(j);
  const report = buildSettlement({kind:'projects', from:j.dateISO, to:j.dateISO}, {jobs:[j], users:{}, projects:[], settings:{}});
  const lines = linesForJob(j);
  assert.deepEqual(lines.map(l=>l.key), [...report.work, ...report.material].map(l=>l.key));
  assert.deepEqual(lines.map(l=>l.qty), [3,2,4.5,5,3]);
  assert.deepEqual(lines.slice(-2).map(l=>l.price), [0,0.63]);
  assert.equal(resolveLine(lines, {sourceJobId:'j', refKind:'material', desc:'Doza'}), null);
  assert.equal(resolveLine(lines, {sourceJobId:'j', refKind:'material', objectId:'b'}), lines[4]);
  assert.equal(resolveLine(lines, {sourceJobId:'j', desc:'Priklop 2 kos', uom:'kos'}), lines[1]);
  assert.equal(resolveLine(lines, {sourceLineKey:'material:j:a:1', desc:'Preimenovano'}), lines[3]);
  assert.deepEqual(j, before);
});

test('conflicting or missing references require review instead of consuming another source', () => {
  const lines = linesForJob(job);
  for (const row of [
    {}, {uom:'h'}, {sourceJobId:'j'}, {sourceJobIds:['j','other']},
    {sourceJobId:'j', sourceLineKey:'work:missing:'},
    {sourceJobId:'other', key:'work:j:'}, {sourceJobId:'j', jobId:'other'},
    {sourceLineKey:'work:j:', refKind:'material'}, {sourceLineKey:'work:j:', uom:'kos'},
    {sourceLineKey:'work:j:', objectId:'a'}, {sourceLineKey:'work:j:', key:'material:j::0'}
  ]) assert.equal(resolveLine(lines, row), null, JSON.stringify(row));
});

test('unallocated hours are not multiplied by the number of objects or operations', () => {
  const unassigned = linesForJob({...job, objectEntries:[
    {objectId:'a', activity:'Preizkus'}, {objectId:'b', activity:'Priklop'}
  ]}).filter(l=>l.kind==='work');
  assert.deepEqual(unassigned.map(l=>l.qty), [null,null]);
  const [hourly] = linesForJob({...job, activity:'2 h montaže'});
  assert.equal(hourly.price, 31);
  assert.equal(hourly.qty, 2);
  assert.equal(linesForJob({...job, activity:'', hours:undefined, durationHours:'1,5'})[0].qty, 1.5);
  assert.equal(linesForJob({...job, hours:undefined, fromMin:60, toMin:180})[0].qty, 2);
  assert.deepEqual(linesForJob({...job,id:''}), []);
});

test('a conflicting text breakdown cannot exceed the recorded hours', () => {
  const timed = activity => linesForJob({...job, activity}).filter(l=>l.kind==='work').map(l=>l.qty);
  assert.deepEqual(timed('Preizkus 1 h; Montaža 1 h'), [1,1]);
  assert.deepEqual(timed('Preizkus 2 h; Montaža 2 h'), [0,0]);
  assert.deepEqual(timed('Montaža 5 h'), [0]);
});

test('keep private costs off invoices, even as price references, and retain source positions', () => {
  const mat = {name:'Preskus', qty:2, uom:'kos'};
  const privateRow = {...mat, ownership:'own', price:9, objectId:'a'};
  const lines = linesForJob({...job, materials:[privateRow], objectEntries:[{
    objectId:'a', activity:'Preizkus',
    materials:[privateRow, {...mat, billable:false}, {...mat, internalOnly:true}, mat]
  }]});
  assert.equal(lines.length, 2);
  assert.equal(lines[1].key, 'material:j:a:3');
  assert.equal(lines[1].price, null);
  assert.equal(resolveLine(lines, {sourceLineKey:'material:j:a:0'}), null);
  assert.throws(() => linesForJob({...job, tenantId:'foreign'}), /COMPANY_SCOPE_MISMATCH/);
});
