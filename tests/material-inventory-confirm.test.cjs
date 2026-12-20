const test=require('node:test'),assert=require('node:assert/strict'),review=require('../server/material-review');
test('manual combination sums stock and counted quantity makes an explicit audit adjustment',()=>{
 const materials=[{id:'m1',name:'Kabel NYM-J 3x2,5',uom:'m',qty:5,lastFullQty:10},{id:'m2',name:'Kabel NYM-J 3x2,5',uom:'m',qty:8,lastFullQty:10}];
 const catalog=[{id:'c1',kind:'MATERIAL',materialId:'m1',name:'Kabel NYM-J 3x2,5',uom:'m',activePrice:2},{id:'c2',kind:'MATERIAL',materialId:'m2',name:'Kabel NYM-J 3x2,5',uom:'m',activePrice:2}];
 const row=review.proposals([{materialIds:['m1','m2'],catalogIds:['c1','c2']}],materials,catalog)[0];assert.equal(row.qty,13);
 const input={materials,catalog,prices:{}};
 const unchanged=review.apply([row],input,'test');assert.equal(unchanged.materials[0].qty,13);assert.equal(unchanged.adjustments.length,0);
 const counted=review.apply([{...row,countedQty:11}],input,'test');assert.equal(counted.materials[0].qty,11);assert.equal(counted.adjustments[0].qtyDelta,-2);assert.equal(counted.adjustments[0].qtyBefore,13);assert.equal(materials[0].qty,5);
 assert.throws(()=>review.apply([{...row,countedQty:-1}],input,'test'));
});
test('confirmed explicit count can be zero',()=>{const materials=[{id:'id',name:'Artikel',uom:'kos',qty:4,lastFullQty:4}];const row=review.proposals([{materialIds:['id']}],materials,[])[0];assert.equal(review.apply([{...row,countedQty:0}],{materials,catalog:[],prices:{}},'test').materials[0].qty,0);});
