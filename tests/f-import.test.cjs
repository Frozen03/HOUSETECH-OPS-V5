'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const files=require('../server/import-files');
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ht-test-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return async(name,data)=>{
  const file={originalname:name,path:path.join(dir,name)};
  await fs.writeFile(file.path,data);return file;
 };
}
const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>AB-1</ID></Invoice>';
test('F6-02 validates XML kind, PDF completeness and internal workbook contents',async t=>{
 const make=await fixture(t),X=require('@e965/xlsx'),book=X.utils.book_new();
 X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['Naziv','Enota','Cena'],['Test','kos',0]]),'Cenik');
 const sheet=await make('sheet.xlsx',X.write(book,{type:'buffer',bookType:'xlsx'}));
 assert.ok(await files.inspect(sheet,'catalog'));
 assert.equal((await require('../server/v5-documents').extract(sheet))[0].price,0);
 assert.ok(await files.inspect(await make('test.xml',xml),'received'));
 for(const text of ['<other/>','<!DOCTYPE x>'+xml,'<Invoice/>'])await assert.rejects(files.inspect(await make('other.xml',text),'received'));
 await assert.rejects(files.inspect(sheet,'received'));
 await assert.rejects(files.inspect(await make('incomplete.pdf','%PDF-1.6'),'received'));
 assert.throws(()=>files.checkRange({'!ref':'A1:XFD1048576'}));
 const zip=new (require('adm-zip'))();zip.addFile('xl/workbook.xml',Buffer.alloc(500000));
 await assert.rejects(files.inspect(await make('large.xlsx',zip.toBuffer()),'customers'),/velikost/);
});
const invoices=require('../server/invoice-analysis');
test('F6-03 UBL distinguishes invoice totals, balance due and partner roles',()=>{
 const row=invoices.ubl(xml.replace('</Invoice>','<IssueDate>2026-03-01</IssueDate><DocumentCurrencyCode>EUR</DocumentCurrencyCode>'+
  '<AccountingSupplierParty><Party><PartyName><Name>Vendor</Name></PartyName></Party></AccountingSupplierParty>'+
  '<AccountingCustomerParty><Party><PartyName><Name>Buyer</Name></PartyName></Party></AccountingCustomerParty>'+
  '<LegalMonetaryTotal><TaxExclusiveAmount>50</TaxExclusiveAmount><TaxInclusiveAmount>61</TaxInclusiveAmount><PayableAmount>0</PayableAmount></LegalMonetaryTotal>'+
  '<TaxTotal><TaxAmount>11</TaxAmount></TaxTotal><InvoiceLine><Item><Name>Probe</Name></Item><InvoicedQuantity unitCode="C62">3</InvoicedQuantity></InvoiceLine></Invoice>'));
 assert.equal(row.supplier,'Vendor');assert.equal(row.amount,61);assert.equal(row.balanceDue,0);
 assert.equal(row.items[0].name,'Probe');assert.equal(row.items[0].price,null);
 assert.equal(row.items[0].qty,3);assert.equal(row.vatAmount,11);
 assert.throws(()=>invoices.ubl(xml.replace('</Invoice>','<LegalMonetaryTotal><TaxInclusiveAmount currencyID="CHF">2</TaxInclusiveAmount></LegalMonetaryTotal></Invoice>')),/valute/);
});
test('F6-03 foreign headings, full number, dates and uncertain tax remain reviewable',()=>{
 const row=invoices.parse('Lieferant: Test\nRechnungsnummer: AB-2026/01.23\nRechnungsdatum: 01.02.2026\nLeistungsdatum: 31.01.2026\nFällig am: 28.02.2026\nNetto 1.000,00 EUR\nMwSt. 22% 220,00\nGesamtbetrag 1.220,00 EUR');
 assert.equal(row.no,'AB-2026/01.23');assert.equal(row.date,'2026-02-01');assert.equal(row.dueDate,'2026-02-28');assert.equal(row.serviceDate,'2026-01-31');
 assert.equal(row.amount,1220);assert.equal(row.vatAmount,220);
 const bad=invoices.parse('Invoice No: B-12\nInvoice No: C-13\nBalance due 0 USD');
 assert.equal(bad.no,'');assert.equal(bad.amount,null);assert.equal(bad.vatAmount,null);
 assert.ok(require('../server/review-core').review('received',bad).some(i=>i.field==='currency'));
});
test('F6-03 a scanned invoice takes only the local OCR path when Tesseract is available',async t=>{
 if(require('node:child_process').spawnSync('tesseract',['--version']).status!==0)return t.skip('Local Tesseract is absent');
 const pdf=await require('pdf-lib').PDFDocument.create(),page=pdf.addPage([600,360]);
 const svg='<svg width="1200" height="720" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" font-size="46">'+
  ['Supplier: Example','Invoice No: TEST-2026-567','Invoice date: 2026-01-12','Net 100.00 EUR','VAT 22.00 EUR','Total 122.00 EUR'].map((l,i)=>'<text x="50" y="'+(80+i*95)+'">'+l+'</text>').join('')+'</g></svg>';
 const image=await pdf.embedPng(await require('sharp')(Buffer.from(svg)).png().toBuffer());
 page.drawImage(image,{x:0,y:0,width:600,height:360});
 const make=await fixture(t),row=await invoices.analyze(await make('scan.pdf',await pdf.save()));
 assert.equal(row.sourceFormat,'OCR');assert.equal(row.no,'TEST-2026-567');assert.equal(row.amount,122);
});
test('F6-04 a failed publish or killed process rolls back both JSON stores before restart',async t=>{
 const make=await fixture(t),first=(await make('finance_docs.json','[]')).path,root=path.dirname(first),second=path.join(root,'inbound-workspace.json');
 const writes=new Map([[first,[{id:1}]],[second,{applied:true}]]),tx=require('../server/import-transaction'),sync=require('node:fs');
 assert.throws(()=>tx.commit(root,writes,()=>{},(src,dst)=>{if(dst===second)throw Error('interrupted');sync.renameSync(src,dst);}),/interrupted/);
 assert.equal(await fs.readFile(first,'utf8'),'[]');assert.equal(sync.existsSync(second),false);
 const run=require('node:child_process').spawnSync(process.execPath,['-e',
  "const fs=require('node:fs');require('./server/import-transaction').commit(process.argv[1],new Map(JSON.parse(process.argv[2])),()=>{},(a,b)=>{fs.renameSync(a,b);process.exit(41);});",root,JSON.stringify([...writes])],{cwd:path.resolve(__dirname,'..')});
 assert.equal(run.status,41);assert.notEqual(await fs.readFile(first,'utf8'),'[]');
 tx.recover(root);tx.recover(root);assert.equal(await fs.readFile(first,'utf8'),'[]');assert.equal(sync.existsSync(second),false);
 tx.commit(root,writes,()=>{});tx.recover(root);
 assert.deepEqual(JSON.parse(await fs.readFile(first,'utf8')),[{id:1}]);assert.deepEqual(JSON.parse(await fs.readFile(second,'utf8')),{applied:true});
});
test('F6-05 one ordered manifest for Excel and ZIP, no truncation or duplicate filenames',()=>{
 const lib=require('../server/document-export'),filters={type:'invoice',from:'2026-03-01',to:'2026-03-31'};
 const rows=Array.from({length:21},(_,i)=>({id:String(i),no:'R001-2026',date:'2026-03-12',type:'invoice',status:'Izdano',customer:{name:'Žička'}}));
 assert.throws(()=>lib.selection(rows,filters,'zip'),/20/);
 assert.equal(lib.selection(rows,filters,'excel').selected.length,21);
 rows[0].status='Osnutek';rows[1].date='2026-04-01';rows[2].type='advance';
 const zip=lib.selection(rows,filters,'zip'),xlsx=lib.selection(rows,filters,'excel');
 assert.deepEqual(zip.documents,xlsx.documents);
 assert.equal(new Set(zip.documents.map(r=>r.name)).size,18);
 assert.deepEqual(lib.exportRows(xlsx.selected).map(r=>r.PDF),zip.documents.map(r=>r.name));
 assert.throws(()=>lib.selection([{...rows[3],companyId:'other'}],filters,'excel'),/SCOPE/);
});
test('F9 issued prices and totals reject currencies without digits and malformed decimals',()=>{
 const issued=require('../server/issued-document-import');
 const row={type:'invoice',no:'R-3',date:'2026-01-21',customerName:'Probe',net:'0',vatAmount:0,amount:0};
 for(const value of ['€','EUR','0x0','1.2.3','1.0,0'])assert.throws(()=>issued.clean({...row,amount:value}));
 assert.equal(issued.clean(row).net,0);
});
test('F9 invalid original metadata cannot write bytes to unrelated destinations',async t=>{
 const make=await fixture(t),file=(await make('local.pdf','%PDF-original')).path;
 const original=require('../server/import-original');
 assert.throws(()=>new original.Pending(path.dirname(file),file,'bad'));
 assert.equal(original.restore(path.dirname(file),'../wrong.pdf.json',{}),false);
 assert.throws(()=>original.restore(path.dirname(file),'inbound-originals/'+require('node:crypto').randomUUID()+'.pdf.json',{bytes:'YQ==',sha256:'bad'}),/vsoto/);
});
