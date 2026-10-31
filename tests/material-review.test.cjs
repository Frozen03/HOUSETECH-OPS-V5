const {test}=require('node:test'),assert=require('node:assert/strict');
const review=require('../server/material-review'),{materialPermissions}=require('../server/worker-policy');
const materials=[{id:'a',name:'Kabel 3x1.5',qty:10,uom:'m',price:2,lastFullQty:20},{id:'b',name:'Kabel 3 x 1,5',qty:7,uom:'m',price:3,lastFullQty:15}];
const catalog=[{id:'ca',materialId:'a',name:materials[0].name,uom:'m',kind:'MATERIAL',activePrice:2,priceHistory:[{price:1}]},{id:'cb',materialId:'b',name:materials[1].name,uom:'m',kind:'MATERIAL',activePrice:3}];
test('confirmed material merge conserves stock, aliases and prices/history without mutating source',()=>{
 const rows=review.proposals([{materialIds:['a','b'],name:'Kabel 3 × 1,5',priceCatalogId:'cb',reason:'Preverjen isti artikel'}],materials,catalog);
 assert.equal(rows[0].selected,false);assert.equal(rows[0].qty,17);assert.equal(rows[0].price,3);assert.equal(rows[0].catalogIds.length,2);
 const result=review.apply(rows,{materials,catalog,prices:{a:2,b:3}},'owner');
 assert.equal(result.materials.length,1);assert.equal(result.materials[0].qty,17);assert.equal(result.materials[0].lastFullQty,35);assert.ok(result.materials[0].aliasIds.includes('b'));
 assert.equal(result.catalog.length,1);assert.equal(result.catalog[0].activePrice,3);assert.ok(result.catalog[0].priceHistory.some(h=>h.price===1));assert.equal(result.catalogAliases.cb,'ca');assert.equal(result.archived[0].mergedInto,'ca');
 assert.equal(materials[0].qty,10);assert.equal(catalog.length,2);assert.equal(result.prices.b,undefined);
});
test('material review rejects unknown ids, mixed units and overlapping AI groups',()=>{
 assert.throws(()=>review.proposals([{materialIds:['invented']}],materials,catalog),/neobstoječ/);
 assert.throws(()=>review.proposals([{materialIds:['a','b']}],[materials[0],{...materials[1],uom:'kos'}],catalog),/enot/);
 assert.throws(()=>review.proposals([{materialIds:['a']},{catalogIds:['ca']}],materials,catalog),/več predlogih/);
 assert.notEqual(review.revision(materials,catalog),review.revision([{...materials[0],qty:9},materials[1]],catalog));
});
test('catalog-only items become linked inventory with zero stock; services cannot be merged',()=>{
 const c={id:'c',kind:'MATERIAL',name:'Doza',uom:'kos',activePrice:1};const rows=review.proposals([{catalogIds:['c']}],[],[c]);
 const result=review.apply(rows,{materials:[],catalog:[c],prices:{}},'owner');assert.equal(result.materials[0].qty,0);assert.equal(result.catalog[0].materialId,result.materials[0].id);
 assert.throws(()=>review.proposals([{catalogIds:['work']}],[],[{...c,id:'work',kind:'STORITVE'}]));
});
test('stock permissions: owner/CEO/vodja manage, other workers move, finance is read-only',()=>{
 for(const role of ['Owner','CEO','vodja'])assert.deepEqual(materialPermissions({roles:[role]}),{manage:true,move:true,view:true});
 for(const role of ['Admin','admin','zaposlen','sp','s.p.','študent','student'])assert.equal(materialPermissions({roles:[role]}).move,true);
 for(const role of ['racunovodja','finance'])assert.equal(materialPermissions({roles:[role]}).move,false);
});
