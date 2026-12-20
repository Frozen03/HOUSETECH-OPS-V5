const test=require('node:test'),assert=require('node:assert/strict');
const {review}=require('../server/review-core');
const date=v=>v==='2026-12-15';
test('received totals and missing amounts',()=>{const r={supplier:'Test',no:'1',date:'2026-12-15',net:100,vatAmount:22,amount:122};assert.equal(review('received',r,date).length,0);assert.ok(review('received',{...r,amount:''},date).length);assert.ok(review('received',{...r,amount:120},date).length);});
test('catalog requires price but allows explicit zero',()=>{const r={name:'Test',uom:'m',kind:'MATERIAL',proposedPrice:0};assert.equal(review('catalog',r,date).length,0);assert.ok(review('catalog',{...r,proposedPrice:''},date).length);});
