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
