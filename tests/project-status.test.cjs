const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');

test('Owner closes and reopens projects without losing history; employee cannot close', async t => {
  const root = fs.mkdtempSync(path.join(__dirname, 'project-status-'));
  const secret = 'synthetic-project-test-secret-123456789';
  fs.writeFileSync(path.join(root,'users.json'), JSON.stringify({'owner@example.invalid':{roles:['Owner']},'worker@example.invalid':{roles:['zaposlen']},...Object.fromEntries(['CEO','vodja','sp','študent'].map((role,i)=>[`role${i}@example.invalid`,{roles:[role]}]))}));
  fs.writeFileSync(path.join(root,'teams.json'),JSON.stringify([{id:'test-team',name:'Test',leaderEmail:'role1@example.invalid',members:['role1@example.invalid'],projectIds:['p']}]));
  fs.writeFileSync(path.join(root,'projects.json'), JSON.stringify([{id:'p',name:'Test',paused:true,onHold:true,objects:[{id:'o',name:'Hiša'}],files:[{id:'f',name:'Načrt'}]}]));
  fs.writeFileSync(path.join(root,'jobs.json'), JSON.stringify([{id:'j',projectId:'p',email:'owner@example.invalid',dateISO:'2026-11-03',ts:1793703600000,activity:'Test',hours:2,materials:[]}]));
  const oldDate=Date.now()-8*86400000;
  fs.writeFileSync(path.join(root,'materials.json'),JSON.stringify([{id:'test-material',name:'Testni kabel 3x2.5',uom:'m',qty:100},{id:'group-cable',name:'Kontrolni kabel 2x1.5',uom:'m',qty:100}]));
  fs.writeFileSync(path.join(root,'todos.json'),JSON.stringify(['project','plan'].flatMap(kind=>['recent','expired','legacy'].map(age=>({id:kind+'-'+age,projectId:'p',...(kind==='plan'?{planId:'plan'}:{}),text:'Original',audience:'workers',by:'owner@example.invalid',done:true,doneAt:age==='legacy'?null:age==='expired'?oldDate:Date.now(),ts:Date.now()})))));
  const child = spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:'18789',DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>{errors+=String(chunk);});
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out')),15000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited: '+code+' '+errors));});});
  async function request(route, body, employee=false, method='PATCH',headers={}){
    const token=jwt.sign({sub:typeof employee==='string'?employee:employee?'worker@example.invalid':'owner@example.invalid',scope:'access'},secret,{expiresIn:'2m'});
    const res=await fetch('http://localhost:18789'+route,{method:body?method:'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  }
  await t.test('test roles affect backend permissions and can return to stored Owner roles',async()=>{
    assert.equal((await request('/auth/test-role',{role:'Owner'},true,'POST')).status,403);
    assert.equal((await request('/auth/test-role',{role:'invented'},false,'POST')).status,400);
    const switched=await request('/auth/test-role',{role:'zaposlen'},false,'POST');
    assert.equal(switched.status,200);assert.deepEqual(switched.data.user.roles,['zaposlen']);
    assert.equal(switched.data.user.canTestRoles,true);
    const headers={Authorization:'Bearer '+switched.data.access_token,'Content-Type':'application/json'};
    const denied=await fetch('http://localhost:18789/projects/p',{method:'PATCH',headers,body:JSON.stringify({done:true})});
    assert.equal(denied.status,403);
    const session=await fetch('http://localhost:18789/auth/session',{headers});
    assert.deepEqual((await session.json()).roles,['zaposlen']);
    const back=await fetch('http://localhost:18789/auth/test-role',{method:'POST',headers,body:JSON.stringify({role:null})});
    assert.equal(back.status,200);assert.deepEqual((await back.json()).user.roles,['Owner']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'users.json')))['owner@example.invalid'].roles,['Owner']);
  });
  assert.equal((await request('/projects/p',{done:true},true)).status,403);
  await t.test('student can complete tasks but cannot edit their contents',async()=>{
    const created=await request('/projects/p/todos',{text:'Student task'},false,'POST');
    const url='/projects/p/todos/'+created.data.id;
    const student='role3@example.invalid';
    assert.equal((await request(url,{text:'Changed'},student)).status,403);
    assert.equal((await request(url,{priority:'Visoka'},student)).status,403);
    assert.equal((await request(url,{done:true},student)).status,200);
    assert.equal((await request(url,{done:false},student)).status,200);
  });
  const closed=await request('/projects/p',{done:true});
  assert.equal(closed.status,200);
  assert.equal(closed.data.status,'done');assert.equal(closed.data.paused,false);assert.equal(closed.data.onHold,false);
  assert.ok(closed.data.completedAt);assert.equal(closed.data.objects.length,1);assert.equal(closed.data.files.length,1);
  assert.equal((await request('/projects?state=done')).data.length,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'jobs.json'))).length,1);
  const opened=await request('/projects/p',{done:false});
  assert.equal(opened.status,200,JSON.stringify(opened.data));
  assert.equal(opened.data.status,'active');assert.equal(opened.data.completed,false);assert.equal(opened.data.completedAt,null);
  assert.equal((await request('/projects?state=done')).data.length,0);
  const paused=await request('/projects/p',{done:false,paused:true,status:'paused'});
  assert.equal(paused.data.status,'paused');assert.equal(paused.data.paused,true);
  await t.test('journal duplicate material decisions prevent double consumption before confirmation',async()=>{
    const body={projectId:'p',hours:2,dateISO:'2026-11-04',objectEntries:[{objectId:'o',activity:'Test dela',materials:[{id:'test-material',name:'Testni kabel 3x2.5',qty:10,uom:'m',price:2}]}]};
    const first=await request('/jobs',body,false,'POST');assert.equal(first.status,201,JSON.stringify(first.data));
    const stock=()=>JSON.parse(fs.readFileSync(path.join(root,'materials.json'))).find(m=>m.id==='test-material').qty;
    const before=stock(),count=JSON.parse(fs.readFileSync(path.join(root,'jobs.json'))).length;
    const warning=await request('/jobs',body,true,'POST');
    assert.equal(warning.status,409);assert.equal(warning.data.code,'JOURNAL_MATERIAL_REVIEW_REQUIRED');
    assert.equal(stock(),before);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'jobs.json'))).length,count);
    const token=warning.data.conflicts[0].token;
    const no=await request('/jobs',{...body,materialDuplicateDecisions:{[token]:false}},true,'POST');
    assert.equal(no.status,201);assert.equal(no.data.materials.length,0);assert.equal(no.data.hours,2);assert.equal(stock(),before);
    const yes=await request('/jobs',{...body,materialDuplicateDecisions:{[token]:true}},true,'POST');
    assert.equal(yes.status,201);assert.equal(stock(),before-10);assert.equal(yes.data.materialDuplicateReviews[0].additionalConsumption,true);
    const update={...body,hours:3};
    const unchanged=await request('/jobs/'+yes.data.id,update,true,'PUT');assert.equal(unchanged.status,200);assert.equal(stock(),before-10);
    update.objectEntries[0].materials[0].qty=12;
    const editWarning=await request('/jobs/'+yes.data.id,update,true,'PUT');assert.equal(editWarning.status,409);assert.equal(stock(),before-10);
    const editToken=editWarning.data.conflicts[0].token;
    const edited=await request('/jobs/'+yes.data.id,{...update,materialDuplicateDecisions:{[editToken]:false}},true,'PUT');
    assert.equal(edited.status,200);assert.equal(edited.data.materials.length,0);assert.equal(stock(),before);
  });
  await t.test('every role appends objects to a single same-interval journal; retries never duplicate hours',async()=>{
    const employees=['owner@example.invalid','worker@example.invalid',...Array.from({length:4},(_,i)=>`role${i}@example.invalid`)];
    for(let i=0;i<employees.length;i++){
      const material={id:'group-cable',name:'Kontrolni kabel 2x1.5',uom:'m',qty:2};
      const groupStock=()=>JSON.parse(fs.readFileSync(path.join(root,'materials.json'))).find(m=>m.id==='group-cable').qty;
      const body={projectId:'p',dateISO:`2026-10-${20+i}`,timeFrom:'07:00',timeTo:'15:00',hours:8,objectEntries:[{objectId:'o',activity:'Prvo delo',materials:i===1?[material]:[]}]};
      const first=await request('/jobs',body,employees[i],'POST');assert.equal(first.status,201,JSON.stringify(first.data));
      const secondBody={...body,objectEntries:[{objectId:'other-object',activity:'Drugo delo',materials:i===1?[{...material,qty:3}]:[]}]};
      const next=await request('/jobs',secondBody,employees[i],'POST');assert.equal(next.status,200,JSON.stringify(next.data));
      assert.equal(next.data.id,first.data.id);assert.equal(next.data.hours,8);assert.equal(next.data.objectEntries.length,2);
      const retry=await request('/jobs',secondBody,employees[i],'POST');assert.equal(retry.status,200);assert.equal(retry.data.id,first.data.id);
      if(i===1){assert.equal(groupStock(),95);assert.equal(next.data.materials.reduce((sum,m)=>sum+Number(m.qty),0),5);}
      const conflict=await request('/jobs',{...secondBody,hours:6},employees[i],'POST');assert.equal(conflict.status,409);
      const saved=JSON.parse(fs.readFileSync(path.join(root,'jobs.json'))).filter(j=>j.email===employees[i]&&j.dateISO===body.dateISO);
      assert.equal(saved.length,1);assert.equal(saved[0].hours,8);
    }
  });
  await t.test('both To-Do endpoints enforce the reopening window before any mutation',async()=>{
    const savedTasks=JSON.parse(fs.readFileSync(path.join(root,'todos.json')));
    const original=savedTasks.find(t=>t.id==='project-expired');
    const edited=await request('/projects/p/todos/project-expired',{text:'Posodobljeno besedilo',priority:'Visoka',objectId:'o'});
    assert.equal(edited.status,200);assert.equal(edited.data.text,'Posodobljeno besedilo');
    assert.equal(edited.data.doneAt,original.doneAt);assert.equal(edited.data.done,true);
    assert.equal(edited.data.objectId,'o');assert.equal(edited.data.priority,'Visoka');
    const empty=await request('/projects/p/todos/project-expired',{text:'   ',objectId:'',priority:'Nizka'});
    assert.equal(empty.status,400);
    const persisted=JSON.parse(fs.readFileSync(path.join(root,'todos.json'))).find(t=>t.id==='project-expired');
    assert.equal(persisted.objectId,'o');assert.equal(persisted.priority,'Visoka');
    await request('/projects/p/todos/project-expired',{text:'Original'});
    for(const kind of ['project','plan']){
      const endpoint=age=>kind==='plan'?'/workplan/todos/plan-'+age:'/projects/p/todos/project-'+age;
      assert.equal((await request(endpoint('recent'),{done:false})).status,200);
      const completed=await request(endpoint('recent'),{done:true});
      assert.ok(completed.data.doneAt);
      const retry=await request(endpoint('recent'),{done:true});
      assert.equal(retry.data.doneAt,completed.data.doneAt);
      assert.equal((await request(endpoint('expired'),{done:true})).data.doneAt,oldDate);
      for(const age of ['expired','legacy']){
        const denied=await request(endpoint(age),{done:false,text:'Must not be applied'});
        assert.equal(denied.status,403);
        assert.equal(denied.data.code,'TODO_REOPEN_WINDOW_CLOSED');
        const saved=JSON.parse(fs.readFileSync(path.join(root,'todos.json'))).find(t=>t.id===kind+'-'+age);
        assert.equal(saved.done,true);assert.equal(saved.text,'Original');
      }
    }
    assert.equal((await request('/projects/p/todos/project-expired',{done:false},true)).status,403);
  });
  await t.test('project and task creation replay the same key once, without bypassing authorization',async()=>{
    for(const [route,body]of [['/projects',{name:'Single project'}],['/projects/p/todos',{text:'Single task',objectId:'o'}]]){
      const headers={'Idempotency-Key':'create-test-key-00000001'};
      const first=await request(route,body,false,'POST',headers);assert.equal(first.status,201);
      const repeat=await request(route,body,false,'POST',headers);assert.equal(repeat.status,201,JSON.stringify(repeat.data));assert.equal(repeat.data.id,first.data.id);
      const changed=await request(route,{...body,extra:true},false,'POST',headers);assert.equal(changed.status,409);
    }
    assert.equal((await request('/projects',{name:'Single project'},true,'POST',{'Idempotency-Key':'create-test-key-00000001'})).status,403);
    const headers={'Idempotency-Key':'create-test-retry-0000001'};
    assert.equal((await request('/projects',{name:''},false,'POST',headers)).status,400);
    assert.equal((await request('/projects',{name:'Corrected'},false,'POST',headers)).status,201);
  });
});
