const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),crypto=require('crypto'),vm=require('vm'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const repo=path.resolve(__dirname,'..');
const FINANCE='FINANCE-SECRET-MARKER';
const FINANCE_ENC='FINANCE-ENCODED-SECRET-MARKER';
const INCOMING='INCOMING-SECRET-MARKER';
const GENERATED='GENERATED-SECRET-MARKER';
const NESTED_INCOMING='NESTED-INCOMING-SECRET-MARKER';
const NESTED_GENERATED='NESTED-GENERATED-SECRET-MARKER';
const NESTED_FINANCE='NESTED-FINANCE-SECRET-MARKER';
const ESCAPE='ESCAPE-SECRET-MARKER';
const SVG='SVG-SECRET-MARKER';
const OTHER='OTHER-PROJECT-SECRET-MARKER';
const THUMB_OK='THUMB-OK-MARKER';
const THUMB_B='THUMB-B-MARKER';
const THUMB_EVIL='EVIL-THUMB-MARKER';
const THUMB_ESCAPE='THUMB-ESCAPE-MARKER';
const THUMB_ID='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp';
const THUMB_B_ID='cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp';
const THUMB_MISSING_ID='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp';
const IMAGE_URL='/uploads/site-photo.jpg';
const IMAGE_ID=crypto.createHash('sha256').update(IMAGE_URL).digest('hex').slice(0,32);
const VIDEO_URL='/uploads/clip.mp4';
const VIDEO_ID=crypto.createHash('sha256').update(VIDEO_URL).digest('hex').slice(0,32);

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function pdf(marker){return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Marker ('+marker+') >>\nendobj\n%%EOF\n');}
function jpeg(){return Buffer.from([0xFF,0xD8,0xFF,0xE0,0x00,0x10,0x4A,0x46,0x49,0x46,0x00,0x01]);}
function heic(){const buf=Buffer.alloc(12);buf.writeUInt32BE(12,0);buf.write('ftyp',4);buf.write('heic',8);return buf;}
function dxf(){return Buffer.from('0\nSECTION\n2\nHEADER\n');}
function dwg(marker=''){return Buffer.concat([Buffer.from('AC1027\n'),Buffer.from(String(marker))]);}
function xls(){return Buffer.from([0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1]);}

let data,port,child,owner,lead,filesSnapshot;
function tokenFor(email){return jwt.sign({sub:email,scope:'access',ver:0},'synthetic-project-media-secret-123456789',{expiresIn:'5m',algorithm:'HS256'});}
async function get(urlPath,email='owner@example.invalid'){
  const res=await fetch('http://127.0.0.1:'+port+urlPath,{headers:{Authorization:'Bearer '+tokenFor(email)}});
  const body=Buffer.from(await res.arrayBuffer());
  return {status:res.status,headers:res.headers,body,text:body.toString('utf8')};
}
function blocked(result,...secrets){
  assert.ok(result.status===403||result.status===404,result.status+' '+result.text.slice(0,180));
  for(const secret of secrets)assert.equal(result.text.includes(secret),false,secret);
}
function byId(list){return Object.fromEntries(list.map(item=>[item.id,item]));}

before(async()=>{
  data=fs.mkdtempSync(path.join(os.tmpdir(),'ht-project-media-'));
  port=await freePort();
  const uploads=path.join(data,'uploads');
  const image=jpeg();
  const other=Buffer.concat([image,Buffer.from(OTHER)]);
  fs.mkdirSync(path.join(uploads,'finance-received'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'incoming'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'generated'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'projects','incoming'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'projects','generated'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'team','finance-received'),{recursive:true});
  fs.mkdirSync(path.join(uploads,'Finance-Received'),{recursive:true});
  fs.mkdirSync(path.join(data,'uploads-thumbs'),{recursive:true});
  fs.writeFileSync(path.join(uploads,'site-photo.jpg'),image);
  fs.writeFileSync(path.join(uploads,'keep.jpg'),image);
  fs.writeFileSync(path.join(uploads,'other-project.jpg'),other);
  fs.writeFileSync(path.join(uploads,'photo.heic'),heic());
  fs.writeFileSync(path.join(uploads,'nacrt.dxf'),dxf());
  fs.writeFileSync(path.join(uploads,'doc.pdf'),pdf('INLINE-PDF'));
  fs.writeFileSync(path.join(uploads,'evil.svg'),Buffer.from('<svg>'+SVG+'</svg>'));
  fs.writeFileSync(path.join(uploads,'finance-received','secret.pdf'),pdf(FINANCE));
  fs.writeFileSync(path.join(uploads,'Finance-Received','secret.pdf'),pdf(FINANCE_ENC));
  fs.writeFileSync(path.join(uploads,'incoming','a.pdf'),pdf(INCOMING));
  fs.writeFileSync(path.join(uploads,'generated','a.pdf'),pdf(GENERATED));
  fs.writeFileSync(path.join(uploads,'projects','incoming','a.pdf'),pdf(NESTED_INCOMING));
  fs.writeFileSync(path.join(uploads,'projects','generated','a.pdf'),pdf(NESTED_GENERATED));
  fs.writeFileSync(path.join(uploads,'team','finance-received','secret.pdf'),pdf(NESTED_FINANCE));
  fs.writeFileSync(path.join(data,'escape.pdf'),pdf(ESCAPE));
  fs.writeFileSync(path.join(data,'uploads-thumbs',THUMB_ID),Buffer.from(THUMB_OK));
  fs.writeFileSync(path.join(data,'uploads-thumbs',THUMB_B_ID),Buffer.from(THUMB_B));
  fs.writeFileSync(path.join(data,'uploads-thumbs','evil.webp'),Buffer.from(THUMB_EVIL));
  fs.writeFileSync(path.join(data,'secret.webp'),Buffer.from(THUMB_ESCAPE));
  const projectFiles=[
    {id:'f-jpg',filename:'a.jpg',originalName:'foto.jpg',type:'image/jpeg',url:'/uploads/projects/proj-a/a.jpg'},
    {id:'f-gif',filename:'a.gif',originalName:'anim.gif',type:'application/octet-stream',url:'/uploads/projects/proj-a/a.gif'},
    {id:'f-mp4',filename:'a.mp4',originalName:'video.mp4',type:'video/mp4',url:'/uploads/projects/proj-a/a.mp4'},
    {id:'f-heic',filename:'a.heic',originalName:'img.HEIC',type:'',url:'/uploads/projects/proj-a/a.heic'},
    {id:'f-mov',filename:'a.mov',originalName:'film.mov',type:'application/octet-stream',url:'/uploads/projects/proj-a/a.mov'},
    {id:'f-dwg',filename:'n.dwg',originalName:'nacrt.dwg',type:'application/acad',url:'/uploads/projects/proj-a/n.dwg'},
    {id:'f-dxf',filename:'n.dxf',originalName:'nacrt.DXF',type:'application/dxf',url:'/uploads/projects/proj-a/n.dxf'},
    {id:'f-pdf',filename:'d.pdf',originalName:'doc.pdf',type:'application/pdf',url:'/uploads/projects/proj-a/d.pdf'},
    {id:'f-xlsx',filename:'t.xlsx',originalName:'tabela.xlsx',type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',url:'/uploads/projects/proj-a/t.xlsx'},
    {id:'f-xls',filename:'t.xls',originalName:'tabela.xls',type:'application/vnd.ms-excel',url:'/uploads/projects/proj-a/t.xls'},
    {id:'f-csv',filename:'t.csv',originalName:'tabela.csv',type:'text/csv',url:'/uploads/projects/proj-a/t.csv'}
  ];
  filesSnapshot=JSON.parse(JSON.stringify(projectFiles));
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({
    'owner@example.invalid':{name:'Owner',roles:['Owner']},
    'lead@example.invalid':{name:'Lead',roles:['vodja']}
  }));
  fs.writeFileSync(path.join(data,'teams.json'),JSON.stringify([{id:'team-a',name:'A',leaderEmail:'lead@example.invalid',members:['lead@example.invalid'],projectIds:['proj-a']}]));
  fs.writeFileSync(path.join(data,'projects.json'),JSON.stringify([
    {id:'proj-a',name:'A',locked:false,files:projectFiles},
    {id:'proj-b',name:'B',locked:false,files:[]}
  ]));
  fs.writeFileSync(path.join(data,'jobs.json'),JSON.stringify([
    {id:'job-a',projectId:'proj-a',email:'owner@example.invalid',hours:1,ts:1700000000000,photos:[
      {url:IMAGE_URL,type:'image/jpeg',ts:5000,by:'owner@example.invalid'},
      {id:'keep-id',url:'/uploads/keep.jpg',type:'image/jpeg',ts:4000,by:'owner@example.invalid',thumb:THUMB_ID},
      {url:VIDEO_URL,type:'video/mp4',ts:3000,by:'owner@example.invalid'},
      {id:'photo-heic',url:'/uploads/photo.heic',type:'image/heic',ts:2000,by:'owner@example.invalid'},
      {id:'photo-dxf',url:'/uploads/nacrt.dxf',type:'application/dxf',ts:1500,by:'owner@example.invalid'},
      {id:'photo-pdf',url:'/uploads/doc.pdf',type:'application/pdf',ts:1400,by:'owner@example.invalid'},
      {id:'bad-finance',url:'/uploads/finance-received/secret.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-finance-enc',url:'/uploads/%66inance-received/secret.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-finance-case',url:'/uploads/Finance-Received/secret.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-finance-null',url:'/uploads/%00finance-received/secret.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-incoming',url:'/uploads/incoming/a.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-generated',url:'/uploads/generated/a.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-nested-incoming',url:'/uploads/projects/%69ncoming/a.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-nested-generated',url:'/uploads/projects/generated/a.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-nested-finance',url:'/uploads/team/finance-received/secret.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-dot',url:'/uploads/../escape.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-dot-enc',url:'/uploads/%2e%2e/escape.pdf',type:'application/pdf',ts:1,by:'owner@example.invalid'},
      {id:'bad-svg',url:'/uploads/evil.svg',type:'image/svg+xml',ts:1,by:'owner@example.invalid'},
      {id:'thumb-missing',url:'/uploads/keep.jpg',type:'image/jpeg',ts:1,by:'owner@example.invalid'},
      {id:'thumb-travel',url:'/uploads/keep.jpg',type:'image/jpeg',ts:1,by:'owner@example.invalid',thumb:'../'+THUMB_ID},
      {id:'thumb-slash',url:'/uploads/keep.jpg',type:'image/jpeg',ts:1,by:'owner@example.invalid',thumb:'subdir/'+THUMB_ID},
      {id:'thumb-badname',url:'/uploads/keep.jpg',type:'image/jpeg',ts:1,by:'owner@example.invalid',thumb:'evil.webp'},
      {id:'thumb-absent-file',url:'/uploads/keep.jpg',type:'image/jpeg',ts:1,by:'owner@example.invalid',thumb:THUMB_MISSING_ID}
    ]},
    {id:'job-b',projectId:'proj-b',email:'owner@example.invalid',hours:1,ts:1700000001000,photos:[
      {id:'photo-b',url:'/uploads/other-project.jpg',type:'image/jpeg',ts:9000,by:'owner@example.invalid',thumb:THUMB_B_ID}
    ]}
  ]));
  const secret='synthetic-project-media-secret-123456789';
  child=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_DRIVE_ID:'',ONEDRIVE_REFRESH_TOKEN:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  let output='';
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);
    child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('Server running')){clearTimeout(timer);resolve();}});
    child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});
  });
  owner=tokenFor('owner@example.invalid');
  lead=tokenFor('lead@example.invalid');
  assert.ok(owner&&lead);
});

after(async()=>{
  if(child){child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));}
  if(data)fs.rmSync(data,{recursive:true,force:true});
});

test('media and project files expose a stable id and a derived folder',async()=>{
  const first=await get('/projects/proj-a/media');
  const second=await get('/projects/proj-a/media');
  assert.equal(first.status,200);
  assert.equal(first.text,second.text);
  const media=JSON.parse(first.text);
  assert.ok(Array.isArray(media));
  const items=byId(media);
  assert.deepEqual(items[IMAGE_ID],{
    id:IMAGE_ID,url:IMAGE_URL,type:'image/jpeg',ts:5000,by:'owner@example.invalid',
    thumbUrl:'/projects/proj-a/media/'+IMAGE_ID+'/thumb',
    fullUrl:'/projects/proj-a/media/'+IMAGE_ID,
    folder:'Fotografije'
  });
  assert.equal(items['keep-id'].id,'keep-id');
  assert.equal(items['keep-id'].folder,'Fotografije');
  assert.equal(items['keep-id'].thumbUrl,'/projects/proj-a/media/keep-id/thumb');
  assert.equal(items['keep-id'].fullUrl,'/projects/proj-a/media/keep-id');
  assert.equal(items[VIDEO_ID].folder,'Fotografije');
  assert.equal(items[VIDEO_ID].url,VIDEO_URL);
  assert.equal(items['photo-heic'].folder,'Fotografije');
  assert.equal(items['photo-dxf'],undefined);
  assert.equal(items['photo-pdf'],undefined);
  assert.equal(JSON.stringify(media).includes('__jts'),false);
  const filesRes=await get('/projects/proj-a/files');
  assert.equal(filesRes.status,200);
  const folders=Object.fromEntries(JSON.parse(filesRes.text).map(file=>[file.id,file.folder]));
  assert.deepEqual(folders,{
    'f-jpg':'Fotografije','f-gif':'Fotografije','f-mp4':'Fotografije','f-heic':'Fotografije','f-mov':'Fotografije',
    'f-dwg':'Načrti','f-dxf':'Načrti',
    'f-pdf':'Dokumenti','f-xlsx':'Dokumenti','f-xls':'Dokumenti','f-csv':'Dokumenti'
  });
  const stored=JSON.parse(fs.readFileSync(path.join(data,'projects.json'),'utf8')).find(project=>project.id==='proj-a').files;
  assert.deepEqual(stored,filesSnapshot);
  assert.equal(stored.some(file=>Object.prototype.hasOwnProperty.call(file,'folder')),false);
});

test('a media id from another project is not found',async()=>{
  for(const urlPath of ['/projects/proj-a/media/photo-b','/projects/proj-a/media/photo-b/thumb']){
    const denied=await get(urlPath);
    assert.equal(denied.status,404,urlPath+' '+denied.text.slice(0,180));
    assert.equal(denied.text.includes(OTHER),false);
    assert.equal(denied.text.includes(THUMB_B),false);
  }
  const original=await get('/projects/proj-b/media/photo-b');
  assert.equal(original.status,200,original.text.slice(0,180));
  assert.equal(original.body.includes(OTHER),true);
  const thumb=await get('/projects/proj-b/media/photo-b/thumb');
  assert.equal(thumb.status,200);
  assert.equal(thumb.text,THUMB_B);
});

test('crafted journal photo urls cannot read finance, incoming, generated, or escaped files',async()=>{
  const cases=[
    ['bad-finance',FINANCE],
    ['bad-finance-enc',FINANCE],
    ['bad-finance-case',FINANCE_ENC],
    ['bad-finance-null',FINANCE],
    ['bad-incoming',INCOMING],
    ['bad-generated',GENERATED],
    ['bad-nested-incoming',NESTED_INCOMING],
    ['bad-nested-generated',NESTED_GENERATED],
    ['bad-nested-finance',NESTED_FINANCE],
    ['bad-dot',ESCAPE],
    ['bad-dot-enc',ESCAPE],
    ['bad-svg',SVG]
  ];
  for(const [id,secret] of cases){
    const result=await get('/projects/proj-a/media/'+id);
    blocked(result,secret,FINANCE,INCOMING,GENERATED,ESCAPE,SVG);
  }
});

test('allowed journal images and pdfs are served inline and other allowed types as attachments',async()=>{
  const image=await get('/projects/proj-a/media/'+IMAGE_ID);
  assert.equal(image.status,200,image.text.slice(0,180));
  assert.equal(image.headers.get('x-content-type-options'),'nosniff');
  assert.equal(image.headers.get('content-disposition'),null);
  assert.deepEqual(image.body,jpeg());
  const pdfRes=await get('/projects/proj-a/media/photo-pdf');
  assert.equal(pdfRes.status,200,pdfRes.text.slice(0,180));
  assert.equal(pdfRes.headers.get('x-content-type-options'),'nosniff');
  assert.equal(pdfRes.headers.get('content-disposition'),null);
  assert.equal(pdfRes.body.subarray(0,5).toString(),'%PDF-');
  for(const id of ['photo-dxf','photo-heic']){
    const result=await get('/projects/proj-a/media/'+id);
    assert.equal(result.status,200,id+' '+result.text.slice(0,180));
    assert.equal(result.headers.get('x-content-type-options'),'nosniff',id);
    assert.equal(result.headers.get('content-disposition'),'attachment',id);
  }
  assert.equal((await get('/projects/proj-a/media/photo-dxf')).body.equals(dxf()),true);
  assert.equal((await get('/projects/proj-a/media/photo-heic')).body.equals(heic()),true);
});

test('thumbs are served only for a uuid webp basename inside uploads-thumbs',async()=>{
  for(const id of ['thumb-missing','thumb-travel','thumb-slash','thumb-badname','thumb-absent-file']){
    const denied=await get('/projects/proj-a/media/'+id+'/thumb');
    assert.equal(denied.status,404,id+' '+denied.text.slice(0,180));
    blocked(denied,THUMB_OK,THUMB_EVIL,THUMB_ESCAPE);
  }
  const ok=await get('/projects/proj-a/media/keep-id/thumb');
  assert.equal(ok.status,200,ok.text.slice(0,180));
  assert.equal(ok.headers.get('x-content-type-options'),'nosniff');
  assert.equal(ok.headers.get('content-type'),'image/webp');
  assert.equal(ok.text,THUMB_OK);
});

test('journal access is required for the original and the thumb',async()=>{
  const file=await get('/projects/proj-a/media/keep-id','lead@example.invalid');
  const thumb=await get('/projects/proj-a/media/keep-id/thumb','lead@example.invalid');
  assert.equal(file.status,403,file.text.slice(0,180));
  assert.equal(thumb.status,403,thumb.text.slice(0,180));
  assert.equal(file.text.includes('THUMB-OK-MARKER'),false);
  assert.deepEqual(JSON.parse(file.text),{error:'Ni dovoljenja.'});
  assert.deepEqual(JSON.parse(thumb.text),{error:'Ni dovoljenja.'});
  const ownerFile=await get('/projects/proj-a/media/keep-id');
  assert.equal(ownerFile.status,200,ownerFile.text.slice(0,180));
});

test('EVI-E1b folder tabs and gallery urls stay on uploads or strict project media routes',()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  for(const label of ['Fotografije','Načrti','Dokumenti']){
    assert.match(html,new RegExp('data-folder="'+label+'"'));
    assert.match(html,new RegExp('>'+label+' <span data-count>'));
  }
  assert.match(html,/data-folder="Vse"/);
  assert.match(html,/id="projPreview"/);
  assert.match(html,/>Zapri</);
  assert.match(html,/>Prenesi</);
  const galleryStart=html.indexOf('async function refreshProjectMediaAndFiles(){');
  const galleryEnd=html.indexOf("document.getElementById('projUploadBtn')",galleryStart);
  assert.ok(galleryStart>=0&&galleryEnd>galleryStart);
  const gallery=html.slice(galleryStart,galleryEnd);
  assert.match(gallery,/safeRelativeMediaUrl\(m\.thumbUrl\)/);
  assert.match(gallery,/openProjectPreview\(m\)/);
  assert.match(html,/function projectPreviewUrl\(item\)\{\s*return safeRelativeMediaUrl\(item\?\.fullUrl\)/);
  assert.match(html,/fetchBlob\(source,/);
  assert.match(gallery,/fetchBlob\(/);
  assert.match(gallery,/URL\.createObjectURL/);
  assert.match(gallery,/URL\.revokeObjectURL/);
  assert.match(gallery,/projectItemFolder/);
  assert.doesNotMatch(gallery,/\$\{(?:m|f|p)\.(?:url|thumbUrl|fullUrl|name|originalName|filename)\}/);
  const journalsStart=html.indexOf('async function renderJournals(){');
  const journalsEnd=html.indexOf('function openMaterialFromAlert',journalsStart);
  const journals=html.slice(journalsStart,journalsEnd);
  assert.match(journals,/safeRelativeMediaUrl\(p\.url\)/);
  assert.doesNotMatch(journals,/parsed\.protocol/);
  const start=html.indexOf('function isStrictProjectMediaRoute');
  const end=html.indexOf('function renderTodayMaterialList',start);
  assert.ok(start>=0&&end>start);
  const sandbox={URL,location:{origin:'https://ops.example',href:'https://ops.example/index.html'}};
  vm.createContext(sandbox);
  vm.runInContext(html.slice(start,end),sandbox);
  const id='0123456789abcdef0123456789abcdef';
  const pid='550e8400-e29b-41d4-a716-446655440000';
  assert.equal(sandbox.safeRelativeMediaUrl('/uploads/ok.jpg'),'/uploads/ok.jpg');
  assert.equal(sandbox.safeRelativeMediaUrl('/uploads/projects/p1/file.pdf'),'/uploads/projects/p1/file.pdf');
  assert.equal(sandbox.safeRelativeMediaUrl('/projects/'+pid+'/media/'+id),'/projects/'+pid+'/media/'+id);
  assert.equal(sandbox.safeRelativeMediaUrl('/projects/proj-a/media/'+id+'/thumb'),'/projects/proj-a/media/'+id+'/thumb');
  const bad=[
    'javascript:alert(1)',
    '//evil.example/a.jpg',
    '//evil',
    '/finance/secret.pdf',
    '/finance/',
    '/uploads/../secret.jpg',
    '/uploads/%2e%2e/secret.jpg',
    '..',
    '/projects/../media/'+id,
    '/projects/proj-a/../media/'+id,
    '/projects/proj-a/media/../'+id,
    '/projects/proj-a/media/'+id+'/../../etc/passwd',
    '/projects/proj-a/media/'+id+'?x=1',
    '/projects/proj-a/media/'+id+'/thumb?download=1',
    '/projects/proj-a/media/'+id+'#x',
    'https://evil.example/uploads/a.jpg',
    'https://evil.example/projects/proj-a/media/'+id,
    '/projects/proj-a/media/'+id+'/thumb/extra',
    '/projects/proj-a/media/not-a-hex-id',
    '/projects/proj-a/media/'+id.toUpperCase(),
    '/projects//media/'+id,
    '/projects/proj-a/media/'+id.slice(0,31),
    '/uploads/a.jpg?onerror=1',
    '/\\evil.example/a.jpg',
    'uploads/ok.jpg'
  ];
  for(const url of bad) assert.equal(sandbox.safeRelativeMediaUrl(url),'',url);
});

test('EVI-E2 project modal accepts DWG and DXF and keeps PDF preview from embedding other types',()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  const uploadStart=html.indexOf('id="projUploadWrap"');
  const uploadEnd=html.indexOf('id="projFolderTabs"',uploadStart);
  assert.ok(uploadStart>=0&&uploadEnd>uploadStart);
  const upload=html.slice(uploadStart,uploadEnd);
  assert.match(upload,/accept="[^"]*\.dwg/);
  assert.match(upload,/accept="[^"]*\.dxf/);
  assert.match(upload,/Fotografije/);
  assert.match(upload,/načrti DWG\/DXF/);
  assert.match(upload,/dokumenti/i);
  assert.match(html,/ext === 'dwg' \|\| ext === 'dxf'/);
  assert.match(html,/function downloadProjectFile\(item\)/);
  assert.match(html,/fetchBlob\('\/projects\/' \+ encodeURIComponent\(prOpenId\) \+ '\/files\/' \+ encodeURIComponent\(item\.id\)/);
  assert.match(html,/link\.download = projectDownloadName\(item\)/);
  assert.match(html,/\/projects\/\$\{encodeURIComponent\(prOpenId\)\}\/files/);
  assert.match(html,/toast\(projectFileErrorMessage\(err\), true\)/);
  assert.match(html,/Ta vrsta datoteke ni dovoljena\. Dovoljene so fotografije, načrti DWG\/DXF/);
  assert.match(html,/Datoteka je prevelika/);
  assert.match(html,/Projekt je zaklenjen\./);
  assert.match(html,/refreshProjectMediaAndFiles\(\)/);
  assert.match(html,/blob\.type === 'application\/pdf'/);
  assert.match(html,/window\.open\(objectUrl, '_blank', 'noopener,noreferrer'\)/);
  assert.match(html,/Predogled v brskalniku ni na voljo\. Datoteko lahko prenesete\./);
});

test('EVI-E2 stores DWG and DXF on the owning project and rejects locked or disallowed uploads',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ht-evi-e2-'));
  const e2port=await freePort();
  const secretMarker='PROJECT-A-DWG-MARKER';
  const otherMarker='PROJECT-B-DWG-MARKER';
  const lockedMarker='LOCKED-DWG-MARKER';
  const crossSecret='CROSS-PROJECT-SECRET-MARKER';
  const dwgBytes=dwg(secretMarker);
  const otherBytes=dwg(otherMarker);
  const uploads=path.join(root,'uploads');
  fs.mkdirSync(path.join(uploads,'projects','proj-b'),{recursive:true});
  fs.writeFileSync(path.join(uploads,'projects','proj-b','secret.dwg'),Buffer.from(crossSecret));
  fs.writeFileSync(path.join(root,'escape.dwg'),Buffer.from('ESCAPE-DWG-MARKER'));
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify({
    'owner@example.invalid':{name:'Owner',roles:['Owner']},
    'manager@example.invalid':{name:'Manager',roles:['vodja']},
    'accountant@example.invalid':{name:'Accountant',roles:['racunovodja']},
    'fitter@example.invalid':{name:'Fitter',roles:['zaposlen']}
  }));
  fs.writeFileSync(path.join(root,'teams.json'),JSON.stringify([{id:'team-a',name:'A',leaderEmail:'manager@example.invalid',members:['manager@example.invalid','fitter@example.invalid'],projectIds:['proj-a','proj-b','proj-locked']}]));
  fs.writeFileSync(path.join(root,'projects.json'),JSON.stringify([
    {id:'proj-a',name:'A',locked:false,files:[{id:'traveler',filename:'../proj-b/secret.dwg',originalName:'secret.dwg',type:'application/acad',url:'/uploads/projects/proj-a/../proj-b/secret.dwg'}]},
    {id:'proj-b',name:'B',locked:false,files:[]},
    {id:'proj-locked',name:'Zaklenjen',locked:true,files:[]}
  ]));
  fs.writeFileSync(path.join(root,'jobs.json'),'[]');
  const childE2=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env:{...process.env,PORT:String(e2port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:'synthetic-project-media-secret-123456789',FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_DRIVE_ID:'',ONEDRIVE_REFRESH_TOKEN:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';
  childE2.stderr.on('data',chunk=>{errors+=chunk;});
  t.after(async()=>{
    childE2.kill();
    await new Promise(resolve=>childE2.exitCode!==null?resolve():childE2.once('exit',resolve));
    fs.rmSync(root,{recursive:true,force:true});
  });
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);
    childE2.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});
    childE2.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});
  });
  async function request(email,urlPath,options={}){
    const res=await fetch('http://127.0.0.1:'+e2port+urlPath,{...options,headers:{Authorization:'Bearer '+tokenFor(email),...(options.headers||{})}});
    const body=Buffer.from(await res.arrayBuffer());
    let json=null;
    if(body.length){try{json=JSON.parse(body.toString('utf8'));}catch{json=null;}}
    return {status:res.status,headers:res.headers,body,text:body.toString('utf8'),json};
  }
  function upload(email,projectId,files){
    const form=new FormData();
    for(const file of files)form.append('file',new File([file.bytes],file.name,{type:file.type||'application/octet-stream'}));
    return request(email,'/projects/'+encodeURIComponent(projectId)+'/files',{method:'POST',body:form});
  }
  const saved=await upload('owner@example.invalid','proj-a',[
    {name:'../../Tajni načrt.dwg',bytes:dwgBytes},
    {name:'nacrt.dxf',bytes:dxf()},
    {name:'foto.jpg',bytes:jpeg()},
    {name:'doc.pdf',bytes:pdf('INLINE-PROJECT-PDF')},
    {name:'tabela.xls',bytes:xls()}
  ]);
  assert.equal(saved.status,201,saved.text.slice(0,300));
  assert.equal(Array.isArray(saved.json),true);
  const posted=Object.fromEntries(saved.json.map(file=>[file.originalName,file]));
  assert.equal(posted['Tajni načrt.dwg'].folder,'Načrti');
  assert.equal(posted['nacrt.dxf'].folder,'Načrti');
  assert.equal(posted['foto.jpg'].folder,'Fotografije');
  assert.equal(posted['doc.pdf'].folder,'Dokumenti');
  assert.equal(posted['tabela.xls'].folder,'Dokumenti');
  const storedName=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(dwg|dxf|jpg|pdf|xls)$/i;
  for(const file of saved.json){
    assert.match(file.filename,storedName,file.originalName);
    assert.equal(file.url,'/uploads/projects/proj-a/'+file.filename);
    assert.equal(file.filename.includes('..'),false);
    const full=path.join(root,'uploads','projects','proj-a',file.filename);
    assert.equal(path.resolve(full).startsWith(path.resolve(root,'uploads','projects','proj-a')+path.sep),true);
    assert.equal(fs.existsSync(full),true,file.originalName);
    assert.equal(fs.existsSync(path.join(root,'uploads','projects','proj-b',file.filename)),false);
  }
  assert.equal(fs.readFileSync(path.join(root,'uploads','projects','proj-a',posted['Tajni načrt.dwg'].filename)).equals(dwgBytes),true);
  assert.equal(fs.existsSync(path.join(root,'uploads','projects','proj-b','Tajni načrt.dwg')),false);
  const listed=await request('owner@example.invalid','/projects/proj-a/files');
  assert.equal(listed.status,200);
  for(const file of saved.json){
    const row=listed.json.find(item=>item.id===file.id);
    assert.equal(row.folder,file.folder,file.originalName);
    assert.equal(row.originalName,file.originalName);
  }
  const diskFiles=JSON.parse(fs.readFileSync(path.join(root,'projects.json'),'utf8')).find(project=>project.id==='proj-a').files;
  assert.equal(diskFiles.some(file=>Object.prototype.hasOwnProperty.call(file,'folder')),false);
  assert.equal(diskFiles.some(file=>file.id===posted['Tajni načrt.dwg'].id),true);

  async function expectDownload(id,bytes,{attachment}){
    const result=await request('owner@example.invalid','/projects/proj-a/files/'+encodeURIComponent(id));
    assert.equal(result.status,200,result.text.slice(0,180));
    assert.equal(result.headers.get('x-content-type-options'),'nosniff');
    assert.equal(result.headers.get('content-disposition'),attachment?'attachment':null);
    if(bytes)assert.equal(result.body.equals(bytes),true);
    return result;
  }
  await expectDownload(posted['Tajni načrt.dwg'].id,dwgBytes,{attachment:true});
  await expectDownload(posted['nacrt.dxf'].id,dxf(),{attachment:true});
  await expectDownload(posted['tabela.xls'].id,xls(),{attachment:true});
  const pdfDown=await expectDownload(posted['doc.pdf'].id,null,{attachment:false});
  assert.equal(pdfDown.body.subarray(0,5).toString(),'%PDF-');
  const jpgDown=await expectDownload(posted['foto.jpg'].id,jpeg(),{attachment:false});
  assert.equal(jpgDown.headers.get('content-disposition'),null);

  const crossGet=await request('owner@example.invalid','/projects/proj-b/files/'+encodeURIComponent(posted['Tajni načrt.dwg'].id));
  assert.equal(crossGet.status,404,crossGet.text.slice(0,180));
  assert.equal(crossGet.text.includes(secretMarker),false);
  assert.equal(crossGet.text.includes(crossSecret),false);
  const crossDel=await request('owner@example.invalid','/projects/proj-b/files/'+encodeURIComponent(posted['nacrt.dxf'].id),{method:'DELETE'});
  assert.equal(crossDel.status,404,crossDel.text.slice(0,180));
  assert.equal(fs.existsSync(path.join(root,'uploads','projects','proj-a',posted['nacrt.dxf'].filename)),true);
  const traveled=await request('owner@example.invalid','/projects/proj-a/files/traveler');
  assert.equal(traveled.status,404,traveled.text.slice(0,180));
  assert.equal(traveled.text.includes(crossSecret),false);
  assert.equal(fs.readFileSync(path.join(uploads,'projects','proj-b','secret.dwg')).toString(),crossSecret);

  const other=await upload('owner@example.invalid','proj-b',[{name:'Tajni načrt.dwg',bytes:otherBytes}]);
  assert.equal(other.status,201,other.text.slice(0,300));
  assert.equal(other.json[0].folder,'Načrti');
  assert.notEqual(other.json[0].filename,posted['Tajni načrt.dwg'].filename);
  const otherDown=await request('owner@example.invalid','/projects/proj-b/files/'+encodeURIComponent(other.json[0].id));
  assert.equal(otherDown.status,200,otherDown.text.slice(0,180));
  assert.equal(otherDown.headers.get('content-disposition'),'attachment');
  assert.equal(otherDown.headers.get('x-content-type-options'),'nosniff');
  assert.equal(otherDown.body.equals(otherBytes),true);
  assert.equal(otherDown.text.includes(secretMarker),false);
  const stillA=await request('owner@example.invalid','/projects/proj-a/files/'+encodeURIComponent(posted['Tajni načrt.dwg'].id));
  assert.equal(stillA.body.equals(dwgBytes),true);

  const fitterUpload=await upload('fitter@example.invalid','proj-locked',[{name:'zaklep.dwg',bytes:dwg(lockedMarker)}]);
  assert.equal(fitterUpload.status,403,fitterUpload.text.slice(0,180));
  assert.deepEqual(fitterUpload.json,{error:'PROJECT_LOCKED'});
  assert.equal(fitterUpload.text.includes(lockedMarker),false);
  const managerUpload=await upload('manager@example.invalid','proj-locked',[{name:'zaklep.dwg',bytes:dwg(lockedMarker)}]);
  assert.equal(managerUpload.status,201,managerUpload.text.slice(0,300));
  assert.equal(managerUpload.json[0].folder,'Načrti');
  assert.equal(managerUpload.json[0].originalName,'zaklep.dwg');
  const fitterDownload=await request('fitter@example.invalid','/projects/proj-locked/files/'+encodeURIComponent(managerUpload.json[0].id));
  assert.equal(fitterDownload.status,403,fitterDownload.text.slice(0,180));
  assert.deepEqual(fitterDownload.json,{error:'PROJECT_LOCKED'});
  assert.equal(fitterDownload.text.includes(lockedMarker),false);
  const accountantDownload=await request('accountant@example.invalid','/projects/proj-locked/files/'+encodeURIComponent(managerUpload.json[0].id));
  assert.equal(accountantDownload.status,200,accountantDownload.text.slice(0,180));
  assert.equal(accountantDownload.headers.get('content-disposition'),'attachment');
  assert.equal(accountantDownload.headers.get('x-content-type-options'),'nosniff');
  assert.equal(accountantDownload.body.equals(dwg(lockedMarker)),true);
  const accountantUpload=await upload('accountant@example.invalid','proj-locked',[{name:'racun.dxf',bytes:dxf()}]);
  assert.equal(accountantUpload.status,201,accountantUpload.text.slice(0,300));
  assert.equal(accountantUpload.json[0].folder,'Načrti');
  const managerDownload=await request('manager@example.invalid','/projects/proj-locked/files/'+encodeURIComponent(accountantUpload.json[0].id));
  assert.equal(managerDownload.status,200,managerDownload.text.slice(0,180));
  assert.equal(managerDownload.headers.get('content-disposition'),'attachment');
  assert.equal(managerDownload.headers.get('x-content-type-options'),'nosniff');

  const beforeDenied=fs.readdirSync(path.join(root,'uploads','projects','proj-a')).sort();
  for(const file of [
    {name:'app.exe',bytes:Buffer.from('MZ')},
    {name:'page.html',bytes:Buffer.from('<html></html>')},
    {name:'nacrt.dwg',bytes:Buffer.from('<html>spoof</html>')},
    {name:'photo.png',bytes:jpeg()}
  ]){
    const denied=await upload('owner@example.invalid','proj-a',[file]);
    assert.equal(denied.status,415,file.name+' '+denied.text.slice(0,180));
    assert.equal(denied.json.code,'UPLOAD_TYPE_DENIED');
    assert.match(denied.json.error,/ni dovoljena/);
  }
  assert.deepEqual(fs.readdirSync(path.join(root,'uploads','projects','proj-a')).sort(),beforeDenied);
  const policy=require('../server/upload-policy.cjs');
  const oversized=await upload('owner@example.invalid','proj-a',[{name:'big.pdf',bytes:Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(policy.MAX_FILE_BYTES)])}]);
  assert.equal(oversized.status,413,oversized.text.slice(0,180));
  assert.equal(oversized.json.code,'UPLOAD_TOO_LARGE');
  assert.match(oversized.json.error,/prevelika/);
  assert.deepEqual(fs.readdirSync(path.join(root,'uploads','projects','proj-a')).sort(),beforeDenied);
  const missing=await upload('owner@example.invalid','missing-project',[{name:'a.dwg',bytes:dwg('NOPE')}]);
  assert.equal(missing.status,404,missing.text.slice(0,180));
  assert.deepEqual(missing.json,{error:'Ni projekta'});
  assert.equal(fs.existsSync(path.join(root,'uploads','projects','missing-project')),false);
});
