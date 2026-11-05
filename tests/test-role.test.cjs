const {test}=require('node:test'),assert=require('node:assert/strict');
const policy=require('../server/test-role');
test('production and Render disable role testing and restore real roles from old test sessions',()=>{
  const owner={roles:['Owner','CEO']};
  for(const env of [{NODE_ENV:'production'},{NODE_ENV:'production',RENDER:'false'},{NODE_ENV:'development',RENDER:'true'}]){
    assert.equal(policy.enabled(env),false);assert.equal(policy.allowed(owner,env),false);
    assert.deepEqual(policy.effective(owner,'zaposlen',env),['Owner','CEO']);
  }
  assert.equal(policy.enabled({NODE_ENV:'development'}),true);
});
test('only an enabled stored Owner can simulate roles without changing account roles',()=>{
  const owner={roles:['Owner','CEO']};
  for(const role of policy.roles)assert.deepEqual(policy.effective(owner,role),[role]);
  assert.deepEqual(owner.roles,['Owner','CEO']);
  assert.deepEqual(policy.effective(owner,null),owner.roles);
  for(const roles of [['CEO'],['zaposlen'],[],['TV']]){
    assert.equal(policy.allowed({roles}),false);
    assert.throws(()=>policy.effective({roles},'Owner'));
  }
  assert.throws(()=>policy.effective({...owner,disabled:true},'Owner'));
  assert.throws(()=>policy.effective(owner,'invented'));
});
