const {test}=require('node:test'),assert=require('node:assert/strict'),{rank}=require('../server/material-usage');
test('material order counts real movements and legacy journal use without counting the same job twice',()=>{
 const materials=[{id:'a',name:'A',qty:10000},{id:'b',name:'B',qty:1},{id:'c',name:'C',aliasNames:['Old C']}];
 const tx=[{materialId:'b',qtyDelta:-1,ts:1,source:{jobId:'j'}},{materialId:'b',qtyDelta:2,ts:2},{materialId:'a',qtyDelta:0,ts:5}];
 const jobs=[{id:'j',materials:[{id:'b',name:'B',qty:1}]},{id:'legacy',ts:3,materials:[{name:'Old C',qty:100}]},{id:'own',materials:[{id:'a',name:'A',qty:4,ownership:'own'}]}];
 const sorted=rank(materials,tx,jobs);assert.deepEqual(sorted.map(m=>m.id),['b','c','a']);assert.deepEqual(sorted.map(m=>m.usageCount),[2,1,0]);assert.equal(materials[0].usageCount,undefined);
});
