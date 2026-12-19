const test=require('node:test'),assert=require('node:assert/strict');
const {catalogProposal,validatePublication}=require('../server/catalog-review-core');
const {review}=require('../server/review-core');
const item={id:'a',name:'Kamera 8 MP',kind:'MATERIAL',uom:'kos',sku:'A',price:100,referenceCatalog:true,proposedPrice:100};
test('catalog retains separate SKU evidence and blocks destructive fallback',()=>{
 const other={...item,id:'b',sku:'B'};
 const p=catalogProposal([item,other],[item]);assert.equal(p.length,2);
 assert.equal(p[0].existingId,'a');assert.equal(p[1].existingId,null);
 assert.throws(()=>validatePublication([other],[item]),/identiteta/);
 assert.throws(()=>validatePublication([{...item,sku:undefined}],[item]),/identiteta/);
 assert.equal(validatePublication([item],[item])[0].existingId,'a');
 assert.throws(()=>validatePublication([item,item],[item]),/Več predlogov/);
});
test('review does not coerce missing values, booleans or arrays to zero',()=>{
 for(const bad of ['',null,false,[],{},'  ','0x10','Infinity'])assert.ok(review('catalog',{...item,proposedPrice:bad}).some(i=>i.field==='proposedPrice'));
 assert.deepEqual(review('catalog',{...item,proposedPrice:0}),[]);
 assert.ok(review('document-line',{description:'Delo',uom:'h',qty:1,price:null}).length);
 assert.ok(review('document-line',{description:'Delo',uom:'h',qty:0,price:0}).length);
});
