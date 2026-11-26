const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../web/finance.js'),'utf8');
const start=src.indexOf('  function roundMoney(');
const end=src.indexOf('  function emptyDoc()',start);
assert.ok(start>=0 && end>start);
const api=new Function('state','toNum','recalcItem',src.slice(start,end)+'return {calcTotals,vatBreakdown};')({items:[]},Number,r=>({net:r.net}));
test('FIN-002 rounds VAT once per rate',()=>{
 assert.deepEqual(api.calcTotals([{net:.03,vat:22},{net:.03,vat:22}]),{net:.06,vat:.01,gross:.07});
});
test('FIN-002 separates rates',()=>{
 assert.deepEqual(api.calcTotals([{net:100,vat:22},{net:100,vat:9.5}]),{net:200,vat:31.5,gross:231.5});
});
test('FIN-002 supports negative deductions',()=>{
 assert.deepEqual(api.calcTotals([{net:-100,vat:22}]),{net:-100,vat:-22,gross:-122});
});
