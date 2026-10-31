const {test}=require('node:test'),assert=require('node:assert/strict');
const {journalDay,workTimestamp,validDate}=require('../server/journal-date'),{buildSettlement}=require('../server/settlement-core');
test('work date wins over upload date and survives timezone/month/leap boundaries',()=>{
 assert.equal(journalDay({dateISO:'2026-09-30',ts:Date.parse('2026-10-02T12:00Z')}),'2026-09-30');
 assert.equal(journalDay({ts:'2026-09-30T22:30:00Z'}),'2026-10-01');assert.equal(journalDay({ts:'broken'}),'');
 assert.equal(validDate('2026-02-30'),false);assert.equal(validDate('2028-02-29'),true);assert.throws(()=>workTimestamp('2026-02-30'));
 const base={projectId:'p',email:'worker',hours:8,objectEntries:[{objectId:'a',activity:'Delo'},{objectId:'b',activity:'Delo'}]};
 const jobs=[{...base,id:'sept',dateISO:'2026-09-30',ts:Date.parse('2026-10-02T12:00Z')},{...base,id:'oct',dateISO:'2026-10-01',ts:Date.parse('2026-11-02T12:00Z')},{...base,id:'legacy',ts:Date.parse('2026-10-31T23:30Z')},{...base,id:'bad',ts:'broken'}];
 const context={jobs,projects:[{id:'p',objects:[]}],users:{worker:{name:'Delavec'}},settings:{payroll:{members:{worker:{hourlyRate:10}}}}};
 const report=month=>buildSettlement({kind:'people',from:month+'-01',to:month+(month==='2026-09'?'-30':'-31')},context);
 assert.equal(report('2026-09').totals.hours,8);assert.equal(report('2026-10').totals.hours,8);assert.equal(report('2026-10').totals.total,80);assert.deepEqual(report('2026-10').work.map(w=>w.jobId),['oct']);
});
