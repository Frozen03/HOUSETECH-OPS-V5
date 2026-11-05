const {test}=require('node:test');
const assert=require('node:assert/strict');
const policy=require('../web/todo-policy');
const now=Date.parse('2026-11-04T12:00:00Z');
test('student cannot edit and can reopen only within two days',()=>{
  for(const role of ['študent','student']){
    const user={roles:[role]},todo={done:true,doneAt:now-2*86400000};
    assert.equal(policy.canEdit(user),false);
    assert.equal(policy.canReopen(todo,now-1,user),true);
    assert.equal(policy.canReopen(todo,now,user),false);
    assert.match(policy.transitionError(todo,false,now,user),/2 dni/);
    assert.throws(()=>policy.setDone(todo,false,now,user),/2 dni/);
    assert.equal(todo.done,true);
    assert.equal(policy.canReopen(todo,now,{roles:['zaposlen']}),true);
  }
});

test('reopening is allowed only during the first seven days after completion',()=>{
  assert.equal(policy.canReopen({done:true,doneAt:now},now),true);
  assert.equal(policy.canReopen({done:true,doneAt:now-policy.WEEK_MS+1},now),true);
  assert.equal(policy.canReopen({done:true,doneAt:now-policy.WEEK_MS},now),false);
  assert.equal(policy.canReopen({done:true,doneAt:now-policy.WEEK_MS-1},now),false);
  assert.equal(policy.canReopen({done:true,doneAt:'2026-11-03T12:00:00Z'},now),true);
  for(const doneAt of [null,undefined,'','invalid',now+1])assert.equal(policy.canReopen({done:true,doneAt},now),false);
});

test('completion is idempotent and does not renew an expired reopening period',()=>{
  const todo={done:false,doneAt:null};
  policy.setDone(todo,true,now);
  assert.equal(todo.doneAt,now);
  policy.setDone(todo,true,now+policy.WEEK_MS);
  assert.equal(todo.doneAt,now);
  assert.throws(()=>policy.setDone(todo,false,now+policy.WEEK_MS),/7 dni/);
  assert.equal(todo.done,true);
  policy.setDone(todo,false,now+1000);
  assert.equal(todo.doneAt,null);
  policy.setDone(todo,true,now+2000);
  assert.equal(todo.doneAt,now+2000);
});
