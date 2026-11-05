const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const {localDay,atOne,addDays}=require('../server/journal-reminders');
test('nightly catch-up creates personal alerts including s.p.; manual review is gone and preview is local-only',async t=>{
 const root=fs.mkdtempSync(path.join(__dirname,'nightly-journals-')),secret='synthetic-nightly-journal-secret-123456789';
 const write=(name,data)=>fs.writeFileSync(path.join(root,name),JSON.stringify(data));
 const users={owner:{roles:['Owner','CEO']},ceo:{roles:['CEO']},worker:{roles:['zaposlen']},student:{roles:['študent']},lead:{roles:['vodja']},sp:{roles:['sp']},absent:{roles:['zaposlen']},submitted:{roles:['zaposlen']},accountant:{roles:['racunovodja']}};
 write('users.json',users);write('projects.json',[{id:'p',name:'Projekt',objects:[]}]);
 const today=localDay(Date.now()),due=Date.now()>=atOne(today)?today:addDays(today,-1),date=addDays(due,-2);
 write('journal-reminders.json',{version:1,lastRunDay:addDays(due,-1),alerts:[]});
 write('journal-review.json',{status:'pending',id:'retired-review'});const oldReview=fs.readFileSync(path.join(root,'journal-review.json'),'utf8');
 write('jobs.json',[{id:'existing',email:'submitted',projectId:'p',dateISO:date,ts:Date.parse(date+'T12:00:00Z'),hours:8,activity:'Oddano',materials:[]}]);
 write('leaves.json',[{email:'absent',status:'approved',from:date,to:date}]);
 fs.mkdirSync(path.join(root,'workplans'));write('workplans/plan-'+date.slice(0,7)+'.json',{days:{[date]:[{id:'plan',projectId:'p',people:Object.keys(users)}]}});
 const earlyDate=addDays(due,-1),earlyFile=path.join(root,'workplans','plan-'+earlyDate.slice(0,7)+'.json'),earlyPlan=fs.existsSync(earlyFile)?JSON.parse(fs.readFileSync(earlyFile)):{days:{}};earlyPlan.days[earlyDate]=[{id:'early-plan',projectId:'p',people:['worker','student']}];fs.writeFileSync(earlyFile,JSON.stringify(earlyPlan));
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:'18797',DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',x=>errors+=x);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));assert.ok(path.resolve(root).startsWith(path.resolve(__dirname)+path.sep));fs.rmSync(root,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout '+errors)),15000);child.stdout.on('data',x=>{if(String(x).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 async function request(who,url,body){const token=jwt.sign({sub:who,scope:'access'},secret,{expiresIn:'2m'});const r=await fetch('http://localhost:18797'+url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
 for(const who of ['worker','student','lead','sp']){const r=await request(who,'/journal-alerts');assert.equal(r.status,200);assert.equal(r.data.count,['worker','student'].includes(who)?2:1,JSON.stringify(r.data)+errors);assert.equal(r.data.alerts[0].email,who);assert.equal(r.data.alerts[0].date,date);}
 assert.equal((await request('owner','/journal-alerts')).data.count,4);assert.equal((await request('ceo','/journal-alerts')).data.count,4);assert.equal((await request('accountant','/journal-alerts')).data.count,0);
 assert.equal((await request('owner','/journal-review/check',{})).status,410);assert.equal(fs.readFileSync(path.join(root,'journal-review.json'),'utf8'),oldReview);
 assert.equal((await request('owner','/auth/session')).data.canPreviewJournalAlerts,true);
 const preview=await request('owner','/journal-alerts/preview?scope=personal');assert.equal(preview.data.demo,true);assert.equal(preview.data.scope,'personal');assert.equal((await request('worker','/journal-alerts/preview')).status,404);
 assert.equal((await request('owner','/journal-alerts')).data.count,4);
 const workerAlert=(await request('worker','/journal-alerts')).data.alerts.find(a=>a.date===date);
 assert.equal((await request('worker','/journal-alerts/dismiss',{id:workerAlert.id,reason:''})).status,400);
 assert.equal((await request('student','/journal-alerts/dismiss',{id:workerAlert.id,reason:'Napačen plan'})).status,404);
 const ignored=await request('worker','/journal-alerts/dismiss',{id:workerAlert.id,reason:'Nisem delal na tem projektu.'});assert.equal(ignored.status,200);assert.equal(ignored.data.dismissedCount,1);
 const ownerView=(await request('owner','/journal-alerts')).data;assert.equal(ownerView.count,4);assert.equal(ownerView.alerts.find(a=>a.id===workerAlert.id).employeeDismissal.reason,'Nisem delal na tem projektu.');
 assert.equal((await request('student','/journal-alerts/restore',{id:workerAlert.id})).status,404);
 assert.equal((await request('worker','/journal-alerts/restore',{id:workerAlert.id})).data.count,2);
 assert.equal((await request('ceo','/journal-alerts/dismiss',{id:workerAlert.id,reason:'Napačno planiran.'})).data.count,3);
 assert.equal((await request('owner','/journal-alerts')).data.count,4);
 assert.equal((await request('ceo','/journal-alerts/restore',{id:workerAlert.id})).data.count,4);
 assert.equal((await request('worker','/jobs',{projectId:'p',activity:'Naknadno oddan dnevnik',hours:8,dateISO:date,materials:[]})).status,201);
 assert.equal((await request('worker','/journal-alerts')).data.count,1);assert.equal((await request('owner','/journal-alerts')).data.count,3);
});
