const test=require('node:test'),assert=require('node:assert/strict');
const {invoice}=require('../server/ubl-invoice'),{ubl}=require('../server/invoice-analysis');
const settingsSnapshot={companyName:'Hiša & dom',companyVat:'SI12345678',address:'Testna 1',post:'1000 Ljubljana',iban:'SI59191000000000000'};
const customer={name:'Kupec <A>',post:'1000 Ljubljana',address:'Ulica 1'};
const items=[{desc:'Kabel & stikalo <A>',qty:2,price:50,vat:22,uom:'kos',discount:10},{desc:'Druga vrstica',qty:1,price:20,vat:9.5,uom:'m'}];
const doc={settingsSnapshot,customer,items,type:'invoice',status:'Izdano',date:'2026-03-01',serviceDate:'2026-02-28',dueDate:'2026-03-15',no:'008/2026',totals:{net:110,vat:21.7,gross:131.7}};
test('FIN-X04 UBL round trip includes the original number, multiple tax rates, escaped text, allowance and reference',()=>{
 const xml=invoice(doc),row=ubl(xml);
 assert.equal(row.no,doc.no);assert.equal(row.reference,'SI00 8-2026');assert.equal(row.balanceDue,131.7);
 assert.equal(row.vatAmount,21.7);assert.equal(row.items[0].net,90);assert.equal(row.items[0].name,items[0].desc);
 assert.equal(row.items[1].uom,'MTR');assert.equal(row.serviceDate,doc.serviceDate);
 assert.equal(row.supplier,settingsSnapshot.companyName);assert.match(xml,/Kupec &lt;A&gt;/);
 assert.equal((xml.match(/<cac:TaxSubtotal>/g)||[]).length,2);
});
test('FIN-X04 reject faulty parties, invalid schema, types, unit, totals, repeated elements and tampered XML',()=>{
 for(const patch of [{type:'offer'},{status:'Osnutek'},{customer:{}},{currency:'USD'},{items:[{...items[0],uom:'foo'},items[1]]},{totals:{...doc.totals,gross:1}},{advanceDocIds:['av']},{settingsSnapshot:{...settingsSnapshot,iban:'bad'}}])assert.throws(()=>invoice({...doc,...patch}));
 const xml=invoice(doc);
 for(const [a,b] of [['Invoice-2','Fake-2'],['131.70','130.70'],['>90.00</cbc:LineExtensionAmount>','>89.00</cbc:LineExtensionAmount>'],['>1</cbc:ID>','>2</cbc:ID>'],['<cbc:IssueDate>','<cbc:ID>9</cbc:ID><cbc:IssueDate>'],['CommonBasicComponents-2','Other'],['currencyID="EUR"','currencyID="USD"'],['unitCode="C62"',''],['<Invoice ','<!DOCTYPE x><Invoice ']]){const bad=xml.replace(a,b);assert.notEqual(bad,xml);assert.throws(()=>ubl(bad),a);}
});
