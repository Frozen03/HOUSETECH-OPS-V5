const test=require('node:test'),assert=require('node:assert/strict');
const {receipt,payment,protectedRows}=require('../server/receipt-fx');
const bank=require('../server/bank-match');
const input={sourceFormat:'UBL',supplier:'Vendor',no:'REF-55',date:'2026-03-01',currency:'USD',amount:10.35,net:10.35,vatAmount:0,reference:'REF-55'};
const edits={fxRate:'1,125',fxDate:'2026-02-27',fxSource:'Testni vir'};
const doc={...receipt(input,edits,'owner'),id:'1',status:'Odprto'};
const tx={type:'out',currency:'EUR',amount:9.29,reference:'REF-55',date:input.date,payerPayee:input.supplier};
const confirm={fxConfirmed:true,feeEUR:0,bookedEUR:9.2,debitedEUR:9.29};
test('FIN-X03 original, EUR valuation, settlement, variance and inclusive fee stay distinct',()=>{
 assert.equal(doc.amount,9.20);assert.equal(doc.fx.amount,10.35);assert.equal(doc.fx.currency,'USD');
 assert.equal(doc.fx.source,edits.fxSource);assert.equal(doc.fx.date,edits.fxDate);
 const p=payment(doc,tx,confirm,'owner');
 assert.equal(p.paidEUR,9.29);assert.equal(p.differenceEUR,0.09);
 const q=payment(doc,tx,{...confirm,feeEUR:'0,04'},'owner');
 assert.equal(q.differenceEUR,0.05);assert.equal(q.paidEUR,9.25);assert.equal(q.debitedEUR,9.29);
 const vat=receipt({...input,net:9,vatAmount:1.35},edits,'owner');
 assert.equal(vat.net,8);assert.equal(vat.vatAmount,1.2);
});
test('FIN-X03 blocks missing provenance, altered originals, invalid rates, changed or unconfirmed payments',()=>{
 for(const patch of [{fxRate:''},{fxRate:-1},{fxRate:0},{fxRate:'NaN'},{fxSource:' '},{fxDate:'2026-03-02'},{currency:'EUR'},{amount:12,net:12}])
  assert.throws(()=>receipt(input,{...edits,...patch},'owner'));
 for(const patch of [{fxConfirmed:false},{feeEUR:-0.01},{feeEUR:10},{debitedEUR:9.28},{bookedEUR:10}])assert.throws(()=>payment(doc,tx,{...confirm,...patch},'owner'));
 assert.equal(protectedRows([doc],[{...doc,amount:0}]),false);assert.equal(protectedRows([doc],[]),false);
 assert.equal(protectedRows([],[doc]),false);
 assert.equal(protectedRows([{...doc,missing:undefined}],[doc]),true);
 assert.throws(()=>receipt({...input,currency:'EUR'},{...edits,currency:'USD'},'owner'));
});
test('FIN-X03 matched partner, date, reference and exact amount still require a human selection',()=>{
 const exact={...tx,amount:doc.amount},result=bank.match(exact,[doc,{...doc,id:'2'}]);
 assert.equal(result.status,'review');assert.equal(result.candidates.length,2);
 for(const key of ['partner','datum','sklic','znesek'])assert.ok(result.candidates[0].signals.includes(key));
 assert.equal(bank.match(exact,[doc]).status,'review');assert.equal(bank.match(tx,[doc]).candidates[0].deltaEUR,0.09);
});
