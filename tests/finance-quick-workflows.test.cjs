'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const bank=require('../server/bank-match');
const search=require('../server/finance-search');
const monthly=require('../server/payroll-month-preparation');
const invoice={id:'a',no:'R-001/2026',type:'invoice',status:'Izdano',totals:{gross:236.01},customer:{name:'Demo kupec',iban:'SI-DEMO-A'},reference:'SI00 001-2026'};
const tx={type:'in',amount:236.01,currency:'EUR',reference:'SI00 001-2026',iban:'SI-DEMO-A'};
test('bank requires exact cents and unique document evidence, includes partner',()=>{
 const result=bank.match(tx,[invoice]);assert.equal(result.status,'auto');assert.equal(result.match.partner,'Demo kupec');
 assert.equal(bank.match({...tx,reference:'',purpose:'Namen'},[invoice]).status,'review');
 assert.equal(bank.match({...tx,iban:'SI-DEMO-B'},[invoice]).status,'review');
 assert.equal(bank.match(tx,[invoice,{...invoice,id:'b'}]).status,'review');
 assert.equal(bank.match({...tx,currency:'USD'},[invoice]).status,'review');
 assert.equal(bank.match({...tx,amount:200},[invoice],{paid:()=>36.01}).status,'auto');
 assert.equal(bank.match(tx,[{...invoice,status:'Stornirano'}]).status,'none');
 assert.equal(bank.match(tx,[{...invoice,type:'proforma'}]).status,'none');
});
test('outgoing bank candidate displays supplier and puts exact invoice first',()=>{
 const t={type:'out',amount:40,reference:'2026/10'}, docs=[{id:'a',no:'other',supplier:'Demo A',amount:35},{id:'b',no:'2026/10',supplier:'Demo B',amount:40},{id:'c',no:'2026/10',supplier:'Demo C',amount:40,status:'Plačano'}];
 const list=bank.ranked(t,docs);assert.deepEqual(list.map(r=>r.id),['b','a']);assert.equal(list[0].partner,'Demo B');assert.equal(list[0].remaining,40);assert.equal(bank.match(t,docs).status,'auto');
});
test('global finance search gives typed results and exact amounts/identifiers',()=>{
 search.rebuild([{...invoice,searchKind:'document'},{id:'rec',no:'P123/26',supplier:'Elektro Center',amount:1234.56,searchKind:'received'},{id:'tx',description:'Nakazilo',payerPayee:'Elektro Center',amount:1234.56,searchKind:'transaction'},{id:'c',name:'Elektro Center',searchKind:'customer'}]);
 assert.equal(search.search('R-001/2026').results[0].id,'a');assert.equal(search.search('elektro cent').total,3);assert.equal(search.search('1.234,56').total,2);assert.equal(search.search('1.234,57').total,0);assert.equal(search.search('elektro center',{kind:'transaction'}).results[0].id,'tx');
});
test('monthly payroll locked setup; Finance supplies only monthly changes and tax must match gross',()=>{
 const member={contract:{employmentType:'full_time'},active:true,overtimeMode:'paid',overtimePremiumPct:30,holidayPremiumPct:50};
 const row=monthly.prepare({month:'2026-12',email:'synthetic@example.invalid',member,by:'owner@example.invalid',body:{confirmed:true,regular:1800,overtimeHours:10,holidayHours:0,hourlyBasis:10,meal:100,transport:50,taxGross:1930,contributions:300,incomeTax:100,taxConfirmed:true}});
 assert.equal(row.baseGross,1930);assert.equal(monthly.preview(row,{}).net,1530);assert.equal(monthly.preview(row,{additions:50,regular:1,overtimeMode:'time_off'}).gross,1980);assert.equal(monthly.preview(row,{additions:50}).net,null);assert.throws(()=>monthly.preview(row,{deductions:5}));assert.equal(monthly.preview(row,{deductions:5,deductionConfirmed:true}).payout,1675);
});
