const test=require('node:test');
const assert=require('node:assert/strict');
const {compile}=require('../server/settlement-editor');
const pdf=require('../server/settlement-pdf');
const excel=require('../server/settlement-excel');
const {PDFParse}=require('pdf-parse');
const company={name:'Preizkus izpisa'};
test('OBR-03 • round Excel rows to cents and never count pieces as hours',async()=>{
 const doc=compile({mode:'project',from:'2026-04-01',to:'2026-04-30',
  hours:[{hours:12,uom:'kos',purchaseUnit:0.11,saleUnit:1.1234},{hours:2,purchaseUnit:3,saleUnit:4}],
  materials:[{qty:3,uom:'m',purchaseUnit:1.111,saleUnit:1.2345}]});
 const stats=pdf.figures(doc);
 assert.equal(stats.hours,2);assert.equal(stats.grand,25.18);
 assert.equal(pdf.peopleRows(doc)[0].rate,null);
 const wb=excel.workbook(doc,company);
 assert.match(wb.getWorksheet('Popis dela').getCell('E4').numFmt,/kos/);
 assert.equal(wb.getWorksheet('Popis dela').getCell('I4').formula,'ROUND(E4*H4,2)');
 assert.equal(wb.getWorksheet('Material').getCell('G4').result,3.7);
 for(const sheet of wb.worksheets){
  assert.equal(sheet.pageSetup.orientation,'landscape');
  assert.equal(sheet.pageSetup.printTitlesRow,'1:3');
  assert.match(sheet.headerFooter.oddFooter,/Stran/);
 }
});
test('OBR-03 • very long notes retain their ending and context on continuation pages',async()=>{
 const doc=compile({mode:'custom',periodFrom:'2026-04-01',periodTo:'2026-04-30',
  hours:[{hours:1,purchaseUnit:3,saleUnit:5}],notes:'Pojasnilo k obračunu.\n'.repeat(115)+'KONEC-IZPISA'});
 const parser=new PDFParse({data:Buffer.from(pdf.create(doc,company).output('arraybuffer'))});
 try{
  const result=await parser.getText();
  assert.ok(result.total>=3);
  assert.match(result.pages.at(-1).text,/KONEC-IZPISA/);
  for(const page of result.pages)assert.match(page.text,/Skupaj/);
 }finally{await parser.destroy();}
});
