const {test}=require('node:test'),assert=require('node:assert/strict');
const {review,similar}=require('../server/journal-duplicates');
const material={id:'cable',name:'Kabel NYM-J 3x2,5',qty:20,uom:'m'};
const fields={objectEntries:[{objectId:'a',activity:'Polaganje',materials:[material]},{objectId:'b',activity:'Montaža',materials:[material]}],materials:[]};
const job={id:'previous',email:'first@example.invalid',employee:'Prvi sodelavec',projectId:'p',dateISO:'2026-11-03',objectEntries:[{objectId:'a',materials:[material]}]};
const input={fields,projectId:'p',email:'second@example.invalid',jobs:[job]};
test('matches coworkers only within the same project and object, including historical days',()=>{
  const result=review(input);assert.equal(result.conflicts.length,1);
  assert.equal(result.conflicts[0].matches[0].date,'2026-11-03');
  assert.equal(review({...input,email:job.email}).conflicts.length,0);
  assert.equal(review({...input,projectId:'other'}).conflicts.length,0);
});
test('similar descriptions tolerate accents, separators and word order but preserve dimensions',()=>{
  assert.ok(similar({name:'Vtičnica dvojna bela'},{name:'Bela dvojna vticnica'}));
  assert.ok(similar({name:'Kabel NYM-J 3x2,5'},{name:'NYM J kabel 3 × 2.5'}));
  assert.ok(similar({name:'Kabel NYM J 3x2.5'},{name:'Kabel NYM J 3x2.5 bel'}));
  assert.equal(similar({name:'Kabel NYM J 3x2.5'},{name:'Kabel NYM J 3x1.5'}),false);
});
test('yes retains additional consumption; no removes only the flagged object material',()=>{
  const token=review(input).conflicts[0].token;
  const no=review({...input,decisions:{[token]:false}});
  assert.equal(no.fields.objectEntries[0].materials.length,0);
  assert.equal(no.fields.objectEntries[1].materials.length,1);
  assert.equal(no.fields.materials.length,1);
  assert.equal(no.fields.objectEntries[0].activity,'Polaganje');
  assert.equal(no.audit[0].additionalConsumption,false);
  const yes=review({...input,decisions:{[token]:true}});
  assert.equal(yes.fields.materials.length,2);
  assert.equal(yes.audit[0].additionalConsumption,true);
  assert.equal(review({...input,decisions:{[token]:'yes'}}).conflicts.length,1);
});
test('a changed previous entry invalidates the confirmation and unchanged edits need no review',()=>{
  const token=review(input).conflicts[0].token;
  const changed=structuredClone(job);changed.objectEntries[0].materials[0].qty=30;
  assert.equal(review({...input,jobs:[changed],decisions:{[token]:true}}).conflicts.length,1);
  const baseline={...fields,id:'own',email:input.email,projectId:'p'};
  assert.equal(review({...input,baseline,jobs:[job,baseline]}).conflicts.length,0);
});
test('legacy journals without object entries are reviewed and own material stays with its owner',()=>{
  const prior={...job,objectEntries:undefined,objectId:'a',materials:[material]};
  const legacy={objectId:'a',activity:'Delo',materials:[material]};
  assert.equal(review({...input,fields:legacy,jobs:[prior]}).conflicts.length,1);
  assert.equal(similar({...material,ownership:'own',ownerEmail:'one'},{...material,ownership:'own',ownerEmail:'two'}),false);
});
