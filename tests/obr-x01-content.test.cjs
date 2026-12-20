const test=require('node:test');
const assert=require('node:assert/strict');
const profiles=require('../server/settlement-profiles');
const {compile}=require('../server/settlement-editor');
const {workbook}=require('../server/settlement-excel');
const doc=compile({mode:'project',from:'2026-03-01',to:'2026-03-31',
 hours:[{hours:2,purchaseUnit:10,saleUnit:30,description:'Priklop'}],
 materials:[{qty:2,purchaseUnit:1,saleUnit:2,description:'Kabel'}],notes:'Opomba',fixedPayments:[{amount:4,description:'Pavšal'}]});
test('OBR-X01 • show only requested tables and keep original totals intact',()=>{
 for(const [part,sheet] of [['work','Popis dela'],['summary','Povzetek'],['people','Po osebah'],['material','Material'],['adjustments','Fiksna'],['notes','Opombe']]){
  const opts={profile:'ceo',parts:part};
  const view=profiles.project(doc,opts);
  assert.deepEqual(workbook(view,{}).worksheets.map(w=>w.name),[sheet]);
  const json=profiles.response(doc,opts);
  if(part!=='notes')assert.equal(json.notes,'');
  if(part!=='work')assert.deepEqual(json.hours,[]);
  if(part!=='material')assert.deepEqual(json.materials,[]);
  if(part!=='adjustments')assert.deepEqual(json.fixedPayments,[]);
  if(part!=='summary')assert.deepEqual(json.totals,{});
 }
 assert.equal(doc.totals.saleTotal,64);
 assert.equal(doc.totals.fixedPayments,4);
 assert.equal(profiles.response(doc,{profile:'ceo',parts:'summary'}).totals.total,68);
 assert.equal(doc.notes,'Opomba');
});
test('OBR-X01 • an empty or forbidden-only output is rejected',()=>{
 for(const parts of ['','secret','adjustments','material','notes'])assert.throws(()=>profiles.project(doc,{profile:'external',parts}));
 assert.throws(()=>profiles.project(doc,{profile:'accounting',parts:'notes'}));
});
test('OBR-X01 • a material-only external export cannot include work in totals or groups',()=>{
 const opts={profile:'external',groupBy:'project',parts:'material,summary',external:{showMaterials:true,showPrices:true}};
 const view=profiles.response(doc,opts);
 assert.deepEqual(view.hours,[]);
 assert.equal(view.totals.saleTotal,4);
 assert.equal(view.groups[0].hours,0);
 assert.equal(view.groups[0].total,4);
 assert.doesNotMatch(JSON.stringify(view),/Priklop|Opomba/);
});
