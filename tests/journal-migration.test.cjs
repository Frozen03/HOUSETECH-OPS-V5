const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseJobs, mergeLegacyJobs, loadAndMigrateJobs } = require('../server/journal-migration');
const projects = [{id:'p', objects:[{id:'a',name:'Hiša'},{id:'b',name:'Garaža'},{id:'c',name:'Vrt'}]}];
function legacy() { return ['a','b','c'].map((objectId,i)=>({ id:'job'+i, projectId:'p', objectId,
  email:'worker', employee:'Delavec', ts:Date.parse('2026-10-26T12:00:00Z')+i*100,
  hours:8, timeFrom:'08:00', timeTo:'16:00', activity:'Delo '+objectId,
  materials:[{name:'Kabel',qty:i+1,uom:'m',price:2}], photos:[{url:'/same.jpg'},{url:`/${i}.jpg`}] })); }
test('migration preserves all object descriptions, material quantities, photos and source IDs; runs once',()=>{
 const source=legacy(), untouched={...source[0],id:'other',email:'other'};
 const {jobs,report}=mergeLegacyJobs([...source,untouched],projects);
 assert.equal(jobs.length,2); assert.equal(report.hoursBefore,32); assert.equal(report.hoursAfter,16);
 assert.deepEqual(jobs[0].mergedJobIds,source.map(j=>j.id));
 assert.deepEqual(jobs[0].objectEntries.map(e=>e.activity),source.map(j=>j.activity));
 assert.equal(jobs[0].materials.reduce((s,m)=>s+m.qty,0),6);
 assert.equal(jobs[0].photos.length,4); assert.deepEqual(jobs[1],untouched);
 assert.deepEqual(mergeLegacyJobs(jobs,projects).jobs,jobs);
 assert.equal(mergeLegacyJobs(jobs,projects).report.groups.length,0);
});
test('ambiguous, billed, different shifts, repeated objects and no-object records are kept',()=>{
 for(const alter of [
   rows=>rows[1].objectId='a', rows=>rows[1].financeDocId='invoice',
   rows=>rows[1].ts+=10000, rows=>rows[1].serviceRate=99
 ]) { const rows=legacy();alter(rows); assert.equal(mergeLegacyJobs(rows,projects).jobs.length,3); }
 const billed=legacy();assert.equal(mergeLegacyJobs(billed,projects,new Set(['job1'])).jobs.length,3);
 const shifts=legacy().map((j,i)=>({...j,timeFrom:`0${6+i}:00`}));
 assert.equal(mergeLegacyJobs(shifts,projects).jobs.length,3);
 const noObject=legacy().slice(0,2);noObject[1].objectId='';
 assert.equal(mergeLegacyJobs(noObject,projects).jobs.length,2);
});
test('migration uses the selected work date instead of an old submission timestamp',()=>{
 const rows=legacy();rows[0].dateISO='2026-10-24';rows[1].dateISO='2026-10-25';rows[2].dateISO='2026-10-26';
 assert.equal(mergeLegacyJobs(rows,projects).jobs.length,3);
});

test('terminal-copy recovery is narrow and damaged data never silently becomes an empty list',()=>{
 const raw=JSON.stringify(legacy());
 assert.equal(parseJobs(raw.slice(1)+'render@host:~/project/src$ ').jobs.length,3);
 assert.throws(()=>parseJobs(raw.slice(1)+'garbage'));
 assert.throws(()=>parseJobs('[{broken]'));
 assert.throws(()=>parseJobs('{}'));
 assert.throws(()=>parseJobs(JSON.stringify([legacy()[0],legacy()[0]])));
});
test('file migration keeps exact backup, changes no stock data, survives reload and is idempotent',t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'journal-migration-tmp-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'jobs.json'), stock=path.join(dir,'material_tx.json');
 const original=JSON.stringify(legacy()).slice(1)+'render@host:~/project/src$ ';
 fs.writeFileSync(file,original);fs.writeFileSync(stock,'[{"qty":6}]');
 assert.equal(loadAndMigrateJobs(file,projects,{apply:false}).changed,true);
 assert.equal(fs.readFileSync(file,'utf8'),original);
 const result=loadAndMigrateJobs(file,projects);
 assert.equal(fs.readFileSync(result.report.backup,'utf8'),original);
 assert.equal(JSON.parse(fs.readFileSync(file)).length,1);
 assert.equal(fs.readFileSync(stock,'utf8'),'[{"qty":6}]');
 const saved=fs.readFileSync(file,'utf8');
 assert.equal(loadAndMigrateJobs(file,projects).changed,false);
 assert.equal(fs.readFileSync(file,'utf8'),saved);
});
test('actual PUT handler persists edited object activity, materials, hours and date after reload',t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'journal-edit-tmp-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'jobs.json');
 const {journalFields}=require('../server/journal-core');
 const merged=mergeLegacyJobs(legacy(),projects).jobs;
 let handler, stockUpdates=0;
 const context={visibleDuplicateConflicts:(_req,conflicts)=>conflicts,teamAccess:require('../server/team-access').create(()=>[]),...require('../server/journal-date'),app:{put:(route,auth,fn)=>{handler=fn;}},authRequired(){},jobs:merged,projects,journalFields,
   users:{worker:{roles:[]}},journalDuplicates:require('../server/journal-duplicates'),journalGrouping:require('../server/journal-grouping'),contractor:()=>false,prepareJournalMaterials:body=>body,companyJournalPrice:()=>0,hasManagerRole:()=>false,isProjectLocked:()=>false,upsertMaterialsFromLogs(){},
   applyJobMaterialsDelta:(old,next)=>{assert.equal(old.length,stockUpdates?2:3);assert.equal(next.length,2);stockUpdates++;},
   saveJobs:()=>fs.writeFileSync(file,JSON.stringify(context.jobs)), console};
 const source=fs.readFileSync('server/server.js','utf8');
 vm.createContext(context);vm.runInContext(source.slice(source.indexOf('app.put("/jobs/:id"'),source.indexOf('app.delete("/jobs/:id"')),context);
 const edited=merged[0].objectEntries.slice(0,2).map(e=>({...e,activity:'Popravljeno '+e.objectId}));
 let status=200,response;
 const res={status:n=>{status=n;return res;},json:body=>{response=body;return res;}};
 handler({params:{id:'job0'},user:{email:'worker'},body:{projectId:'p',objectEntries:edited,hours:7,timeFrom:'08:00',timeTo:'15:00',dateISO:'2026-10-25',photos:[]}},res);
 assert.equal(status,200);assert.equal(stockUpdates,1);assert.equal(response.hours,7);
 const saved=JSON.parse(fs.readFileSync(file))[0];
 assert.equal(saved.objectEntries.length,2);assert.equal(saved.objectEntries[0].activity,'Popravljeno a');
 assert.equal(saved.hours,7);assert.equal(saved.timeTo,'15:00');assert.match(saved.activity,/Popravljeno b/);
 assert.equal(new Date(saved.ts).getDate(),25);
 // The supplied local copy does not include all historical project definitions.
 context.projects=[];
 handler({params:{id:'job0'},user:{email:'worker'},body:{projectId:'p',objectEntries:edited,hours:6}},res);
 assert.equal(status,200);assert.equal(JSON.parse(fs.readFileSync(file))[0].hours,6);
});
