const test=require('node:test');
const assert=require('node:assert/strict');
const {compile}=require('../server/settlement-editor');
const {invoiceFrom,project}=require('../server/settlement-profiles');
const {PDFParse}=require('pdf-parse');
const pdf=require('../server/settlement-pdf'),excel=require('../server/settlement-excel');
const doc={...compile({mode:'project',from:'2026-03-01',to:'2026-03-31',notes:'Zaupno',title:'Interni naslov',
 projects:[{name:'Drug projekt'}],sites:[{name:'Drug objekt'}],
 hours:[{id:'one',hours:2,uom:'kos',person:'Isto ime',personEmail:'prvi@example.invalid',description:'Delo A',purchaseUnit:11,saleUnit:24,sourceJobId:'zasebni-id',billable:true},
  {id:'two',hours:3,person:'Isto ime',description:'Delo B',purchaseUnit:5,saleUnit:20,billable:true}],
 additions:[{person:'Isto ime',personEmail:'drugi@example.invalid',description:'Dodatek B',amount:3}]}),
 createdBy:'author@example.invalid',lockedBy:'author@example.invalid'};
test('OBR-04 • identity is not inferred from a shared display name and other scopes are private',()=>{
 const view=project(doc,{profile:'individual',person:{name:'Isto ime',email:'prvi@example.invalid'}});
 assert.equal(view.hours.length,1);assert.equal(view.additions.length,0);
 assert.doesNotMatch(JSON.stringify(view),/Delo B|Drug projekt|Drug objekt|Zaupno|zasebni-id|author@|drugi@|Interni naslov/);
});
test('OBR-04 • an external work-only view has no prices, notes or names in JSON, PDF or Excel',async()=>{
 const view=project(doc,{profile:'external',groupBy:'project'});
 const forbidden=/Nabav|Prodaj|Zaupno|Isto ime|example.invalid|zasebni-id|Marža|Dodatek B|Fiksna plačila|24,00|Skupaj|Oseba/;
 assert.doesNotMatch(JSON.stringify(view),forbidden);
 assert.deepEqual(view.totals,{});
 assert.deepEqual(Object.keys(view.groups[0]),['key','hours']);
 const parser=new PDFParse({data:Buffer.from(pdf.create(view,{}).output('arraybuffer'))});
 try{const text=(await parser.getText()).text;assert.match(text,/Delo A/);assert.doesNotMatch(text,forbidden);}finally{await parser.destroy();}
 const book=excel.workbook(view,{});
 assert.deepEqual(book.worksheets.map(s=>s.name),['Povzetek','Popis dela','Grupiranje']);
 book.eachSheet(ws=>ws.eachRow(row=>row.eachCell(cell=>assert.doesNotMatch(cell.text,forbidden))));
 assert.throws(()=>project(doc,{profile:'external',groupBy:'person'}),/imen/);
});
test('OBR-04 • selected rows must be unique, complete and billable, keeping the original unit',()=>{
 const draft=invoiceFrom(doc,['one']);
 assert.equal(draft.items[0].uom,'kos');assert.equal(draft.totals.net,48);
 assert.equal(draft.items[0].vat,null);
 assert.throws(()=>invoiceFrom(doc,['one','one']),/večkrat/);
 for(const edit of [{billable:false},{description:' '},{hours:0},{saleUnit:null}])
  assert.throws(()=>invoiceFrom({...doc,hours:[{...doc.hours[0],...edit}]},['one']));
});
