const test=require('node:test'),assert=require('node:assert/strict');
const {cleanDraft}=require('../server/import-review-draft');
test('draft accepts only editable scalar fields and never changes source or applied rows',()=>{
 const batch={purpose:'received',rows:[{id:'one',amount:20},{id:'two',applied:true}]};
 const result=cleanDraft(batch,{selectedIds:['one'],edits:{one:{amount:'',supplier:'Edited',importHash:'bad',applied:true},two:{amount:'15'}}});
 assert.equal(result.edits.one.amount,'');assert.equal(result.edits.one.supplier,'Edited');assert.equal(result.edits.one.importHash,undefined);assert.equal(result.edits.two,undefined);assert.equal(batch.rows[0].amount,20);
 assert.throws(()=>cleanDraft(batch,{selectedIds:['two'],edits:{}}),/spremenil/);
 assert.throws(()=>cleanDraft(batch,{selectedIds:['one'],edits:{one:{amount:{}}}}),/vrednost/);
});
