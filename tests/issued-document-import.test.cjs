const test=require('node:test'),assert=require('node:assert/strict'),d=require('../server/issued-document-import');
test('recognizes labeled fields without inferring issuer or totals',()=>{const r=d.parse('Ponudba P-123\nKupec: Primer d.o.o.\nDatum izdaje: 17.12.2026\nSkupaj brez DDV: 100,00\nDDV: 22,00\nSkupaj z DDV: 122,00');assert.deepEqual(d.clean(r),{type:'offer',no:'P-123',customerName:'Primer d.o.o.',date:'2026-12-17',dueDate:'',net:100,vatAmount:22,amount:122});assert.throws(()=>d.clean(d.parse('neznan dokument')));});
test('refuses incomplete or inconsistent values and preserves zero or negative totals',()=>{const r={type:'credit',no:'D-42',customerName:'Test',date:'2026-12-17',net:-100,vatAmount:0,amount:-100};assert.equal(d.clean(r).net,-100);assert.throws(()=>d.clean({...r,amount:-120}));assert.throws(()=>d.clean({...r,net:''}));assert.equal(d.key(r),'credit|d-42|2026');});
test('confirmed historical import uses original number, actual reconciled lines and status',()=>{
 const calc=require('../web/finance-calc').issuedDocumentTotals,source={uploadedOriginal:'test.pdf',sourceFile:'original.pdf',importHash:'test'};
 const row={type:'invoice',no:'R-77',customerName:'Primer',date:'2025-12-17',net:100,vatAmount:22,amount:122,paymentStatus:'Izdano'};
 const lines=[{desc:'Primer storitev',uom:'h',qty:2,price:50,discount:0,vat:22}];
 const doc=d.toDocument(row,lines,source,null,'test',calc);assert.equal(doc.no,'R-77');assert.equal(doc.external,true);assert.equal(doc.importedOriginal,'test.pdf');assert.equal(doc.totals.gross,122);assert.equal(doc.status,'Izdano');assert.throws(()=>d.toDocument(row,[{...lines[0],vat:''}],source,null,'test',calc));assert.throws(()=>d.toDocument({...row,amount:121},lines,source,null,'test',calc));assert.throws(()=>d.toDocument({...row,paymentStatus:'Plačano',paidDate:''},lines,source,null,'test',calc));
});
test('historical credit preserves the expected sign convention',()=>{const calc=require('../web/finance-calc').issuedDocumentTotals;const row={type:'credit',no:'D-77',customerName:'Primer',date:'2025-12-17',net:-100,vatAmount:-22,amount:-122,paymentStatus:'Izdano'};const doc=d.toDocument(row,[{desc:'Dobropis storitve',uom:'h',qty:2,price:50,vat:22}],{uploadedOriginal:'test.pdf'},null,'test',calc);assert.equal(doc.totals.gross,122);});

test('FIN-X01 padded series retain identity, attachment requires the same amounts and date',()=>{
 const row={type:'invoice',no:'005/2025',date:'2025-03-10',customerName:'Kupec',net:100,vatAmount:22,amount:122};
 const doc={type:'invoice',no:'5/2025',date:row.date,customer:{name:'Kupec'},totals:{net:100,vat:22,gross:122}};
 assert.ok(d.canAttach(doc,row));
 for(const patch of [{date:'2025-03-11'},{net:101,vatAmount:21},{type:'proforma'},{no:'005/2026'},{customerName:'Druga'}])assert.equal(d.canAttach(doc,{...row,...patch}),false);
 assert.notEqual(d.key({...row,no:'AC005/2025'}),d.key({...row,no:'AC5/2025'}));
});
