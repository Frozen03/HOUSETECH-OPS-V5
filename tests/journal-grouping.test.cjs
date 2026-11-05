const {test}=require('node:test'),assert=require('node:assert/strict');
const {planAppend,sameInterval}=require('../server/journal-grouping');
const {journalFields}=require('../server/journal-core');
const {hours}=require('../server/journal-summary');
const projects=[{id:'p',objects:[{id:'a',name:'Hiša A'},{id:'b',name:'Hiša B'}]}];
function job(id,objectId){return {id,email:'worker',projectId:'p',dateISO:'2026-11-04',timeFrom:'07:00',timeTo:'15:00',hours:8,photos:[],serviceRate:30,...journalFields({projectId:'p',objectEntries:[{objectId,activity:'Delo '+objectId,materials:[{name:'Kabel',qty:2,uom:'m',price:1}]}]},projects)};}
test('same employee, project, day and interval appends object work under one set of hours',()=>{
  const a=job('first','a'),b=job('second','b');
  const result=planAppend(b,[a],projects);
  assert.equal(result.action,'append');assert.equal(result.job.id,'first');
  assert.equal(result.job.objectEntries.length,2);assert.equal(result.job.hours,8);
  assert.equal(hours([result.job]).p,8);assert.equal(result.job.materials.reduce((sum,m)=>sum+m.qty,0),4);
  assert.equal(a.objectEntries.length,1);
  assert.equal(planAppend(b,[result.job],projects).action,'unchanged');
});
test('other days, projects, employees and different shifts remain independent',()=>{
  const a=job('a','a');
  for(const change of [{dateISO:'2026-11-03'},{email:'other'},{projectId:'other'},{timeFrom:'08:00'},{timeFrom:''}]){
    const incoming={...job('b','b'),...change};assert.equal(sameInterval(a,incoming),false);assert.equal(planAppend(incoming,[a],projects).action,'create');
  }
});
test('same object with changed content, different hours or rates, and billed journals cannot silently merge',()=>{
  const a=job('a','a');
  assert.equal(planAppend({...job('b','a'),activity:'Changed',objectEntries:[{objectId:'a',activity:'Different',materials:[]}]},[a],projects).action,'conflict');
  assert.equal(planAppend({...job('b','b'),hours:6},[a],projects).action,'conflict');
  assert.equal(planAppend({...job('b','b'),serviceRate:40},[a],projects).action,'conflict');
  assert.equal(planAppend(job('b','b'),[a],projects,new Set(['a'])).action,'conflict');
});
