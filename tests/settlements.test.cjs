const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');
const vm=require('vm');
const {contractor,noLeave,prepareJournalMaterials}=require('../server/worker-policy');
const {buildSettlement,settlementOptions}=require('../server/settlement-core');
const {settlementWorkbook}=require('../server/settlement-export');
const projects=[{id:'p',name:'Vila Črešnja',objects:[{id:'a',name:'Hiša'},{id:'b',name:'Garaža'}]}];
const users={worker:{name:'Žiga',roles:['sp']}};
const settings={companyName:'HOUSETECH',payroll:{members:{worker:{hourlyRate:15,mealPerDay:5,mealMinHours:4}}}};
const jobs=[{id:'j',projectId:'p',email:'worker',employee:'Žiga',hours:8,ts:Date.parse('2026-10-23T12:00:00Z'),timeFrom:'08:00',timeTo:'16:00',
 objectEntries:[{objectId:'a',activity:'Vezava vtičnic',materials:[{name:'Kabel',qty:10,uom:'m',price:2}]},
 {objectId:'b',activity:'Montaža luči',materials:[{name:'Lastni kabel',qty:10,uom:'m',price:3,ownership:'own',ownerEmail:'worker'}]}]}];
const context={jobs,projects,users,settings};
const input={kind:'people',from:'2026-10-01',to:'2026-10-31'};
test('s.p. and students cannot request leave; material ownership is assigned by server',()=>{
 assert.equal(contractor(users.worker),true);assert.equal(noLeave(users.worker),true);assert.equal(noLeave({roles:['študent']}),true);assert.equal(noLeave({roles:['zaposlen']}),false);
 const body={objectEntries:[{activity:'Delo',materials:[{name:'Kabel',qty:'2',price:'1,25',ownership:'own',ownerEmail:'someone-else'}]}]};
 const prepared=prepareJournalMaterials(body,{email:'worker',canUseOwn:true});
 assert.equal(prepared.objectEntries[0].materials[0].ownerEmail,'worker');assert.equal(prepared.objectEntries[0].materials[0].price,1.25);
 assert.throws(()=>prepareJournalMaterials(body,{email:'employee',canUseOwn:false}));
 assert.throws(()=>prepareJournalMaterials({materials:[{ownership:'own',name:'Kabel',qty:2,price:-1}]},{email:'worker',canUseOwn:true}));
});
test('own materials never take company stock, including edits between ownership types',()=>{
 const source=fs.readFileSync('server/server.js','utf8');const a=source.indexOf('function matsToMap('),b=source.indexOf('// avtomatsko',a);
 const ctx={normName:v=>String(v||'').trim(),normNameKey:v=>String(v||'').trim().toLowerCase(),toNum:Number};vm.createContext(ctx);vm.runInContext(source.slice(a,b),ctx);
 const map=ctx.matsToMap([{name:'Kabel',qty:8,uom:'m',ownership:'own'},{name:'Kabel',qty:2,uom:'m'}]);assert.equal(map.get('kabel|m'),2);
 assert.equal(ctx.matsToMap([{name:'Kabel',qty:8,ownership:'own'}]).size,0);
});
test('people: eight project hours counted once, own material added, company material informative',()=>{
 const r=buildSettlement(input,context);assert.equal(r.work.length,1);assert.equal(r.totals.hours,8);
 assert.equal(r.totals.labour,120);assert.equal(r.totals.ownMaterial,30);assert.equal(r.totals.companyMaterial,20);assert.equal(r.totals.adjustments,5);assert.equal(r.totals.total,155);
 assert.equal(r.byPerson[0].total,155);assert.equal(r.material[1].ownerName,'Žiga');assert.equal(r.issues.length,0);
});
test('project subset contains only selected object work and quantities; prices reconcile',()=>{
 const r=buildSettlement({...input,kind:'projects',projectId:'p',objectIds:['b'],workQuantities:{'work:j:b':1},workPrices:{'work:j:b':80}},context);
 assert.equal(r.work.length,1);assert.equal(r.material.length,1);assert.equal(r.material[0].qty,10);assert.equal(r.totals.total,110);
 assert.equal(r.work[0].description,'Montaža luči');assert.equal(r.issues.length,0);
 const all=buildSettlement({...input,kind:'projects',workQuantities:{'work:j:a':1,'work:j:b':1},workPrices:{'work:j:a':100,'work:j:b':80}},context);assert.equal(all.totals.total,230);
 assert.throws(()=>buildSettlement({...input,kind:'projects',objectIds:[]},context));
});
test('missing prices are explicit, zero is accepted, and bad prices rejected',()=>{
 assert.ok(buildSettlement({...input,kind:'projects'},context).issues.length);
 assert.equal(buildSettlement({...input,kind:'projects',workQuantities:{'work:j:a':1,'work:j:b':1},workPrices:{'work:j:a':0,'work:j:b':0}},context).issues.length,0);
 assert.throws(()=>buildSettlement({...input,kind:'projects',workQuantities:{'work:j:a':1,'work:j:b':1},workPrices:{'work:j:a':-1}},context));
 assert.throws(()=>buildSettlement({...input,kind:'projects',materialPrices:{'material:j:a:0':'invalid'}},context));
});
test('month boundaries and filters do not mix employees or periods',()=>{
 const other={...jobs[0],id:'outside',ts:Date.parse('2026-11-02T12:00:00Z')};
 assert.equal(buildSettlement(input,{...context,jobs:[...jobs,other]}).totals.hours,8);
 assert.equal(buildSettlement({...input,email:'someone-else'},context).work.length,0);
 assert.throws(()=>buildSettlement({...input,from:'2026-11-01'},context));
});
test('fixed salary and extras occur once, including no-log workers; partial months rejected',()=>{
 const fixed={...context,settings:{payroll:{members:{worker:{type:'monthly',monthlySalary:1200,mealPerDay:15,mealMinHours:4}}}}};
 const r=buildSettlement(input,fixed);assert.equal(r.totals.labour,1200);assert.equal(r.totals.adjustments,15);assert.equal(r.totals.total,1245);assert.equal(r.byPerson[0].total,1245);
 assert.equal(buildSettlement(input,{...fixed,jobs:[]}).totals.total,1200);
 assert.throws(()=>buildSettlement({...input,to:'2026-10-20'},fixed));
});
test('historical projects/objects remain selectable; Excel has detailed sheets and numeric formulas',async()=>{
 assert.equal(settlementOptions(jobs,[],users).projects[0].objects.length,2);
 const ExcelJS=require('exceljs');const r={...buildSettlement(input,context),number:'OBR-2026-0001',createdAt:Date.now()};
 const wb=settlementWorkbook(r,ExcelJS),buffer=await wb.xlsx.writeBuffer();const read=new ExcelJS.Workbook();await read.xlsx.load(buffer);
 assert.equal(read.getWorksheet('Povzetek').getCell('B11').value,155);
 assert.equal(read.getWorksheet('Material').getCell('H8').value.result,30);
 assert.equal(read.getWorksheet('Ljudje').getCell('F7').value.result,155);
});
module.exports={jobs,projects,users,settings};
