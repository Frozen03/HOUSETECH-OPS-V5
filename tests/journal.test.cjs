const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {journalFields}=require('../server/journal-core');
const projects=[{id:'p',objects:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}]}];
const entries=projects[0].objects.map(o=>({objectId:o.id,activity:'Delo '+o.name,materials:[{name:'Kabel',qty:2,uom:'m'}]}));
test('three objects retain their work and materials under one eight-hour job',()=>{
 const job={projectId:'p',hours:8,...journalFields({projectId:'p',objectEntries:entries},projects)};
 assert.equal([job].reduce((s,j)=>s+j.hours,0),8);
 assert.equal(job.objectEntries.length,3);
 assert.equal(job.materials.reduce((s,m)=>s+m.qty,0),6);
 assert.match(job.activity,/A:\nDelo A/);
 assert.match(job.activity,/C:\nDelo C/);
 const edited=journalFields({...job,objectEntries:job.objectEntries.slice(0,2)},projects);
 assert.equal(edited.materials.length,2);
 assert.equal(edited.objectEntries.length,2);
});
test('legacy entries and no-object entries remain supported',()=>{
 assert.equal(journalFields({activity:'Delo',materials:[]},projects).activity,'Delo');
 assert.equal(journalFields({projectId:'p',objectEntries:[{activity:'Delo'}]},projects).objectEntries[0].objectId,'');
 assert.throws(()=>journalFields({projectId:'p',objectEntries:[entries[0],entries[0]]},projects));
});
test('quick journal sends exactly one POST with three objects and eight hours',async()=>{
 const html=fs.readFileSync('web/index.html','utf8');
 const code=html.slice(html.indexOf('async function qjSave(){'),html.indexOf('/* ============ Dnevnik: Add/Edit'));
 const calls=[];
 const context={me:{email:'test'},journalEntries:()=>entries,document:{getElementById:id=>({value:id==='qjProject'?'p':id==='qjHours'?'8':'',files:[]})},fetchJSON:async(url,options)=>{calls.push({url,...options});},markTodosDone:async()=>{},qjTodoSelectedIds:[],qjClose(){},showSaveNotification(){},renderJobLogs(){},alert:assert.fail};
 vm.createContext(context);vm.runInContext(code,context);await context.qjSave();
 assert.equal(calls.length,1);assert.equal(calls[0].body.hours,8);assert.equal(calls[0].body.objectEntries.length,3);
});
const html=fs.readFileSync('web/index.html','utf8');
test('all inline browser scripts parse',()=>{
 for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(match[1]);
});
for(const editingLogId of [null,'existing']) test(`main journal ${editingLogId?'updates':'creates'} one job for three objects`,async()=>{
 const start=html.indexOf('document.getElementById("addLog")?.addEventListener("click", async ()=>{');
 const code=html.slice(start,html.indexOf('// klik na Prekliči urejanje',start));
 let handler;const calls=[];
 const context={me:{},editingLogId,editingPhotos:[],materials:[],logTodoSelectedIds:[],journalEntries:()=>entries,diffHours:()=>8,
 document:{getElementById:id=>({value:id==='logProject'?'p':'',files:[],addEventListener:(type,fn)=>{handler=fn;}})},
 fetchJSON:async(url,opts)=>calls.push({url,...opts}),markTodosDone:async()=>{},refreshLogTodos:async()=>{},resetLogForm(){},renderJobLogs(){},showSaveNotification(){},alert:assert.fail};
 vm.createContext(context);vm.runInContext(code,context);await handler();
 assert.equal(calls.length,1);assert.equal(calls[0].method,editingLogId?'PUT':'POST');assert.equal(calls[0].body.hours,8);assert.equal(calls[0].body.objectEntries.length,3);
});
test('opening an old journal restores its date and visible object data, then saves edited cards',async()=>{
 const cur={id:'old',projectId:'removed-project',objectId:'removed-object',activity:'Staro delo',
   hours:8,timeFrom:'08:00',timeTo:'16:00',ts:Date.parse('2026-10-13T12:00:00Z'),materials:[{name:'Kabel',qty:2}],photos:[]};
 const elements=new Map();let save;
 function element(id){
  if(!elements.has(id)) elements.set(id,{value:'',options:[],files:[],disabled:false,classList:{remove(){}},
    appendChild(o){this.options.push(o);},scrollIntoView(){},addEventListener:(type,fn)=>{if(id==='addLog')save=fn;}});
  return elements.get(id);
 }
 element('logDate').value='2026-10-29';
 const calls=[];
 const context={me:{},usersDir:{},projects:[],editingLogId:null,editingPhotos:[],logTodoSelectedIds:['stale'],logObjectData:{},materials:[],
  document:{getElementById:element,createElement:()=>({})},projectName:()=>'',updateAutoHoursLabel(){},renderMaterials(){},
  renderObjectPicker:(prefix,pid,ids)=>{assert.equal(pid,'removed-project');assert.equal(ids[0],'removed-object');},
  journalEntries:()=>Object.entries(context.logObjectData).map(([objectId,e])=>({objectId,...e})),diffHours:()=>8,
  fetchJSON:async(url,opts)=>{if(!opts)return [cur];calls.push({url,...opts});},alert:assert.fail,
  markTodosDone:async()=>{},refreshLogTodos:async()=>{},resetLogForm(){},renderJobLogs(){},showSaveNotification(){}};
 vm.createContext(context);
 const editStart=html.indexOf('async function editLog(id){');
 vm.runInContext(html.slice(editStart,html.indexOf('function showSaveNotification',editStart)),context);
 await context.editLog('old');
 assert.equal(element('logDate').value,'2026-10-13');assert.equal(element('logHoursView').textContent,'8');
 assert.equal(element('logProject').value,'removed-project');assert.equal(context.logTodoSelectedIds.length,0);
 context.logObjectData['removed-object'].activity='Urejeno delo';
 context.logObjectData['removed-object'].materials[0].qty=5;
 const start=html.indexOf('document.getElementById("addLog")?.addEventListener("click", async ()=>{');
 vm.runInContext(html.slice(start,html.indexOf('// klik na Prekliči urejanje',start)),context);
 await save();
 assert.equal(calls[0].method,'PUT');assert.equal(calls[0].body.dateISO,'2026-10-13');
 assert.equal(calls[0].body.objectEntries[0].activity,'Urejeno delo');assert.equal(calls[0].body.objectEntries[0].materials[0].qty,5);
 assert.equal(element('addLog').disabled,false);
});
test('save failure keeps the edited form and reports the error',async()=>{
 let handler,resets=0;const messages=[],button={disabled:false,addEventListener:(type,fn)=>{handler=fn;}};
 const context={me:{},editingLogId:'old',editingPhotos:[],logTodoSelectedIds:[],journalEntries:()=>entries,diffHours:()=>8,
  document:{getElementById:id=>id==='addLog'?button:{value:id==='logProject'?'p':'',files:[]}},
  fetchJSON:async()=>{throw new Error('Ni povezave');},resetLogForm:()=>resets++,showSaveNotification:(...args)=>messages.push(args),alert:assert.fail};
 vm.createContext(context);const start=html.indexOf('document.getElementById("addLog")?.addEventListener("click", async ()=>{');
 vm.runInContext(html.slice(start,html.indexOf('// klik na Prekliči urejanje',start)),context);
 await handler();assert.equal(resets,0);assert.equal(button.disabled,false);assert.equal(messages[0][1],false);assert.match(messages[0][0],/Ni povezave/);
});
