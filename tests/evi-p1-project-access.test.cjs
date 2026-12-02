const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const policy=require('../server/team-access');

test('isMyTeamProject is true for Owner and CEO and for members of a team that holds the project',()=>{
  const teams=[
    {id:'a',leaderEmail:'lead@example.invalid',members:['lead@example.invalid','worker@example.invalid','student@example.invalid','sp@example.invalid'],projectIds:['own','shared']},
    {id:'b',leaderEmail:'other@example.invalid',members:['other@example.invalid','fitter@example.invalid'],projectIds:['other','shared']}
  ];
  const access=policy.create(()=>teams);
  const owner={email:'owner@example.invalid',roles:['Owner']};
  const ceo={email:'ceo@example.invalid',roles:['CEO']};
  const lead={email:'lead@example.invalid',roles:['vodja']};
  const worker={email:'worker@example.invalid',roles:['zaposlen']};
  const student={email:'student@example.invalid',roles:['študent']};
  const contractor={email:'sp@example.invalid',roles:['sp']};
  const outsider={email:'outsider@example.invalid',roles:['zaposlen']};
  for(const user of [owner,ceo]){
    assert.equal(access.isMyTeamProject(user,'own'),true);
    assert.equal(access.isMyTeamProject(user,'missing'),true);
  }
  for(const user of [lead,worker,student,contractor]){
    assert.equal(access.isMyTeamProject(user,'own'),true);
    assert.equal(access.isMyTeamProject(user,'shared'),true);
    assert.equal(access.isMyTeamProject(user,'other'),false);
  }
  assert.equal(access.isMyTeamProject({email:'other@example.invalid',roles:['vodja']},'other'),true);
  assert.equal(access.isMyTeamProject({email:'fitter@example.invalid',roles:['zaposlen']},'other'),true);
  assert.equal(access.isMyTeamProject(outsider,'own'),false);
  assert.equal(access.isMyTeamProject({roles:['zaposlen']},'own'),false);
  assert.deepEqual(access.projectTeamIds('shared'),['a','b']);
  assert.deepEqual(access.projectTeamIds('own'),['a']);
  assert.deepEqual(access.projectTeamIds('none'),[]);
  assert.deepEqual(teams[0].projectIds,['own','shared']);
});

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function multipart(field,filename,bytes,type){
  const boundary='----htp1'+Math.random().toString(16).slice(2);
  const body=Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  return {body,headers:{'Content-Type':'multipart/form-data; boundary='+boundary}};
}

test('unlocked projects are visible across teams and other-team writes stay denied',async t=>{
  const root=fs.mkdtempSync(path.join(__dirname,'evi-p1-')),secret='synthetic-evi-p1-secret-1234567890',port=await freePort();
  const email=key=>key+'@example.invalid';
  const users={
    owner:{name:'Owner',roles:['Owner']},
    lead:{name:'Vodja',roles:['vodja']},
    worker:{name:'Zaposlen',roles:['zaposlen']},
    otherlead:{name:'Drugi vodja',roles:['vodja']},
    other:{name:'Drugi',roles:['zaposlen']},
    books:{name:'Racun',roles:['racunovodja']}
  };
  const accounts=Object.fromEntries(Object.entries(users).map(([key,user])=>[email(key),user]));
  const pdf=Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const jpeg=Buffer.from([0xFF,0xD8,0xFF,0xD9]);
  const thumb='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp';
  fs.mkdirSync(path.join(root,'uploads','projects','own'),{recursive:true});
  fs.mkdirSync(path.join(root,'uploads','projects','other'),{recursive:true});
  fs.mkdirSync(path.join(root,'uploads-thumbs'),{recursive:true});
  fs.writeFileSync(path.join(root,'uploads','projects','own','note.pdf'),pdf);
  fs.writeFileSync(path.join(root,'uploads','projects','other','note.pdf'),pdf);
  fs.writeFileSync(path.join(root,'uploads','own-photo.jpg'),jpeg);
  fs.writeFileSync(path.join(root,'uploads-thumbs',thumb),Buffer.from('THUMB'));
  const file=id=>({id,filename:'note.pdf',originalName:'note.pdf',type:'application/pdf',size:pdf.length});
  const projects=[
    {id:'own',name:'Svoj',address:'Ulica 1',locked:false,status:'active',paused:false,done:false,objects:[{id:'o',name:'Hiša'}],files:[file('own-file')]},
    {id:'other',name:'Tuj',address:'Ulica 2',locked:false,status:'active',paused:false,done:false,objects:[{id:'o2',name:'Garaža'}],files:[file('other-file')]},
    {id:'locked-own',name:'Sejf',address:'Sejf',locked:true,status:'active',objects:[],files:[file('locked-file')]},
    {id:'locked-other',name:'Tuj sef',address:'Tuj',locked:true,status:'active',objects:[],files:[]}
  ];
  fs.mkdirSync(path.join(root,'uploads','projects','locked-own'),{recursive:true});
  fs.writeFileSync(path.join(root,'uploads','projects','locked-own','note.pdf'),pdf);
  const teams=[
    {id:'team-a',name:'A',leaderEmail:email('lead'),members:[email('lead'),email('worker')],projectIds:['own','locked-own']},
    {id:'team-b',name:'B',leaderEmail:email('otherlead'),members:[email('otherlead'),email('other')],projectIds:['other','locked-other']}
  ];
  const todos=[
    {id:'todo-own',projectId:'own',text:'Svoja naloga',audience:'workers',done:false,doneAt:null,ts:1,by:email('lead')},
    {id:'todo-other',projectId:'other',text:'Tuja naloga',audience:'workers',done:false,doneAt:null,ts:2,by:email('other')}
  ];
  const jobs=[
    {id:'job-own',projectId:'own',email:email('worker'),employee:'Zaposlen',activity:'Delo',hours:1,ts:1700000000000,dateISO:'2026-11-01',photos:[{id:'photo-own',url:'/uploads/own-photo.jpg',type:'image/jpeg',thumb,ts:1,by:email('worker')}]},
    {id:'job-other',projectId:'other',email:email('other'),employee:'Drugi',activity:'Delo',hours:1,ts:1700000001000,dateISO:'2026-11-02',photos:[{id:'photo-other',url:'/uploads/own-photo.jpg',type:'image/jpeg',thumb,ts:2,by:email('other')}]}
  ];
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify(accounts));
  fs.writeFileSync(path.join(root,'projects.json'),JSON.stringify(projects));
  fs.writeFileSync(path.join(root,'teams.json'),JSON.stringify(teams));
  fs.writeFileSync(path.join(root,'todos.json'),JSON.stringify(todos));
  fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));
  fs.mkdirSync(path.join(root,'workplans'));
  fs.writeFileSync(path.join(root,'workplans','plan-2026-12.json'),JSON.stringify({days:{'2026-12-02':[
    {id:'plan-own',projectId:'own',people:[email('worker')],note:'Svoj plan'},
    {id:'plan-other',projectId:'other',people:[email('other')],note:'Tuj plan'}
  ]}}));
  const storedProjects=fs.readFileSync(path.join(root,'projects.json'),'utf8');
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+' '+errors));});});
  async function request(who,url,method='GET',body,headers={}){
    const token=jwt.sign({sub:email(who),scope:'access'},secret,{expiresIn:'5m'});
    const res=await fetch('http://127.0.0.1:'+port+url,{method,headers:{Authorization:'Bearer '+token,...headers},...(body===undefined?{}:{body})});
    const buf=Buffer.from(await res.arrayBuffer());
    let data=null;const text=buf.toString('utf8');
    if(text){try{data=JSON.parse(text);}catch{data=text;}}
    return {status:res.status,data,body:buf};
  }
  function json(who,url,method,payload){return request(who,url,method,JSON.stringify(payload),{'Content-Type':'application/json'});}
  const listed=await request('lead','/projects');
  assert.equal(listed.status,200);
  assert.deepEqual(listed.data.map(p=>p.id),['own','other','locked-own']);
  assert.equal(listed.data.find(p=>p.id==='own').myTeam,true);
  assert.equal(listed.data.find(p=>p.id==='other').myTeam,false);
  assert.deepEqual(listed.data.find(p=>p.id==='own').teamIds,['team-a']);
  assert.deepEqual(listed.data.find(p=>p.id==='other').teamIds,['team-b']);
  assert.equal(listed.data.some(p=>p.id==='locked-other'),false);
  assert.equal(fs.readFileSync(path.join(root,'projects.json'),'utf8'),storedProjects);
  const workerList=await request('worker','/projects');
  assert.deepEqual(workerList.data.map(p=>p.id),['own','other']);
  assert.equal(workerList.data.find(p=>p.id==='own').myTeam,true);
  assert.equal(workerList.data.find(p=>p.id==='other').myTeam,false);
  const ownerList=await request('owner','/projects');
  assert.deepEqual(ownerList.data.map(p=>p.id).sort(),['locked-other','locked-own','other','own']);
  assert.equal(ownerList.data.every(p=>p.myTeam===true),true);

  for(const who of ['lead','worker','owner']){
    for(const route of ['/files','/files/other-file','/todos','/media']){
      const result=await request(who,'/projects/other'+route);
      assert.equal(result.status,200,who+' '+route+' '+JSON.stringify(result.data).slice(0,180));
    }
    const ownMedia=await request(who,'/projects/own/media/photo-own');
    assert.equal(ownMedia.status,200,who+' '+ownMedia.body.slice(0,40).toString());
    const ownThumb=await request(who,'/projects/own/media/photo-own/thumb');
    assert.equal(ownThumb.status,200);
    assert.equal(ownThumb.body.toString(),'THUMB');
  }
  const foreignMedia=await request('lead','/projects/other/media/photo-other');
  assert.equal(foreignMedia.status,403);
  assert.deepEqual(foreignMedia.data,{error:'Ni dovoljenja.'});
  const foreignThumb=await request('lead','/projects/other/media/photo-other/thumb');
  assert.equal(foreignThumb.status,403);

  for(const who of ['lead','worker']){
    for(const id of ['locked-own','locked-other']){
      if(who==='lead'&&id==='locked-own')continue;
      for(const route of ['/files','/todos','/media']){
        const denied=await request(who,'/projects/'+id+route);
        assert.equal(denied.status,403,who+' '+id+route);
        assert.deepEqual(denied.data,{error:'PROJECT_LOCKED'});
      }
    }
    const lockedJob=await json(who,'/jobs','POST',{projectId:'locked-other',activity:'Ne',hours:1});
    assert.equal(lockedJob.status,403);
    assert.deepEqual(lockedJob.data,{error:'PROJECT_LOCKED'});
  }
  assert.equal((await request('lead','/projects/locked-own/files')).status,200);
  assert.equal((await request('owner','/projects/locked-other/files')).status,200);
  assert.equal((await request('owner','/projects/locked-own/todos')).status,200);

  const createdOwn=await json('worker','/projects/own/todos','POST',{text:'Nova svoja',objectId:'o'});
  assert.equal(createdOwn.status,201,JSON.stringify(createdOwn.data));
  const createdOther=await json('worker','/projects/other/todos','POST',{text:'Nova tuja'});
  assert.equal(createdOther.status,403);
  assert.equal((await json('lead','/projects/other/todos','POST',{text:'Vodja tuja'})).status,403);
  assert.equal((await json('owner','/projects/other/todos','POST',{text:'Owner tuja'})).status,201);
  const edited=await json('lead','/projects/other/todos/todo-other','PATCH',{text:'Spremenjeno',objectId:'o2',priority:'Visoka',title:'Naslov',description:'Opis',done:true});
  assert.equal(edited.status,403);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'todos.json'),'utf8')).find(item=>item.id==='todo-other').text,'Tuja naloga');
  for(const payload of [{objectId:'o2'},{priority:'Visoka'},{title:'Naslov'},{description:'Opis'},{due:Date.now()}]){
    assert.equal((await json('worker','/projects/other/todos/todo-other','PATCH',payload)).status,403,JSON.stringify(payload));
  }
  const completed=await json('worker','/projects/other/todos/todo-other','PATCH',{done:true,doneBy:email('worker'),doneAt:1});
  assert.equal(completed.status,200,JSON.stringify(completed.data));
  assert.equal(completed.data.done,true);
  assert.equal(completed.data.text,'Tuja naloga');
  assert.equal((await json('lead','/projects/other/todos/todo-other','PATCH',{completed:false})).status,200);
  assert.equal((await json('lead','/projects/own/todos/todo-own','PATCH',{text:'Urejeno'})).status,200);
  assert.equal((await request('lead','/projects/other/todos/todo-other','DELETE')).status,403);
  assert.equal((await request('worker','/projects/own/todos/'+createdOwn.data.id,'DELETE')).status,403);
  assert.equal((await request('lead','/projects/own/todos/'+createdOwn.data.id,'DELETE')).status,204);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'todos.json'),'utf8')).some(item=>item.id==='todo-other'),true);

  const uploadPdf=multipart('file','opomba.pdf',pdf,'application/pdf');
  assert.equal((await request('lead','/projects/other/files','POST',uploadPdf.body,uploadPdf.headers)).status,403);
  assert.equal((await request('worker','/projects/other/files','POST',uploadPdf.body,uploadPdf.headers)).status,403);
  assert.equal((await request('lead','/projects/own/files','POST',uploadPdf.body,uploadPdf.headers)).status,201);
  assert.equal((await request('books','/projects/other/files','POST',uploadPdf.body,uploadPdf.headers)).status,201);
  assert.equal((await request('lead','/projects/other/files/other-file','DELETE')).status,403);
  assert.equal((await request('owner','/projects/other/files/other-file','DELETE')).status,204);
  for(const method of ['PATCH','PUT','DELETE']){
    const denied=method==='DELETE'?await request('lead','/projects/other','DELETE'):await json('lead','/projects/other',method,{name:'Ne'});
    assert.equal(denied.status,403,method);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'projects.json'),'utf8')).find(p=>p.id==='other').name,'Tuj');

  const photo=multipart('photos','foto.jpg',jpeg,'image/jpeg');
  const uploaded=await request('lead','/upload','POST',photo.body,photo.headers);
  assert.equal(uploaded.status,200,JSON.stringify(uploaded.data));
  assert.ok(uploaded.data.files[0].url.startsWith('/uploads/'));
  const job=await json('lead','/jobs','POST',{projectId:'other',activity:'Montaža',hours:2,dateISO:'2026-12-02',photos:[{url:uploaded.data.files[0].url,type:'image/jpeg'}]});
  assert.equal(job.status,201,JSON.stringify(job.data));
  assert.equal(job.data.projectId,'other');
  const mine=await request('lead','/jobs?id='+encodeURIComponent(job.data.id));
  assert.equal(mine.status,200);
  assert.equal(mine.data.some(row=>row.id===job.data.id),true);
  const updated=await json('lead','/jobs/'+job.data.id,'PUT',{projectId:'other',activity:'Posodobljeno',hours:3});
  assert.equal(updated.status,200,JSON.stringify(updated.data));
  assert.equal(updated.data.activity,'Posodobljeno');
  const photoRead=await request('lead',uploaded.data.files[0].url);
  assert.equal(photoRead.status,200);
  const workerJob=await json('worker','/jobs','POST',{projectId:'other',activity:'Pomoč',hours:1,dateISO:'2026-12-03'});
  assert.equal(workerJob.status,201,JSON.stringify(workerJob.data));
  assert.equal((await json('worker','/jobs/'+workerJob.data.id,'PUT',{projectId:'other',activity:'Še',hours:2})).status,200);
  assert.equal((await json('lead','/jobs/job-other','PUT',{projectId:'own',activity:'Ne'})).status,403);
  const ownLockedJob=await json('lead','/jobs','POST',{projectId:'locked-own',activity:'Sejf',hours:1,dateISO:'2026-12-04'});
  assert.equal(ownLockedJob.status,201,JSON.stringify(ownLockedJob.data));
  const plan=await request('lead','/workplan/month?start=2026-12-01');
  assert.deepEqual(plan.data.days['2026-12-02'].map(item=>item.id),['plan-own']);
});
