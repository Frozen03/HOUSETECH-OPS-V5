'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const archive=require('../server/payroll-archive'),bank=require('../server/bank-accounts'),sales=require('../server/issued-sales-learning'),names=require('../web/company-name').names;
test('payroll archive groups by month, rejects duplicate files and unsafe types, preserves private originals',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'payroll-test-'));
 try{
  const service=archive.create(dir,(file,rows)=>fs.writeFileSync(file,JSON.stringify(rows)));
  const input={bytes:Buffer.from('%PDF-1.7\nSynthetic fixture'),name:'example.pdf',month:'2026-01',type:'payslip',by:'example.invalid'};
  const row=service.add(input);assert.equal(service.list('2026-01').length,1);assert.equal(service.list('2026-02').length,0);assert.equal(Object.hasOwn(row,'sha'),false);
  assert.deepEqual(fs.readFileSync(service.get(row.id).target),input.bytes);
  assert.equal(fs.statSync(service.get(row.id).target).mode&0o777,0o600);
  assert.throws(()=>service.add(input),/že shranjen/);
  assert.throws(()=>service.add({...input,month:'2026-13'}),/mesec/);
  assert.throws(()=>service.add({...input,name:'example.xml',bytes:Buffer.from('<!DOCTYPE a><a/>')}),/PDF in XML/);
  assert.throws(()=>service.add({...input,name:'example.html'}),/PDF in XML/);
  assert.equal(service.get('../example'),null);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('archiving excludes balances but leaves all transactions and historical snapshots unchanged',()=>{
 const account={id:'a',name:'Test',currency:'EUR',kind:'bank',snapshots:[{date:'2026-01-01',amount:100}]},tx=[{accountId:'a',currency:'EUR',date:'2026-01-02',amount:25,type:'in'}];
 const archived=bank.setArchived([account],'a',true,1),summary=bank.summary(archived,tx);
 assert.equal(summary.accounts[0].balance,125);assert.equal(summary.accounts[0].transactionCount,1);assert.equal(summary.accounts[0].included,false);assert.equal(summary.unassigned,0);assert.equal(Object.hasOwn(account,'archivedAt'),false);assert.equal(bank.summary(bank.setArchived(archived,'a',false),tx).totals.EUR.total,125);
 assert.throws(()=>bank.setArchived([account,{id:'b',linkedAccountId:'a'}],'a',true),/kartice/);
});
test('issued sales proposals use actual confirmed unit prices, never credit, advance, received or canceled documents',()=>{
 const base={type:'invoice',status:'Izdano',date:'2026-01-01',no:'TEST-1',items:[{type:'item',desc:'Montaža',uom:'h',qty:2,price:20,discount:10},{type:'item',desc:'Testni material',uom:'kos',qty:1,price:5,discount:0}]};
 const rows=sales.saleRows(base);assert.equal(rows.length,2);assert.equal(rows[0].kind,'STORITVE');assert.equal(rows[1].kind,'MATERIAL');assert.equal(rows[0].price,20);assert.equal(rows[0].discount,10);
 for(const type of ['received','credit','advance','proforma'])assert.deepEqual(sales.saleRows({...base,type}),[]);
 assert.deepEqual(sales.saleRows({...base,status:'Stornirano'}),[]);assert.equal(sales.purchaseBatch({purpose:'catalog',rows:[{sourceType:'purchase-cost'}]}),true);
});
test('suggested name is shortened without losing the full registry name',()=>{
 const full='TESTNA DRUŽBA, OPIS DEJAVNOSTI D.O.O.';
 assert.deepEqual(names({name:full}),{short:'TESTNA DRUŽBA D.O.O.',full});
 assert.deepEqual(names({name:'TEST D.O.O.'}),{short:'TEST D.O.O.',full:'TEST D.O.O.'});
 assert.equal(names({name:'KRATKO',registeredName:full}).full,full);
});
