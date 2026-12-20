'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const settings=require('../server/payroll-settings'),draft=require('../server/payroll-draft'),{buildSettlement}=require('../server/settlement-core');
const users={worker:{name:'Test Employee',roles:['zaposlen']},learner:{roles:['študent']},external:{roles:['sp']}};
test('role suggestions respect explicit contract and inherited reimbursement follows company defaults',()=>{
 const base=settings.present({defaults:{mealPerDay:6,mealMinHours:4,kmRate:0.2}},users);
 assert.equal(settings.presentMember({},base.defaults,users.learner).contract.employmentType,'student');
 assert.equal(settings.presentMember({},base.defaults,users.external).contract.employmentType,'contractor');
 assert.equal(settings.presentMember({},base.defaults,users.learner).mealPerDay,0);
 const updated=settings.applyUpdate({stored:{defaults:base.defaults},users,canManagePermissions:true,body:{members:{worker:{contract:{employmentType:'part_time',weeklyHours:20,annualLeaveDays:20},mealPerDay:null,kmRate:0.25,overtimeMode:'time_off',overtimePremiumPct:30}}}});
 assert.equal(updated.ok,true);
 const next=settings.present({...updated.payroll,defaults:{...base.defaults,mealPerDay:8,kmRate:0.3}},users).members.worker;
 assert.equal(next.contract.employmentType,'part_time');assert.equal(next.mealPerDay,8);assert.equal(next.kmRate,0.25);assert.equal(next.overtimePremiumPct,30);assert.equal(next.benefitOverrides.mealPerDay,false);
});
test('overtime draft never loses premium with paid time off and never invents tax amounts',()=>{
 const m={contract:{employmentType:'full_time'},overtimeMode:'paid'};
 const i={month:'2026-12',regular:1800,overtimeHours:10,hourlyBasis:15,overtimePremiumPct:30,holidayHours:0};
 const paid=draft.calculate(i,m);assert.equal(paid.gross,1995);assert.equal(paid.overtimePremium,45);assert.equal(paid.net,null);assert.equal(paid.official,false);
 assert.throws(()=>draft.calculate({...i,overtimeMode:'time_off'},m),/dogovor/);
 const rest=draft.calculate({...i,overtimeMode:'time_off',timeOffConfirmed:true},m);assert.equal(rest.freeHours,10);assert.equal(rest.overtimeBase,0);assert.equal(rest.overtimePremium,45);
 assert.throws(()=>draft.calculate({...i,overtimePremiumPct:0},m),/stopnjo/);
 assert.throws(()=>draft.calculate({...i,deductions:10},m),/podlago/);
 assert.throws(()=>draft.calculate(i,{contract:{employmentType:'student'}}),/zaposlenim/);
});
test('settlement edits description only in snapshot and monthly adjustment affects one period',()=>{
 const jobs=[{id:'one',email:'worker',hours:4,dateISO:'2026-12-01',projectId:'p',activity:'Izvorni opis',materials:[]}];
 const context={jobs,projects:[{id:'p',name:'Test project'}],users,settings:{payroll:{members:{worker:{hourlyRate:20}}}}};
 const i={kind:'people',from:'2026-12-01',to:'2026-12-31',email:'worker'};
 const report=buildSettlement({...i,workDescriptions:{'hours:one':'Popravljen opis'},monthlyAdjustments:[{email:'worker',kind:'addition',description:'Enkratni dodatek',amount:10}]},context);
 assert.equal(report.work[0].description,'Popravljen opis');assert.equal(jobs[0].activity,'Izvorni opis');assert.equal(report.totals.total,90);assert.equal(buildSettlement(i,context).totals.total,80);
});
