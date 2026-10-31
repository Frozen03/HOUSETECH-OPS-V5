const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const planner=require('../server/team-planner'),{benefits}=require('../server/payroll-benefits'),priority=require('../web/task-priority');
const distance=(a,b)=>a&&b?Math.hypot(a.lat-b.lat,a.lng-b.lng)*111:null;
const workers=[{email:'owner',roles:['Owner']},{email:'worker',roles:['zaposlen']},{email:'student',roles:['študent']},{email:'ceo',roles:['CEO']},{email:'lead',roles:['vodja']}];
const task={id:'a',text:'Vezava vtičnic',projectId:'p',location:{lat:46,lng:14},hours:2,priority:'Srednja'};
test('planner respects existing time, approved absence, staffing roles and task priority',()=>{
 const days=['2026-11-02'],existing=[{email:'worker',date:days[0],start:480,end:600,location:task.location}];
 const result=planner.planTeams({tasks:[{...task,id:'low',priority:'Nizka'},{...task,id:'high',priority:'Visoka'}],workers:workers.map(w=>({...w,unavailable:w.email==='ceo'?days:[]})),days,existing},{distance});
 assert.equal(result.assignments[0].taskId,'high');assert.ok(result.assignments.every(a=>!a.people.includes('owner')&&!a.people.includes('ceo')));assert.ok(result.assignments.every(a=>a.people.length===2));
 const meeting=planner.planTeams({tasks:[{...task,text:'Ogled objekta',hours:1}],workers,days},{distance});assert.deepEqual(meeting.assignments[0].people,['ceo']);
 const fallback=planner.planTeams({tasks:[task],workers:workers.filter(w=>['ceo','student'].includes(w.email)),days},{distance});assert.deepEqual(fallback.assignments[0].people,['ceo','student']);
 const unavailable=planner.planTeams({tasks:[task],workers:[{...workers[1],unavailable:days},workers[2]],days},{distance});assert.equal(unavailable.assignments.length,0);
 const single=planner.planTeams({tasks:[{...task,easyQuick:true}],workers:[workers[2]],days},{distance});assert.equal(single.assignments.length,0);
});
test('calendar unknown times block day; partial bookings permit work later with travel gap',()=>{
 const w=workers.slice(1,3),date='2026-11-02';
 assert.equal(planner.interval({time:'Dogovor ekipe'}).unknownTime,true);
 const existing=w.map(x=>({email:x.email,date,...planner.interval({time:'08:00–10:00'}),location:task.location}));
 const r=planner.planTeams({tasks:[task],workers:w,days:[date],existing},{distance});assert.equal(r.assignments[0].timeFrom,'10:00');assert.equal(r.assignments[0].timeTo,'12:00');
 const blocked=w.map(x=>({email:x.email,date,...planner.interval({time:'Dogovor ekipe'})}));assert.equal(planner.planTeams({tasks:[task],workers:w,days:[date],existing:blocked},{distance}).assignments.length,0);
});
test('priority rises one level after fourteen days and reaches high after twenty eight',()=>{
 const now=Date.parse('2026-11-01');assert.equal(priority.effective({priority:'Srednja',ts:now-14*86400000},now),'Visoka');assert.equal(priority.effective({priority:'Nizka',ts:now-14*86400000},now),'Srednja');assert.equal(priority.effective({priority:'Nizka',ts:now-28*86400000},now),'Visoka');
});
test('meal and round-trip commute count distinct journal dates, excluding approved leave',()=>{
 const jobs=[{email:'a',dateISO:'2026-10-01',hours:3},{email:'a',dateISO:'2026-10-01',hours:3},{email:'a',dateISO:'2026-10-02',hours:2},{email:'a',dateISO:'2026-10-03',hours:8}];
 const b=benefits({mealPerDay:7.5,mealMinHours:4,commuteKm:12,kmRate:0.21},jobs,{email:'a',leaves:[{email:'a',status:'approved',from:'2026-10-03'}]});assert.equal(b.workDays,2);assert.equal(b.mealDays,1);assert.equal(b.totalKm,48);assert.equal(b.transport,10.08);assert.equal(b.total,17.58);
});
test('project Excel omits people and includes objects only for multiple objects',()=>{
 const {settlementWorkbook}=require('../server/settlement-export'),ExcelJS=require('exceljs');const {buildSettlement}=require('../server/settlement-core');const fixture={projects:[{id:'p',name:'Projekt',objects:[{id:'a',name:'Hiša'},{id:'b',name:'Garaža'}]}],users:{},settings:{},jobs:[{id:'j',projectId:'p',email:'worker',dateISO:'2026-10-01',hours:8,objectEntries:[{objectId:'a',activity:'Montaža vtičnic 2 kos',materials:[{name:'Kabel',qty:2,uom:'m',price:2}]},{objectId:'b',activity:'Montaža luči 3 kos',materials:[]}]}]};
 for(const objects of [null,['b']]){const report=buildSettlement({kind:'projects',from:'2026-10-01',to:'2026-10-31',projectId:'p',objectIds:objects},fixture);const wb=settlementWorkbook(report,ExcelJS);for(const name of ['Delo','Material']){const headers=wb.getWorksheet(name).getRow(6).values;assert.ok(!headers.includes('Oseba')&&!headers.includes('Lastnik'));assert.equal(headers.includes('Objekt'),objects===null);}}
});
test('FURS parser distinguishes regular, limited and group VAT; names preserve Unicode',()=>{
 const {parse}=require('../server/customer-register');function row(scope,star){return scope.padEnd(2)+star.padEnd(2)+'12345678'+' '+'1234567890'+' '+'2020-01-01'+' '+'432100'+' '+'Žiga Elektrika d.o.o.'.padEnd(101)+'Ulica 1, 1000 Ljubljana'.padEnd(114)+'01'+' '+'87654321';}
 assert.equal(parse(row('','*'),'PO').vatStatus,'regular-si');assert.equal(parse(row('P','*'),'PO').vatStatus,'atypical');assert.equal(parse(row('Č','*'),'PO').vatStatus,'unverified');assert.equal(parse(row('',''),'PO').vatStatus,'consumer');assert.equal(parse(row('','*'),'PO').name,'Žiga Elektrika d.o.o.');
});
test('personal OneDrive validates browser state, encrypts refresh token and rotates it',async()=>{
 const oldEnv={...process.env},oldFetch=global.fetch,dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-personal-'));try{
 Object.assign(process.env,{JWT_SECRET:'test-personal-secret-not-live',ONEDRIVE_CLIENT_ID:'test-client',ONEDRIVE_CLIENT_SECRET:'test-client-secret',PUBLIC_URL:'https://test.invalid'});let refreshes=0;
 global.fetch=async(url,options)=>{if(String(url).endsWith('/me/drive'))return {ok:true,json:async()=>({id:'personal-drive',driveType:'personal'})};const fields=options.body;assert.equal(fields.get('client_id'),'test-client');if(fields.get('grant_type')==='authorization_code')assert.ok(fields.get('code_verifier'));else refreshes++;return {ok:true,json:async()=>({access_token:'access-private',refresh_token:refreshes?'rotated-private':'refresh-private',expires_in:0})};};
 const config={dataDir:dir,writeJSON:(f,d)=>fs.writeFileSync(f,JSON.stringify(d))},drive=require('../server/onedrive-personal').create(config);
 const bad=drive.begin();await assert.rejects(()=>drive.complete({state:bad.state,code:'code',cookieState:'other'}));
 const start=drive.begin();assert.ok(start.url.includes('/consumers/'));assert.ok(start.url.includes('code_challenge_method=S256'));await drive.complete({state:start.state,cookieState:start.state,code:'code'});
 assert.equal(drive.driveId(),'personal-drive');assert.equal(drive.status().personalConnected,true);assert.ok(!fs.readFileSync(path.join(dir,'onedrive-auth.json'),'utf8').includes('refresh-private'));await drive.access();assert.equal(refreshes,1);const restored=require('../server/onedrive-personal').create(config);await restored.access();assert.equal(refreshes,2);assert.ok(!JSON.stringify(restored.status()).includes('private'));
 }finally{global.fetch=oldFetch;process.env=oldEnv;fs.rmSync(dir,{recursive:true,force:true});}
});
test('address search returns explicit candidates and caches identical queries',async()=>{
 const old=global.fetch;let count=0;try{global.fetch=async url=>{count++;assert.equal(new URL(url).hostname,'photon.komoot.io');return {ok:true,json:async()=>({features:[{geometry:{coordinates:[14.5,46.1]},properties:{street:'Testna ulica',housenumber:'1',city:'Ljubljana'}}]})};};const lookup=require('../server/address-lookup').lookup,a=await lookup('Testna ulica 1, Ljubljana');assert.equal(a[0].lat,46.1);assert.equal(a[0].lng,14.5);assert.equal((await lookup('Testna ulica 1, Ljubljana'))[0].label,a[0].label);assert.equal(count,1);}finally{global.fetch=old;}
});
test('objects sharing project address inherit confirmed project coordinates, different addresses do not',()=>{
 const {locationFor}=require('../server/planning-tools'),locations={p:{address:'Ulica 1',lat:46,lng:14},a:{address:'Ulica 1'},b:{address:'Ulica 2'}};
 assert.equal(locationFor({projectId:'p',objectId:'a'},locations).lat,46);assert.equal(locationFor({projectId:'p',objectId:'b'},locations).lat,undefined);
});
