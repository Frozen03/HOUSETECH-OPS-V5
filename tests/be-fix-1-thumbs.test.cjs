const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),{EventEmitter}=require('events'),jwt=require('jsonwebtoken'),sharp=require('sharp');
const thumbs=require('../server/thumbnails');
const repo=path.resolve(__dirname,'..');
const STORED='11111111-2222-4333-8444-555555555555.webp';
const FORGED='ffffffff-ffff-4fff-8fff-ffffffffffff.webp';
const SPOOFED='00000000-0000-0000-0000-000000000000.webp';

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function heic(){const buf=Buffer.alloc(12);buf.writeUInt32BE(12,0);buf.write('ftyp',4);buf.write('heic',8);return buf;}
async function raster(width,height,format){
  const image=sharp({create:{width,height,channels:3,background:{r:180,g:40,b:40}}});
  return format==='jpg'?image.jpeg().toBuffer():image.png().toBuffer();
}
function walk(dir,acc=[]){
  if(!fs.existsSync(dir))return acc;
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const full=path.join(dir,entry.name);
    if(entry.isDirectory())walk(full,acc);else acc.push(full);
  }
  return acc;
}

test('thumbnail path checks reject traversal and client thumbs are stripped',()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-path-'));
  try{
    assert.deepEqual(Object.keys(thumbs).sort(),['THUMB_NAME_RE','createThumbnail','getThumbsDir','lookupUploadThumb','recordUploadThumb','resolveThumbPath','stripClientThumbs']);
    assert.equal(thumbs.getThumbsDir(data),path.join(data,'uploads-thumbs'));
    assert.equal(path.relative(path.join(data,'uploads'),thumbs.getThumbsDir(data)).startsWith('..'),true);
    assert.equal(thumbs.resolveThumbPath(data,'../x.webp'),null);
    assert.equal(thumbs.resolveThumbPath(data,'..\\x.webp'),null);
    assert.equal(thumbs.resolveThumbPath(data,'not-a-uuid.webp'),null);
    assert.equal(thumbs.resolveThumbPath(data,'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz.webp'),null);
    assert.equal(thumbs.resolveThumbPath(data,STORED+'/../'+STORED),null);
    assert.equal(thumbs.resolveThumbPath(data,'/'+STORED),null);
    assert.equal(thumbs.resolveThumbPath(data,STORED),path.join(data,'uploads-thumbs',STORED));
    assert.ok(thumbs.THUMB_NAME_RE.test(STORED));
    const payload={thumb:FORGED,photos:[{url:'/uploads/a.jpg',name:'a',thumb:FORGED,nested:{thumb:FORGED}}],files:[{url:'/uploads/b.png',thumb:'nope.webp'}]};
    assert.equal(thumbs.stripClientThumbs(payload),payload);
    assert.equal(payload.thumb,undefined);
    assert.equal(payload.photos[0].thumb,undefined);
    assert.equal(payload.photos[0].nested.thumb,undefined);
    assert.equal(payload.photos[0].url,'/uploads/a.jpg');
    assert.equal(payload.files[0].thumb,undefined);
    assert.equal(thumbs.stripClientThumbs(null),null);
  }finally{fs.rmSync(data,{recursive:true,force:true});}
});

test('createThumbnail writes one bounded webp at a time and skips pdf, heic and corrupt input',async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-unit-'));
  try{
    const png=path.join(data,'wide.png'),jpg=path.join(data,'small.jpg'),pdf=path.join(data,'a.pdf'),bad=path.join(data,'bad.jpg'),heicPath=path.join(data,'a.heic');
    await sharp(await raster(800,200,'png')).toFile(png);
    await sharp(await raster(120,80,'jpg')).toFile(jpg);
    fs.writeFileSync(pdf,Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'));
    fs.writeFileSync(bad,Buffer.concat([Buffer.from([0xFF,0xD8,0xFF]),Buffer.from('not-a-jpeg')]));
    fs.writeFileSync(heicPath,heic());
    const [large,small]=await Promise.all([thumbs.createThumbnail(png,data),thumbs.createThumbnail(jpg,data)]);
    assert.match(large.thumb,thumbs.THUMB_NAME_RE);
    assert.match(small.thumb,thumbs.THUMB_NAME_RE);
    assert.notEqual(large.thumb,small.thumb);
    const wide=await sharp(path.join(data,'uploads-thumbs',large.thumb)).metadata();
    const tiny=await sharp(path.join(data,'uploads-thumbs',small.thumb)).metadata();
    assert.equal(wide.format,'webp');assert.equal(wide.width,400);assert.equal(wide.height,100);
    assert.equal(tiny.format,'webp');assert.equal(tiny.width,120);assert.equal(tiny.height,80);
    assert.equal(await thumbs.createThumbnail(pdf,data),null);
    assert.equal(await thumbs.createThumbnail(bad,data),null);
    assert.equal(await thumbs.createThumbnail(heicPath,data),null);
    assert.deepEqual(fs.readdirSync(path.join(data,'uploads-thumbs')).sort(),[large.thumb,small.thumb].sort());
    assert.equal(fs.existsSync(path.join(data,'thumbs')),false);
    assert.equal(fs.existsSync(path.join(data,'uploads')),false);
  }finally{fs.rmSync(data,{recursive:true,force:true});}
});

test('upload thumb index keeps server urls and ignores forged or missing thumbs',()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-index-'));
  const other=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-index-'));
  const broken=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-index-'));
  try{
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/a.jpg',STORED),true);
    assert.equal(thumbs.lookupUploadThumb(data,'/uploads/a.jpg'),null);
    fs.writeFileSync(path.join(thumbs.getThumbsDir(data),STORED),'webp');
    assert.equal(thumbs.lookupUploadThumb(data,'/uploads/a.jpg'),STORED);
    assert.equal(thumbs.lookupUploadThumb(data,'/uploads/a.jpg?spoof=1'),null);
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/../etc/passwd',STORED),false);
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/nested/a.jpg',STORED),false);
    assert.equal(thumbs.recordUploadThumb(data,'https://evil.example/uploads/a.jpg',STORED),false);
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/a.jpg','../'+STORED),false);
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/a.jpg',SPOOFED.slice(0,-5)),false);
    assert.equal(thumbs.recordUploadThumb(data,'/uploads/a.jpg',STORED),true);
    const index=JSON.parse(fs.readFileSync(path.join(data,'uploads-thumbs','index.json'),'utf8'));
    assert.deepEqual(index,{'/uploads/a.jpg':STORED});
    assert.equal(fs.readdirSync(thumbs.getThumbsDir(data)).some(name=>name.endsWith('.tmp')),false);

    fs.mkdirSync(thumbs.getThumbsDir(other),{recursive:true});
    fs.writeFileSync(path.join(thumbs.getThumbsDir(other),STORED),'webp');
    fs.writeFileSync(path.join(thumbs.getThumbsDir(other),'index.json'),JSON.stringify({
      '/uploads/ok.jpg':STORED,
      '/uploads/bad.jpg':'not-a-uuid.webp',
      '/etc/passwd':STORED,
      '/uploads/../x.jpg':STORED,
      '/uploads/missing.jpg':FORGED,
      '/uploads/%2e%2e/secret.jpg':STORED
    }));
    assert.equal(thumbs.lookupUploadThumb(other,'/uploads/ok.jpg'),STORED);
    assert.equal(thumbs.lookupUploadThumb(other,'/uploads/a.jpg'),null);
    assert.equal(thumbs.lookupUploadThumb(data,'/uploads/ok.jpg'),null);
    assert.equal(thumbs.lookupUploadThumb(other,'/uploads/bad.jpg'),null);
    assert.equal(thumbs.lookupUploadThumb(other,'/etc/passwd'),null);
    assert.equal(thumbs.lookupUploadThumb(other,'/uploads/missing.jpg'),null);
    assert.equal(thumbs.lookupUploadThumb(other,'/uploads/%2e%2e/secret.jpg'),null);

    fs.mkdirSync(thumbs.getThumbsDir(broken),{recursive:true});
    fs.writeFileSync(path.join(thumbs.getThumbsDir(broken),'index.json'),'{');
    assert.equal(thumbs.lookupUploadThumb(broken,'/uploads/ok.jpg'),null);
    fs.unlinkSync(path.join(data,'uploads-thumbs',STORED));
    assert.equal(thumbs.lookupUploadThumb(data,'/uploads/a.jpg'),null);
  }finally{
    fs.rmSync(data,{recursive:true,force:true});
    fs.rmSync(other,{recursive:true,force:true});
    fs.rmSync(broken,{recursive:true,force:true});
  }
});

test('postgres request lock skips /upload and /uploads downloads without detaching finance routes',async t=>{
  const storage=require('../server/v5-storage');
  const previous=process.env.DATA_BACKEND;
  process.env.DATA_BACKEND='postgres';
  class Response extends EventEmitter{
    constructor(){super();this.statusCode=200;this.destroyed=false;}
    end(){this.ended=true;}
    removeHeader(){}
    setHeader(){}
    status(code){this.statusCode=code;return this;}
    json(body){this.body=body;this.end();}
  }
  const heldRes=new Response(),financeRes=new Response();
  t.after(async()=>{
    if(previous===undefined)delete process.env.DATA_BACKEND;else process.env.DATA_BACKEND=previous;
    try{heldRes.end();}catch{}
    try{financeRes.end();}catch{}
    await storage.close();
  });
  let heldStarted=false;
  const heldReq={method:'POST',path:'/jobs'};
  storage.middleware(heldReq,heldRes,()=>{heldStarted=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(heldStarted,true);
  assert.equal(heldReq.v5Detached,undefined);

  const uploadReq={method:'POST',path:'/upload'};
  let uploadStarted=false,exclusiveDone=false;
  storage.middleware(uploadReq,new Response(),()=>{
    uploadStarted=true;
    storage.exclusive(async()=>{exclusiveDone=true;return 'archived';}).catch(()=>{});
  });
  assert.equal(uploadStarted,true);
  assert.equal(uploadReq.v5Detached,true);
  assert.equal(exclusiveDone,false);

  const projectFileReq={method:'POST',path:'/projects/p1/files'};
  let projectFileStarted=false;
  storage.middleware(projectFileReq,new Response(),()=>{projectFileStarted=true;});
  assert.equal(projectFileStarted,true);
  assert.equal(projectFileReq.v5Detached,true);

  for(const method of ['GET','HEAD']){
    const req={method,path:'/uploads/photos/a.jpg'};
    let started=false;
    storage.middleware(req,new Response(),()=>{started=true;});
    assert.equal(started,true,method);
    assert.equal(req.v5Detached,undefined);
  }

  const financeReq={method:'POST',path:'/finance/invoices'};
  let financeStarted=false;
  storage.middleware(financeReq,financeRes,()=>{financeStarted=true;});
  assert.equal(financeStarted,false);
  assert.equal(financeReq.v5Detached,undefined);

  const stillDetached={method:'POST',path:'/finance/v5/plan'};
  let detachedStarted=false;
  storage.middleware(stillDetached,new Response(),()=>{detachedStarted=true;});
  assert.equal(detachedStarted,true);
  assert.equal(stillDetached.v5Detached,true);

  heldRes.end('ok');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(exclusiveDone,true);
  assert.equal(financeStarted,true);
  financeRes.end('ok');
  await new Promise(resolve=>setImmediate(resolve));
});

test('uploads produce server thumbs, discard forged thumbs, and finance downloads keep nosniff',async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-thumb-http-')),secret='synthetic-be-fix-1-secret-123456789',port=await freePort();
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({
    'owner@example.invalid':{name:'Owner',roles:['Owner']},
    'worker@example.invalid':{name:'Worker',roles:['zaposlen']}
  }));
  fs.writeFileSync(path.join(data,'projects.json'),JSON.stringify([{id:'p',name:'Hiša',locked:false,objects:[{id:'o',name:'Objekt'}],files:[{id:'kept',url:'/uploads/projects/p/old.png',filename:'old.png',thumb:STORED}]}]));
  fs.writeFileSync(path.join(data,'jobs.json'),JSON.stringify([{id:'job-keep',projectId:'p',email:'owner@example.invalid',employee:'Owner',activity:'Slikanje',hours:2,materials:[],photos:[{url:'/uploads/keep.jpg',name:'keep.jpg',mime:'image/jpeg',thumb:STORED}],ts:Date.parse('2026-11-01T12:00:00Z'),dateISO:'2026-11-01'}]));
  fs.mkdirSync(path.join(data,'uploads','finance-received'),{recursive:true});
  fs.writeFileSync(path.join(data,'uploads','finance-received','sheet.csv'),'FINANCE-CSV-MARKER\n');
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_DRIVE_ID:'',ONEDRIVE_REFRESH_TOKEN:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
  const owner=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const worker=jwt.sign({sub:'worker@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const base='http://127.0.0.1:'+port;
  async function send(urlPath,token,options={}){
    const headers={...options.headers};
    if(token)headers.Authorization='Bearer '+token;
    const res=await fetch(base+urlPath,{...options,headers});
    const text=await res.text();
    let body=text;try{body=JSON.parse(text);}catch{}
    return {status:res.status,body,headers:res.headers,text};
  }
  async function upload(urlPath,token,field,files){
    const form=new FormData();
    for(const file of files)form.append(field,new File([file.bytes],file.name,{type:file.type||'application/octet-stream'}));
    return send(urlPath,token,{method:'POST',body:form});
  }
  const anon=await upload('/upload',null,'photos',[{name:'wide.png',bytes:await raster(800,200,'png'),type:'image/png'}]);
  assert.equal(anon.status,401);
  assert.deepEqual(anon.body,{error:'AUTH_REQUIRED'});
  const anonFile=await send('/uploads/finance-received/sheet.csv');
  assert.equal(anonFile.status,401);
  assert.equal(anonFile.text.includes('FINANCE-CSV-MARKER'),false);

  const png=await raster(800,200,'png'),jpg=await raster(120,80,'jpg');
  const saved=await upload('/upload',owner,'photos',[
    {name:'wide.png',bytes:png,type:'image/png'},
    {name:'small.jpg',bytes:jpg,type:'image/jpeg'},
    {name:'note.pdf',bytes:Buffer.from('%PDF-1.4\n%%EOF\n'),type:'application/pdf'},
    {name:'phone.heic',bytes:heic(),type:'image/heic'},
    {name:'bad.jpg',bytes:Buffer.concat([Buffer.from([0xFF,0xD8,0xFF]),Buffer.from('corrupt')]),type:'image/jpeg'}
  ]);
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(saved.body.files.length,5);
  const wide=saved.body.files.find(file=>file.name==='wide.png');
  const small=saved.body.files.find(file=>file.name==='small.jpg');
  assert.equal(wide.url.startsWith('/uploads/'),true);
  assert.match(wide.thumb,thumbs.THUMB_NAME_RE);
  assert.match(small.thumb,thumbs.THUMB_NAME_RE);
  for(const name of ['note.pdf','phone.heic','bad.jpg']){
    const file=saved.body.files.find(item=>item.name===name);
    assert.equal(Object.hasOwn(file,'thumb'),false,name);
    assert.equal(file.url.startsWith('/uploads/'),true);
  }
  const wideMeta=await sharp(path.join(data,'uploads-thumbs',wide.thumb)).metadata();
  const smallMeta=await sharp(path.join(data,'uploads-thumbs',small.thumb)).metadata();
  assert.equal(wideMeta.format,'webp');assert.equal(wideMeta.width,400);assert.equal(wideMeta.height,100);
  assert.ok(smallMeta.width<=400&&smallMeta.height<=400);
  assert.equal(smallMeta.width,120);assert.equal(smallMeta.height,80);
  assert.equal(thumbs.resolveThumbPath(data,wide.thumb),path.join(data,'uploads-thumbs',wide.thumb));
  assert.equal(fs.existsSync(path.join(data,'uploads-thumbs',wide.thumb)),true);
  assert.equal(fs.existsSync(path.join(data,'uploads-thumbs',small.thumb)),true);
  assert.equal(walk(path.join(data,'uploads')).some(file=>file.endsWith('.webp')),false);
  assert.equal(fs.existsSync(path.join(data,'thumbs')),false);
  assert.equal(fs.existsSync(path.join(data,'uploads','thumbs')),false);

  const denied=await upload('/upload',owner,'photos',[{name:'page.html',bytes:Buffer.from('<html></html>'),type:'text/html'}]);
  assert.equal(denied.status,415);
  assert.deepEqual(denied.body,{error:'UPLOAD_TYPE_DENIED'});
  assert.deepEqual(fs.readdirSync(path.join(data,'uploads-thumbs')).sort(),[wide.thumb,small.thumb,'index.json'].sort());
  const uploadIndex=JSON.parse(fs.readFileSync(path.join(data,'uploads-thumbs','index.json'),'utf8'));
  assert.equal(uploadIndex[wide.url],wide.thumb);
  assert.equal(uploadIndex[small.url],small.thumb);
  assert.equal(Object.values(uploadIndex).includes(SPOOFED),false);
  assert.equal(thumbs.lookupUploadThumb(data,wide.url),wide.thumb);

  const fromUpload=await send('/jobs',owner,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'p',activity:'Nova fotografija',hours:1,dateISO:'2026-12-02',photos:[{url:wide.url,name:'wide.png',thumb:SPOOFED}]})});
  assert.equal(fromUpload.status,201,JSON.stringify(fromUpload.body));
  assert.equal(fromUpload.body.photos.length,1);
  assert.equal(fromUpload.body.photos[0].url,wide.url);
  assert.equal(fromUpload.body.photos[0].thumb,wide.thumb);
  assert.notEqual(fromUpload.body.photos[0].thumb,SPOOFED);
  const fromUploadDisk=JSON.parse(fs.readFileSync(path.join(data,'jobs.json'),'utf8')).find(job=>job.id===fromUpload.body.id);
  assert.equal(fromUploadDisk.photos[0].thumb,wide.thumb);
  assert.equal(fs.existsSync(path.join(data,'uploads-thumbs',SPOOFED)),false);

  const added=await send('/jobs/'+fromUpload.body.id,owner,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({activity:'Nova fotografija',hours:2,photos:[{url:wide.url,name:'wide.png',thumb:SPOOFED},{url:small.url,name:'small.jpg',thumb:SPOOFED}]})});
  assert.equal(added.status,200,JSON.stringify(added.body));
  assert.equal(added.body.photos[0].thumb,wide.thumb);
  assert.equal(added.body.photos[1].url,small.url);
  assert.equal(added.body.photos[1].thumb,small.thumb);
  assert.notEqual(added.body.photos[1].thumb,SPOOFED);
  const addedDisk=JSON.parse(fs.readFileSync(path.join(data,'jobs.json'),'utf8')).find(job=>job.id===fromUpload.body.id);
  assert.equal(addedDisk.photos[0].thumb,wide.thumb);
  assert.equal(addedDisk.photos[1].thumb,small.thumb);

  const projectFiles=await upload('/projects/p/files',owner,'file',[
    {name:'plan.png',bytes:png,type:'image/png'},
    {name:'spec.pdf',bytes:Buffer.from('%PDF-1.4\n%%EOF\n'),type:'application/pdf'}
  ]);
  assert.equal(projectFiles.status,201,JSON.stringify(projectFiles.body));
  const plan=projectFiles.body.find(file=>file.originalName==='plan.png');
  const spec=projectFiles.body.find(file=>file.originalName==='spec.pdf');
  assert.match(plan.thumb,thumbs.THUMB_NAME_RE);
  assert.equal(Object.hasOwn(spec,'thumb'),false);
  assert.equal(fs.existsSync(path.join(data,'uploads-thumbs',plan.thumb)),true);
  const planMeta=await sharp(path.join(data,'uploads-thumbs',plan.thumb)).metadata();
  assert.ok(planMeta.width<=400&&planMeta.height<=400);
  const patched=await send('/projects/p',owner,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Novo ime',files:[{url:'/uploads/projects/p/old.png',thumb:FORGED}]})});
  assert.equal(patched.status,200,JSON.stringify(patched.body));
  assert.equal(patched.body.name,'Novo ime');
  assert.equal(patched.body.files.find(file=>file.id==='kept').thumb,STORED);
  assert.equal(patched.body.files.find(file=>file.originalName==='plan.png').thumb,plan.thumb);

  const created=await send('/jobs',owner,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'p',activity:'Novo',hours:1,dateISO:'2026-11-02',thumb:FORGED,photos:[{url:'/uploads/fresh.jpg',name:'fresh.jpg',thumb:FORGED,nested:{thumb:FORGED}}]})});
  assert.equal(created.status,201,JSON.stringify(created.body));
  assert.equal(created.body.thumb,undefined);
  assert.equal(created.body.photos[0].thumb,undefined);
  assert.equal(created.body.photos[0].nested.thumb,undefined);
  assert.equal(created.body.photos[0].url,'/uploads/fresh.jpg');

  const hoursOnly=await send('/jobs/job-keep',owner,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({activity:'Slikanje',hours:3})});
  assert.equal(hoursOnly.status,200,JSON.stringify(hoursOnly.body));
  assert.equal(hoursOnly.body.photos[0].thumb,STORED);
  const edited=await send('/jobs/job-keep',owner,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({activity:'Slikanje',hours:4,photos:[{url:'/uploads/keep.jpg',name:'keep.jpg',thumb:FORGED,nested:{thumb:FORGED}},{url:'/uploads/extra.jpg',name:'extra.jpg',thumb:FORGED}]})});
  assert.equal(edited.status,200,JSON.stringify(edited.body));
  assert.equal(edited.body.hours,4);
  assert.equal(edited.body.photos[0].thumb,STORED);
  assert.equal(edited.body.photos[0].nested.thumb,undefined);
  assert.equal(edited.body.photos[1].thumb,undefined);
  const disk=JSON.parse(fs.readFileSync(path.join(data,'jobs.json'),'utf8')).find(job=>job.id==='job-keep');
  assert.equal(disk.photos[0].thumb,STORED);
  assert.equal(disk.photos[1].thumb,undefined);

  const csv=await send('/uploads/finance-received/sheet.csv',owner);
  assert.equal(csv.status,200,csv.text.slice(0,180));
  assert.equal(csv.headers.get('content-disposition'),'attachment');
  assert.equal(csv.headers.get('x-content-type-options'),'nosniff');
  assert.equal(csv.text,'FINANCE-CSV-MARKER\n');
  const blocked=await send('/uploads/finance-received/sheet.csv',worker);
  assert.equal(blocked.status,403);
  assert.equal(blocked.text.includes('FINANCE-CSV-MARKER'),false);
});
