const {test}=require('node:test'),assert=require('node:assert/strict'),{check,yesterday}=require('../server/missing-journals');
test('previous work date uses Ljubljana calendar including month, year and daylight-saving boundaries',()=>{
 assert.equal(yesterday(Date.parse('2026-11-04T23:30:00Z')),'2026-11-04');
 assert.equal(yesterday(Date.parse('2026-01-01T09:00:00Z')),'2025-12-31');
 assert.equal(yesterday(Date.parse('2026-03-29T22:30:00Z')),'2026-03-29');
});
test('only planned employees, students and leaders without a diary or approved absence are reported once',()=>{
 const users={employee:{roles:['zaposlen'],name:'Zaposleni'},student:{roles:['študent']},lead:{roles:['vodja']},contractor:{roles:['sp']},owner:{roles:['Owner','vodja']},ceo:{roles:['CEO']},disabled:{roles:['zaposlen'],disabled:true},unplanned:{roles:['zaposlen']},absent:{roles:['zaposlen']}};
 const date='2026-11-04',people=Object.keys(users).filter(email=>email!=='unplanned');
 const result=check({users,projects:[{id:'p',name:'Projekt'}],jobs:[{email:'employee',dateISO:date,hours:8,activity:'Delo'},{email:'lead',dateISO:'2026-11-03',hours:8,activity:'Delo'}],leaves:[{email:'absent',from:date,to:date,status:'approved'}],readPlan:()=>({days:{[date]:[{projectId:'p',people},{projectId:'p',people:['student']}]}}),now:Date.parse('2026-11-05T12:00:00Z')});
 assert.equal(result.date,date);assert.deepEqual(result.missing.map(p=>p.email).sort(),['lead','student']);assert.equal(result.checkedPeople,3);assert.equal(result.missing.find(p=>p.email==='student').projectNames.length,1);
});
