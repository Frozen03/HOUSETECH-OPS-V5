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
function assertNamedDisposition(header,{inline,name}){
  assert.equal(typeof header,'string');
  assert.equal(/[\r\n]/.test(header),false,header);
  assert.match(header,inline?/^(inline);/:/^(attachment);/);
  assert.match(header,/filename="/);
  assert.match(header,/filename\*=UTF-8''/i);
  const star=header.match(/filename\*=UTF-8''([^;\s]+)/i);
  assert.ok(star,header);
  assert.equal(decodeURIComponent(star[1]),name);
  const ascii=header.match(/filename="([^"]*)"/);
  assert.ok(ascii,header);
  assert.equal(/[^\u0000-\u007f]/.test(ascii[1]),false,ascii[1]);
  assert.equal(/["\r\n\\]/.test(ascii[1]),false,ascii[1]);
}
function multipartFile(field,filenameBytes,fileBytes,mime){
  const boundary='----htEviE3Boundary';
  const body=Buffer.concat([
    Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+field+'"; filename="','ascii'),
    filenameBytes,
    Buffer.from('"\r\nContent-Type: '+mime+'\r\n\r\n','ascii'),
    fileBytes,
    Buffer.from('\r\n--'+boundary+'--\r\n','ascii')
  ]);
  return {body,headers:{'Content-Type':'multipart/form-data; boundary='+boundary}};
}
function multipartFileStar(field,filename,fileBytes,mime){
  const boundary='----htEviE3Star';
  const star=encodeURIComponent(filename).replace(/['()*]/g,ch=>'%' + ch.charCodeAt(0).toString(16).toUpperCase());
  const body=Buffer.from([
    '--'+boundary,
    'Content-Disposition: form-data; name="'+field+'"; filename="'+filename.replace(/[^\u0000-\u007f]/g,'_')+'"; filename*=UTF-8\'\''+star,
    'Content-Type: '+mime,
    '',
    ''
  ].join('\r\n'),'ascii');
  return {body:Buffer.concat([body,fileBytes,Buffer.from('\r\n--'+boundary+'--\r\n','ascii')]),headers:{'Content-Type':'multipart/form-data; boundary='+boundary}};
}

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
  assert.match(html,/link\.download = filenameFromDisposition\(res\.headers\.get\('Content-Disposition'\), projectDownloadName\(item\)\)/);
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

  async function expectDownload(id,bytes,{inline,name}){
    const result=await request('owner@example.invalid','/projects/proj-a/files/'+encodeURIComponent(id));
    assert.equal(result.status,200,result.text.slice(0,180));
    assert.equal(result.headers.get('x-content-type-options'),'nosniff');
    assertNamedDisposition(result.headers.get('content-disposition'),{inline,name});
    if(bytes)assert.equal(result.body.equals(bytes),true);
    return result;
  }
  await expectDownload(posted['Tajni načrt.dwg'].id,dwgBytes,{inline:false,name:'Tajni načrt.dwg'});
  await expectDownload(posted['nacrt.dxf'].id,dxf(),{inline:false,name:'nacrt.dxf'});
  await expectDownload(posted['tabela.xls'].id,xls(),{inline:false,name:'tabela.xls'});
  const pdfDown=await expectDownload(posted['doc.pdf'].id,null,{inline:true,name:'doc.pdf'});
  assert.equal(pdfDown.body.subarray(0,5).toString(),'%PDF-');
  await expectDownload(posted['foto.jpg'].id,jpeg(),{inline:true,name:'foto.jpg'});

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
  assertNamedDisposition(otherDown.headers.get('content-disposition'),{inline:false,name:'Tajni načrt.dwg'});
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
  assertNamedDisposition(accountantDownload.headers.get('content-disposition'),{inline:false,name:'zaklep.dwg'});
  assert.equal(accountantDownload.headers.get('x-content-type-options'),'nosniff');
  assert.equal(accountantDownload.body.equals(dwg(lockedMarker)),true);
  const accountantUpload=await upload('accountant@example.invalid','proj-locked',[{name:'racun.dxf',bytes:dxf()}]);
  assert.equal(accountantUpload.status,201,accountantUpload.text.slice(0,300));
  assert.equal(accountantUpload.json[0].folder,'Načrti');
  const managerDownload=await request('manager@example.invalid','/projects/proj-locked/files/'+encodeURIComponent(accountantUpload.json[0].id));
  assert.equal(managerDownload.status,200,managerDownload.text.slice(0,180));
  assertNamedDisposition(managerDownload.headers.get('content-disposition'),{inline:false,name:'racun.dxf'});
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

test('EVI-E3 recovers Slovenian upload names and builds clean export filenames',async t=>{
  const policy=require('../server/upload-policy.cjs');
  const plan='Načrt_hiše_Šmarje_žleb.dwg';
  const photo='Fotografija_čistilna.png';
  const mojibake=value=>Buffer.from(value,'utf8').toString('latin1');
  assert.equal(policy.decodeUploadFilename(mojibake(plan)),plan);
  assert.equal(policy.decodeUploadFilename(plan),plan);
  assert.equal(policy.decodeUploadFilename(mojibake(photo)),photo);
  assert.equal(policy.decodeUploadFilename(photo),photo);
  assert.equal(policy.decodeUploadFilename('plan.dwg'),'plan.dwg');
  assert.equal(policy.decodeUploadFilename('Ä.dwg'),'Ä.dwg');
  assert.equal(policy.decodeUploadFilename('../../'+plan),'Načrt_hiše_Šmarje_žleb.dwg');
  assert.equal(policy.decodeUploadFilename(mojibake('../'+plan)),plan);
  assert.equal(policy.decodeUploadFilename('Na\u0000črt\r\n_hiše.dwg'),'Načrt_hiše.dwg');
  assert.equal(policy.decodeUploadFilename(''),'');
  const injected=policy.contentDisposition('Načrt\r\nX-Evil: 1.dwg');
  assert.equal(/[\r\n]/.test(injected),false);
  assert.match(injected,/filename\*=UTF-8''Na%C4%8DrtX-Evil%3A%201\.dwg/);
  assert.equal(policy.exportFilename(['Dnevnik','Hiša Šmarje','2026-03-01'],'.pdf'),'Dnevnik_Hiša_Šmarje_2026-03-01.pdf');
  assert.equal(policy.exportFilename(['Dnevniki','2026-03-01','2026-03-31'],'.xlsx'),'Dnevniki_2026-03-01_2026-03-31.xlsx');
  assert.equal(policy.exportFilename(['Poročilo',mojibake('Hiša Šmarje'),'2026-03-01'],'.pdf'),'Poročilo_Hiša_Šmarje_2026-03-01.pdf');
  assert.equal(policy.exportFilename(['Dnevnik','A/B:C*?"<>|','__'],'.doc'),'Dnevnik_A_B_C.doc');
  const cleaned=policy.exportFilename(['Poročila','Hiša/Šmarje','2026-03-01_2026-03-31'],'.xlsx');
  assert.equal(cleaned,'Poročila_Hiša_Šmarje_2026-03-01_2026-03-31.xlsx');
  assert.equal(/[\\/:*?"<>|\u0000-\u001f]/.test(cleaned),false);
  assert.match(cleaned,/č|š|ž|Č|Š|Ž/);
  const csv=policy.withUtf8Bom('Projekt;Opis\nHiša;čistilna žleb\n');
  assert.equal(csv.charCodeAt(0),0xFEFF);
  assert.match(csv,/čistilna žleb/);
  assert.equal(policy.withUtf8Bom(csv),csv);

  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  assert.match(html,/downloadWithAuth\("\/journals\/export\?/);
  assert.match(html,/downloadWithAuth\("\/journals\/export-word\?/);
  assert.match(html,/downloadWithAuth\("\/reports\/export-excel\?/);
  assert.match(html,/downloadWithAuth\("\/reports\/export-word\?/);
  assert.doesNotMatch(html,/link\.download = "dnevniki\.xlsx"/);
  const start=html.indexOf('function projectItemExtension');
  const end=html.indexOf('function projectMediaFallback');
  const sandbox={decodeURIComponent};
  vm.createContext(sandbox);
  vm.runInContext(html.slice(start,end),sandbox);
  const header='attachment; filename="Nacrt_hise_Smarje_zleb.dwg"; filename*=UTF-8\'\'Na%C4%8Drt_hi%C5%A1e_%C5%A0marje_%C5%BEleb.dwg';
  assert.equal(sandbox.filenameFromDisposition(header,'datoteka'),plan);
  assert.equal(sandbox.filenameFromDisposition('attachment; filename="Dnevniki.xlsx"','x'),'Dnevniki.xlsx');
  assert.equal(sandbox.projectDownloadName({originalName:photo,filename:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png'}),'Fotografija_čistilna.png');
  assert.equal(sandbox.projectDownloadName({filename:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg',type:'image/jpeg'}),'Fotografija.jpg');
  const safeName=sandbox.sanitizeClientFilename('mapa/Hiša:Šmarje?.jpg');
  assert.equal(safeName.includes('/')||safeName.includes(':')||safeName.includes('?'),false);
  assert.match(safeName,/Šmarje/);

  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ht-evi-e3-'));
  const e3port=await freePort();
  fs.writeFileSync(path.join(root,'users.json'),JSON.stringify({'owner@example.invalid':{name:'Owner',roles:['Owner']}}));
  fs.writeFileSync(path.join(root,'teams.json'),'[]');
  fs.writeFileSync(path.join(root,'projects.json'),JSON.stringify([{id:'proj-e3',name:'Hiša Šmarje',locked:false,files:[]}]));
  fs.writeFileSync(path.join(root,'jobs.json'),'[]');
  const childE3=spawn(process.execPath,['server/start.cjs'],{cwd:repo,env:{...process.env,PORT:String(e3port),DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',JWT_SECRET:'synthetic-project-media-secret-123456789',FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_DRIVE_ID:'',ONEDRIVE_REFRESH_TOKEN:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let errors='';
  childE3.stderr.on('data',chunk=>{errors+=chunk;});
  t.after(async()=>{
    childE3.kill();
    await new Promise(resolve=>childE3.exitCode!==null?resolve():childE3.once('exit',resolve));
    fs.rmSync(root,{recursive:true,force:true});
  });
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),20000);
    childE3.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});
    childE3.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});
  });
  async function request(urlPath,options={}){
    const res=await fetch('http://127.0.0.1:'+e3port+urlPath,{...options,headers:{Authorization:'Bearer '+tokenFor('owner@example.invalid'),...(options.headers||{})}});
    const body=Buffer.from(await res.arrayBuffer());
    let json=null;
    if(body.length){try{json=JSON.parse(body.toString('utf8'));}catch{json=null;}}
    return {status:res.status,headers:res.headers,body,text:body.toString('utf8'),json};
  }
  const png=Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]);
  async function uploadRaw(urlPath,part){
    return request(urlPath,{method:'POST',body:part.body,headers:part.headers});
  }
  const latinPlan=await uploadRaw('/projects/proj-e3/files',multipartFile('file',Buffer.from(plan,'utf8'),dwg('SUMNIK'),'application/octet-stream'));
  assert.equal(latinPlan.status,201,latinPlan.text.slice(0,300));
  assert.equal(latinPlan.json[0].originalName,plan);
  assert.match(latinPlan.json[0].filename,/^[0-9a-f-]{36}\.dwg$/i);
  assert.equal(latinPlan.json[0].filename.includes('č')||latinPlan.json[0].url.includes('Načrt'),false);
  const utfPlan=await uploadRaw('/projects/proj-e3/files',multipartFileStar('file',plan,dwg('UTF'),'application/octet-stream'));
  assert.equal(utfPlan.status,201,utfPlan.text.slice(0,300));
  assert.equal(utfPlan.json[0].originalName,plan);
  assert.notEqual(utfPlan.json[0].filename,latinPlan.json[0].filename);
  const latinPhoto=await uploadRaw('/upload',multipartFile('photos',Buffer.from(photo,'utf8'),png,'image/png'));
  assert.equal(latinPhoto.status,200,latinPhoto.text.slice(0,300));
  assert.equal(latinPhoto.json.files[0].name,photo);
  assert.match(latinPhoto.json.files[0].url,/^\/uploads\/[0-9a-f-]{36}\.png$/i);
  const utfPhoto=await uploadRaw('/upload',multipartFileStar('photos',photo,png,'image/png'));
  assert.equal(utfPhoto.status,200,utfPhoto.text.slice(0,300));
  assert.equal(utfPhoto.json.files[0].name,photo);
  const listed=await request('/projects/proj-e3/files');
  assert.equal(listed.json.filter(file=>file.originalName===plan).length,2);
  for(const file of [latinPlan.json[0],utfPlan.json[0]]){
    const down=await request('/projects/proj-e3/files/'+encodeURIComponent(file.id));
    assert.equal(down.status,200,down.text.slice(0,180));
    assert.equal(down.headers.get('x-content-type-options'),'nosniff');
    assertNamedDisposition(down.headers.get('content-disposition'),{inline:false,name:plan});
    const disk=path.join(root,'uploads','projects','proj-e3',file.filename);
    assert.equal(fs.existsSync(disk),true);
    assert.equal(path.basename(disk),file.filename);
  }
  const saved=await request('/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'proj-e3',activity:'Montaža žleba',hours:2,dateISO:'2026-03-02',photos:[latinPhoto.json.files[0]]})});
  assert.equal(saved.status,201,saved.text.slice(0,300));
  assert.equal(saved.json.photos[0].name,photo);
  const media=await request('/projects/proj-e3/media');
  assert.equal(media.status,200,media.text.slice(0,300));
  const row=media.json.find(item=>item.name===photo);
  assert.ok(row,media.text.slice(0,300));
  const image=await request('/projects/proj-e3/media/'+encodeURIComponent(row.id));
  assert.equal(image.status,200,image.text.slice(0,180));
  assert.equal(image.headers.get('x-content-type-options'),'nosniff');
  assertNamedDisposition(image.headers.get('content-disposition'),{inline:true,name:photo});
  assert.equal(image.body.equals(png),true);
  const denied=await uploadRaw('/projects/proj-e3/files',multipartFile('file',Buffer.from('stran.html','utf8'),Buffer.from('<html></html>'),'text/html'));
  assert.equal(denied.status,415,denied.text.slice(0,180));
  assert.equal(denied.json.code,'UPLOAD_TYPE_DENIED');

  const from=Date.parse('2026-03-01T00:00:00+01:00');
  const to=Date.parse('2026-03-31T12:00:00+02:00');
  const query='?projectId='+encodeURIComponent('proj-e3')+'&from='+from+'&to='+to;
  for(const [urlPath,ext] of [['/journals/export'+query,'.xlsx'],['/journals/export-word'+query,'.doc'],['/reports/export-excel'+query,'.xlsx'],['/reports/export-word'+query,'.doc']]){
    const result=await request(urlPath);
    assert.equal(result.status,200,urlPath+' '+result.text.slice(0,180));
    const cd=result.headers.get('content-disposition');
    const prefix=urlPath.includes('/reports/')?'Poročilo':'Dnevnik';
    assertNamedDisposition(cd,{inline:false,name:prefix+'_Hiša_Šmarje_2026-03-01_2026-03-31'+ext});
    assert.equal(/[\\/:*?"<>|]/.test(decodeURIComponent(cd.match(/filename\*=UTF-8''([^;\s]+)/i)[1])),false);
  }
  const all=await request('/journals/export?from='+from+'&to='+to);
  assertNamedDisposition(all.headers.get('content-disposition'),{inline:false,name:'Dnevniki_2026-03-01_2026-03-31.xlsx'});
  const reports=await request('/reports/export-word?from='+from+'&to='+to);
  assertNamedDisposition(reports.headers.get('content-disposition'),{inline:false,name:'Poročila_2026-03-01_2026-03-31.doc'});
});

test('PLAN-2 Plan ekip controls render proposal text and project schedule fields', async ()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  const tabStart=html.indexOf('id="tab-plan"');
  const tabEnd=html.indexOf('id="planModal"', tabStart);
  assert.ok(tabStart>=0 && tabEnd>tabStart);
  const tab=html.slice(tabStart, tabEnd);
  for(const marker of ['id="plan-team-wrap"','id="teamPlanFrom"','id="teamPlanTo"','id="teamPlanMode"','id="teamPlanProjects"','id="teamPlanPropose"','id="teamPlanApply"','id="teamPlanCancel"','id="teamPlanDraft"','Dopolni obstoječi plan','Pripravi na novo','value="merge"','value="replace-range"','Pripravi predlog','Potrdi in shrani v Plan dela','Prekliči predlog','/workplan/team-plan/propose','/workplan/team-plan/apply']){
    assert.ok(tab.includes(marker), marker);
  }
  const blockStart=html.indexOf('/* PLAN-2 */');
  const blockEnd=html.indexOf('/* /PLAN-2 */');
  assert.ok(blockStart>=0 && blockEnd>blockStart);
  const block=html.slice(blockStart, blockEnd);
  assert.match(block, /textContent/);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML/);
  assert.match(block, /\/workplan\/team-plan\/propose/);
  assert.match(block, /\/workplan\/team-plan\/apply/);
  const prepare=block.slice(block.indexOf('async function prepareTeamPlan'), block.indexOf('async function applyTeamPlan'));
  const apply=block.slice(block.indexOf('async function applyTeamPlan'), block.indexOf('function cancelTeamPlan'));
  assert.ok(prepare.indexOf('isOwnerOrCeo')>=0 && prepare.indexOf('isOwnerOrCeo')<prepare.indexOf("'/workplan/team-plan/propose'"));
  assert.ok(apply.indexOf('isOwnerOrCeo')>=0 && apply.indexOf('isOwnerOrCeo')<apply.indexOf("'/workplan/team-plan/apply'"));
  for(const id of ['projectEditPriority','projectEditDeadline','projectEditRequiredCrew','admProjectPriority','admProjectDeadline','admProjectRequiredCrew']){
    assert.match(html, new RegExp('id="'+id+'"'));
  }
  assert.match(html, /name="priority"/);
  assert.match(html, /name="deadline"/);
  assert.match(html, /name="requiredCrew"/);
  assert.match(html, />Nizka</);
  assert.match(html, />Običajna</);
  assert.match(html, />Visoka</);
  assert.match(html, /Potrebno št\. ljudi/);
  const edit=html.slice(html.indexOf("document.getElementById('projectEditForm')"), html.indexOf('async function admDelProject'));
  assert.match(edit, /method:'PATCH'/);
  assert.match(edit, /priority:schedule\.priority/);
  assert.match(edit, /deadline:schedule\.deadline/);
  assert.match(edit, /requiredCrew:schedule\.requiredCrew/);
  const create=html.slice(html.indexOf("document.getElementById('admAddProject')"), html.indexOf('let projectEditId'));
  assert.match(create, /\/projects/);
  assert.match(create, /method:'POST'/);
  assert.match(create, /priority:schedule\.priority/);
  assert.match(create, /requiredCrew:schedule\.requiredCrew/);

  function element(tag){
    const node={tag, id:'', className:'', type:'', value:'', checked:false, disabled:false, maxLength:0, rows:0, children:[], _text:'', listeners:{}, attrs:{}};
    node.classList={
      add(...names){names.forEach(name=>node.classList._c.add(name));},
      remove(...names){names.forEach(name=>node.classList._c.delete(name));},
      toggle(name, on){const next=on===undefined?!node.classList._c.has(name):!!on; if(next)node.classList._c.add(name); else node.classList._c.delete(name); return next;},
      contains(name){return node.classList._c.has(name);},
      _c:new Set()
    };
    Object.defineProperty(node, 'textContent', {
      get(){return node._text;},
      set(value){node._text=String(value??''); node.children=[];}
    });
    node.appendChild=child=>{node.children.push(child); return child;};
    node.append=(...children)=>{children.forEach(child=>node.appendChild(child));};
    node.setAttribute=(name, value)=>{node.attrs[name]=String(value);};
    node.getAttribute=name=>node.attrs[name];
    node.addEventListener=(type, fn)=>{(node.listeners[type]||=[]).push(fn);};
    node.dispatch=type=>{(node.listeners[type]||[]).forEach(fn=>fn());};
    node.querySelectorAll=selector=>{
      const found=[];
      const visit=current=>{
        for(const child of current.children||[]){
          const checkbox=child.tag==='input' && child.type==='checkbox';
          const checkedOk=!selector.includes(':checked') || child.checked;
          if(selector.includes('checkbox') && checkbox && checkedOk) found.push(child);
          else if(!selector.includes('checkbox') && ((selector.includes('textarea') && child.tag==='textarea') || (selector.includes('button') && child.tag==='button') || (selector.includes('input') && child.tag==='input'))) found.push(child);
          visit(child);
        }
      };
      visit(node);
      return found;
    };
    return node;
  }
  const nodes={};
  const calls=[];
  const toasts=[];
  const payload='<img src=x onerror=alert(1)>';
  const sandbox={
    document:{
      getElementById(id){if(!nodes[id]){nodes[id]=element('div'); nodes[id].id=id;} return nodes[id];},
      createElement:element
    },
    isOwnerOrCeo:()=>false,
    projects:[],
    usersDir:{},
    planningTeams:[],
    fetchJSON:async()=>{throw new Error('fetch should not run');},
    toast(message){toasts.push(message);},
    renderCalendar:async()=>{},
    confirm(){throw new Error('confirm should not run');},
    calMonth:new Date(2026, 11, 1)
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(block, sandbox);
  const plain=value=>JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(sandbox.teamPlanWorkWeek(new Date(2026, 11, 2))), {from:'2026-11-30', to:'2026-12-04'});
  assert.deepEqual(plain(sandbox.teamPlanWorkWeek(new Date(2026, 11, 5))), {from:'2026-12-07', to:'2026-12-11'});
  assert.deepEqual(plain(sandbox.teamPlanWorkWeek(new Date(2026, 11, 6))), {from:'2026-12-07', to:'2026-12-11'});
  assert.deepEqual(plain(sandbox.teamPlanWorkWeek(new Date(2026, 11, 7))), {from:'2026-12-07', to:'2026-12-11'});
  assert.equal(sandbox.teamPlanRangeError('2026-12-01', '2026-12-31'), '');
  assert.equal(sandbox.teamPlanRangeError('2026-12-07', '2026-12-07'), '');
  assert.equal(sandbox.teamPlanRangeError('2026-12-01', '2027-01-01'), 'Obdobje je lahko največ 31 dni.');
  assert.match(sandbox.teamPlanRangeError('2026-12-10', '2026-12-01'), /ne sme biti za/);
  assert.match(sandbox.teamPlanRangeError('2026-02-31', '2026-03-02'), /veljavna/);
  await sandbox.prepareTeamPlan();
  await sandbox.applyTeamPlan();
  assert.deepEqual(calls, []);
  sandbox.syncTeamPlanAccess();
  assert.equal(nodes['plan-team-wrap'].classList.contains('hidden'), true);

  sandbox.isOwnerOrCeo=()=>true;
  sandbox.projects=[{id:'p1', name:payload, locked:false, objects:[{id:'o1', name:payload}]}, {id:'closed', name:'Konec', done:true}, {id:'locked', name:'Sejf', locked:true}];
  sandbox.usersDir={'ada@example.test':{name:payload, roles:['zaposlen']}};
  sandbox.planningTeams=[{id:'t1', name:payload}];
  nodes.teamPlanFrom.value='2026-12-07';
  nodes.teamPlanTo.value='2026-12-11';
  nodes.teamPlanMode.value='merge';
  sandbox.fetchJSON=async(url, options)=>{
    calls.push({url, body:options && options.body, method:options && options.method});
    if(url==='/users') return sandbox.usersDir;
    if(url==='/teams') return sandbox.planningTeams;
    if(url==='/projects') return sandbox.projects;
    if(url==='/workplan/team-plan/propose') return {from:'2026-12-07', to:'2026-12-11', days:{}, unassigned:[], warnings:[]};
    if(url==='/workplan/team-plan/apply') return {ok:true, monthsUpdated:['2026-12'], daysUpdated:1};
    throw new Error('unexpected '+url);
  };
  await sandbox.prepareTeamPlan();
  const proposed=calls.find(call=>call.url==='/workplan/team-plan/propose');
  assert.ok(proposed);
  assert.equal(proposed.method, 'POST');
  assert.deepEqual(plain(proposed.body), {from:'2026-12-07', to:'2026-12-11', mode:'merge'});
  sandbox.teamPlanDraft={
    from:'2026-12-07',
    to:'2026-12-07',
    days:{'2026-12-07':[{teamId:'t1', projectId:'p1', objectId:'o1', people:['ada@example.test'], note:payload, reason:payload}]},
    unassigned:[{date:'2026-12-07', projectId:'p1', missing:2, reason:payload}],
    warnings:[{code:'APPROVED_LEAVE', date:'2026-12-07', email:'ada@example.test', message:payload}]
  };
  sandbox.renderTeamPlanDraft();
  const texts=[];
  const tags=[];
  (function walk(node){
    tags.push(node.tag);
    if(node._text) texts.push(node._text);
    for(const child of node.children||[]) walk(child);
  })(nodes.teamPlanDraft);
  const rendered=texts.join('\n');
  assert.equal(tags.includes('img') || tags.includes('script'), false);
  assert.ok(rendered.includes(payload));
  assert.ok(rendered.includes('Opozorilo:'));
  assert.ok(rendered.includes('Brez razporeda:'));
  assert.ok(rendered.includes('Manjka: 2'));
  assert.ok(rendered.includes('Ekipa:'));
  assert.ok(rendered.includes('Objekt:'));
  assert.ok(rendered.includes('Ljudje:'));
  const note=nodes.teamPlanDraft.querySelectorAll('textarea')[0];
  assert.equal(note.textContent, payload);
  note.value='Nova <opomba>';
  note.dispatch('input');
  const reviewed=sandbox.teamPlanApplyBody(sandbox.teamPlanDraft, 'replace-range');
  assert.equal(reviewed.mode, 'replace-range');
  assert.deepEqual(plain(reviewed.days['2026-12-07'][0].people), ['ada@example.test']);
  assert.equal(reviewed.days['2026-12-07'][0].note, 'Nova <opomba>');
  assert.equal(reviewed.days['2026-12-07'][0].projectId, 'p1');
  note.dispatch('click');
  const remove=nodes.teamPlanDraft.querySelectorAll('button').find(button=>button.textContent==='Odstrani');
  remove.dispatch('click');
  assert.equal(sandbox.teamPlanDraft.days['2026-12-07'], undefined);
  calls.length=0;
  toasts.length=0;
  sandbox.teamPlanDraft={from:'2026-12-07', to:'2026-12-07', mode:'merge', days:{'2026-12-07':[{projectId:'p1', people:['ada@example.test'], note:'opomba', reason:'razlog'}]}, warnings:[], unassigned:[]};
  await sandbox.applyTeamPlan();
  const saved=calls.find(call=>call.url==='/workplan/team-plan/apply');
  assert.ok(saved);
  assert.equal(saved.method, 'POST');
  assert.equal(saved.body.mode, 'merge');
  assert.deepEqual(toasts, ['Plan ekip shranjen']);
  assert.equal(nodes.teamPlanStatus.textContent, 'Plan ekip shranjen.');
  sandbox.isOwnerOrCeo=()=>false;
  sandbox.teamPlanDraft={from:'2026-12-07', to:'2026-12-07', days:{}, warnings:[{date:'2026-12-07', email:'ada@example.test', message:payload}], unassigned:[{date:'2026-12-07', projectId:'p1', missing:1, reason:payload}]};
  sandbox.renderTeamPlanDraft();
  assert.equal(nodes.teamPlanDraft.children.length, 0);
  assert.equal(nodes.teamPlanDraft.textContent.includes(payload), false);
});

test('EVI-E4 puts low stock first and labels the viewed week instead of always saying Ta teden',()=>{
  const {sortStock}=require('../server/material-usage');
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  const matStart=html.indexOf('function matPct(');
  const matEnd=html.indexOf('function renderMatSelectOptions(');
  assert.ok(matStart>=0 && matEnd>matStart);
  const matContext={};
  vm.createContext(matContext);
  vm.runInContext(html.slice(matStart, matEnd), matContext);
  const items=[
    {id:'normal-hot',name:'Vijak',qty:80,lastFullQty:100,usageCount:100,usageLast:300,updatedAt:1},
    {id:'low-quiet',name:'Kabel',qty:5,lastFullQty:100,usageCount:1,usageLast:100,updatedAt:1},
    {id:'normal-recent',name:'Doza',qty:40,lastFullQty:40,usageCount:4,usageLast:200,updatedAt:1},
    {id:'normal-older',name:'Beta',qty:10,lastFullQty:10,usageCount:4,usageLast:50,updatedAt:5},
    {id:'normal-alpha',name:'Alfa',qty:12,lastFullQty:12,usageCount:4,usageLast:50,updatedAt:5},
    {id:'out',name:'Prazno',qty:0,lastFullQty:20,usageCount:0,usageLast:0,updatedAt:1},
    {id:'low-used',name:'Nizko',qty:10,lastFullQty:100,usageCount:40,usageLast:400,updatedAt:1}
  ];
  const expected=['out','low-quiet','low-used','normal-hot','normal-recent','normal-alpha','normal-older'];
  assert.deepEqual(matContext.sortMaterials(items).map(item=>item.id), expected);
  assert.deepEqual(sortStock(items).map(item=>item.id), expected);
  assert.equal(items[0].id, 'normal-hot');
  assert.equal(matContext.materialIsLowStock({qty:5,lastFullQty:100}), true);
  assert.equal(matContext.materialIsLowStock({qty:80,lastFullQty:100}), false);
  assert.equal(matContext.materialIsLowStock({qty:0,lastFullQty:0}), true);

  const weekStart=html.indexOf('function weekRange(');
  const weekEnd=html.indexOf('\nfunction todayYMD(', weekStart);
  assert.ok(weekStart>=0 && weekEnd>weekStart);
  const weekSource=html.slice(weekStart, weekEnd);
  const heading=weekSource.slice(weekSource.indexOf('function applyWeekPlanHeading'), weekSource.indexOf('let weekRenderVersion'));
  assert.match(heading, /textContent/);
  assert.doesNotMatch(heading, /innerHTML/);
  assert.match(weekSource, /applyWeekPlanHeading\(weekRef/);
  const today=new Date(2026,11,2);
  const shift=days=>{const date=new Date(today); date.setDate(date.getDate()+days); return date;};
  const weekContext={Date,document:{getElementById(){return undefined;}},HTSaveGuard:{wrap:fn=>fn}};
  weekContext.window=weekContext;
  vm.createContext(weekContext);
  vm.runInContext(weekSource, weekContext);
  const label=view=>weekContext.weekPlanRelativeLabel(weekContext.weekPlanOffset(view, today));
  const jump=view=>weekContext.weekPlanJumpLabel(weekContext.weekPlanOffset(view, today));
  assert.equal(label(today), 'Ta teden');
  assert.equal(label(shift(1)), 'Ta teden');
  assert.equal(label(shift(7)), 'Naslednji teden');
  assert.equal(label(shift(-7)), 'Prejšnji teden');
  assert.equal(label(shift(14)), 'Čez 2 tedna');
  assert.equal(label(shift(21)), 'Čez 3 tedne');
  assert.equal(label(shift(35)), 'Čez 5 tednov');
  assert.equal(label(shift(-14)), 'Pred 2 tednoma');
  assert.equal(label(shift(-21)), 'Pred 3 tedni');
  assert.equal(jump(today), 'Ta teden');
  assert.equal(jump(shift(7)), 'Nazaj na ta teden');
  assert.equal(jump(shift(-14)), 'Nazaj na ta teden');
  assert.notEqual(label(shift(7)), 'Ta teden');
  assert.notEqual(jump(shift(7)), 'Ta teden');

  function element(){
    const node={textContent:'',disabled:false,attrs:{}};
    node.classList={
      _c:new Set(),
      toggle(name, on){const next=on===undefined?!this._c.has(name):!!on; if(next)this._c.add(name); else this._c.delete(name); return next;},
      contains(name){return this._c.has(name);}
    };
    node.setAttribute=(name, value)=>{node.attrs[name]=String(value);};
    return node;
  }
  const nodes={weekRange:element(),weekRelative:element(),weekToday:element(),weekLabel:element()};
  const dom={Date,document:{getElementById:id=>nodes[id]},HTSaveGuard:{wrap:fn=>fn}};
  dom.window=dom;
  vm.createContext(dom);
  vm.runInContext(weekSource, dom);
  const nextWeek=shift(7);
  assert.equal(dom.applyWeekPlanHeading(nextWeek, today, dom.weekRange(nextWeek)), 1);
  assert.equal(nodes.weekRange.textContent, '7. 12. 2026 – 12. 12. 2026');
  assert.equal(nodes.weekRelative.textContent, 'Naslednji teden');
  assert.equal(nodes.weekRelative.classList.contains('is-current'), false);
  assert.equal(nodes.weekToday.textContent, 'Nazaj na ta teden');
  assert.equal(nodes.weekToday.disabled, false);
  assert.equal(nodes.weekToday.attrs['aria-disabled'], 'false');
  assert.equal(nodes.weekLabel.textContent, '');
  assert.equal(dom.applyWeekPlanHeading(today, today, dom.weekRange(today)), 0);
  assert.equal(nodes.weekRange.textContent, '30. 11. 2026 – 5. 12. 2026');
  assert.equal(nodes.weekRelative.textContent, 'Ta teden');
  assert.equal(nodes.weekRelative.classList.contains('is-current'), true);
  assert.equal(nodes.weekToday.textContent, 'Ta teden');
  assert.equal(nodes.weekToday.disabled, true);
  assert.equal(nodes.weekToday.attrs['aria-disabled'], 'true');
  dom.applyWeekPlanHeading(shift(-7), today, dom.weekRange(shift(-7)));
  assert.equal(nodes.weekRelative.textContent, 'Prejšnji teden');
  assert.equal(nodes.weekToday.textContent, 'Nazaj na ta teden');
  assert.equal(nodes.weekToday.disabled, false);
});

test('EVI-E4 gives Projekti the full row when the create panel is hidden', ()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  assert.match(html, /id="tab-projects"[^>]*projects-create-hidden/);
  assert.match(html, /#tab-projects\.projects-create-hidden\{width:100%;max-width:none;align-self:stretch\}/);
  assert.match(html, /#tab-projects\.projects-create-hidden \.projects-columns\{grid-template-columns:minmax\(0, 1fr\) !important;width:100%\}/);
  assert.match(html, /#tab-projects\.projects-create-hidden \.projects-overview-panel,[\s\S]*?grid-column:1 \/ -1;width:100%;max-width:none/);
  assert.match(html, /#tab-projects\.projects-create-hidden #prSummaryGrid\{width:100%\}/);
  const roleStart=html.indexOf('function applyRoleUI(){');
  const syncCall=html.indexOf('syncProjectsCreateLayout();', roleStart);
  const toggle=html.indexOf("prAddWrap')?.classList.toggle('hidden', !isMgr)", roleStart);
  assert.ok(toggle>roleStart && syncCall>toggle);
  const fnStart=html.indexOf('function syncProjectsCreateLayout(){');
  const fnEnd=html.indexOf('\nlet prOpenId', fnStart);
  assert.ok(fnStart>=0 && fnEnd>fnStart);
  const fn=html.slice(fnStart, fnEnd);
  assert.doesNotMatch(fn, /innerHTML/);
  function classList(names){
    const set=new Set(names);
    return {
      add(...items){items.forEach(name=>set.add(name));},
      remove(...items){items.forEach(name=>set.delete(name));},
      toggle(name, on){const next=on===undefined?!set.has(name):!!on; if(next)set.add(name); else set.delete(name); return next;},
      contains(name){return set.has(name);}
    };
  }
  function element(names){return {classList:classList(names)};}
  const tab=element(['hidden','section-center','projects-create-hidden']);
  const add=element(['hidden','card']);
  const overview=element(['card','projects-overview-panel','lg:col-span-2','space-y-4']);
  const sandbox={
    document:{
      getElementById(id){return { 'tab-projects':tab, prAddWrap:add }[id]||null;},
      querySelector(selector){return selector==='#tab-projects .projects-overview-panel'?overview:null;}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fn, sandbox);
  assert.equal(sandbox.syncProjectsCreateLayout(), true);
  assert.equal(tab.classList.contains('projects-create-hidden'), true);
  assert.equal(overview.classList.contains('col-span-full'), true);
  assert.equal(overview.classList.contains('projects-overview-full'), true);
  assert.equal(overview.classList.contains('lg:col-span-2'), false);
  add.classList.remove('hidden');
  assert.equal(sandbox.syncProjectsCreateLayout(), false);
  assert.equal(tab.classList.contains('projects-create-hidden'), false);
  assert.equal(overview.classList.contains('col-span-full'), false);
  assert.equal(overview.classList.contains('projects-overview-full'), false);
  assert.equal(overview.classList.contains('lg:col-span-2'), true);
});

test('EVI-P2b keeps Projekti full width when the create panel is hidden', ()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  const style=html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.match(style, /#tab-projects\.projects-create-hidden\{width:100%;max-width:none;align-self:stretch\}/);
  assert.match(style, /#tab-projects\.projects-create-hidden \.projects-columns\{grid-template-columns:minmax\(0, 1fr\) !important;width:100%\}/);
  assert.match(style, /#tab-projects\.projects-create-hidden \.projects-overview-panel,[\s\S]*?\{grid-column:1 \/ -1;width:100%;max-width:none;min-width:0\}/);
  assert.match(style, /\.project-team-grid\{display:grid;width:100%;grid-template-columns:repeat\(auto-fill,minmax\(260px,1fr\)\);gap:1rem\}/);
  assert.match(html, /id="tab-projects"[^>]*class="[^"]*projects-create-hidden/);
  assert.doesNotMatch(style, /#tab-projects\.projects-create-hidden \.projects-columns\{[^}]*lg:grid-cols/);
});

test('EVI-P2 splits own and other-team projects and keeps other-team writes off', async ()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  function slice(source, start, end){
    const from=source.indexOf(start);
    const to=source.indexOf(end, from+start.length);
    assert.ok(from>=0 && to>from, start);
    return source.slice(from, to);
  }
  const choices=slice(html, 'function fillProjectChoices', 'function setDefaultRange');
  const cards=slice(html, 'function buildProjectCard', 'function layoutProjectCards');
  const layout=slice(html, 'function layoutProjectCards', 'async function renderProjectsPanel');
  const modal=slice(html, 'function syncProjectModalAccess', 'async function renderProjectModalTodos');
  const modalTodos=slice(html, 'async function renderProjectModalTodos', 'async function openProjectModal');
  const controls=slice(html, 'function syncOtherTeamTodoControls', 'async function loadTodos');
  const todoSource=slice(html, 'async function loadTodos', 'async function toggleTodo');
  for(const block of [choices, cards, layout, modal, modalTodos, controls]){
    assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML/);
    assert.match(block, /textContent/);
  }
  assert.match(choices, /createElement\('optgroup'\)/);
  assert.match(choices, /Moji projekti/);
  assert.match(choices, /Ostali projekti/);
  assert.match(html, /fillProjectChoices\(sel, 'Izberi projekt'\)/);
  assert.match(html, /fillProjectChoices\(select, 'Izberi projekt'\)/);
  assert.match(modal, /Projekt druge ekipe — ogled, oddaja dnevnikov in opravljanje obstoječih ToDo/);
  assert.match(controls, /Projekt druge ekipe — ogled, oddaja dnevnikov in opravljanje obstoječih ToDo/);
  assert.doesNotMatch(html, /Druga ekipa/);
  assert.doesNotMatch(todoSource, /project-team-badge|markOtherTeamTodoList/);
  assert.doesNotMatch(controls, /project-team-badge/);
  assert.match(controls, /todoAdd/);
  assert.match(controls, /disabled/);
  assert.match(html, /!otherTeam && HTTodoPolicy\.canEdit\(me\)/);
  assert.match(html, /managedProject\?\.myTeam !== false/);
  assert.match(html, /myTeam===false\)return/);

  function element(tag){
    const node={tag, className:'', value:'', type:'', checked:false, disabled:false, dataset:{}, style:{}, attrs:{}, children:[], _text:'', label:'', parent:null};
    node.classList={
      _set:new Set(),
      toggle(name, on){const next=on===undefined?!this._set.has(name):!!on; if(next)this._set.add(name); else this._set.delete(name); return next;},
      contains(name){return this._set.has(name);},
      add(name){this._set.add(name);},
      remove(name){this._set.delete(name);}
    };
    node.appendChild=child=>{node.children.push(child); child.parent=node; return child;};
    node.setAttribute=(name, value)=>{node.attrs[name]=String(value); if(name==='label') node.label=String(value);};
    node.getAttribute=name=>node.attrs[name];
    node.addEventListener=()=>{};
    node.insertBefore=(child, ref)=>{
      const index=node.children.indexOf(ref);
      if(index<0) node.children.push(child); else node.children.splice(index, 0, child);
      child.parent=node;
      return child;
    };
    node.querySelectorAll=selector=>{
      const cls=selector.startsWith('.')?selector.slice(1):'';
      const found=[];
      const walk=item=>{
        if(cls && String(item.className).split(/\s+/).includes(cls)) found.push(item);
        item.children.forEach(walk);
      };
      node.children.forEach(walk);
      return found;
    };
    Object.defineProperty(node, 'textContent', {get(){return this._text;}, set(value){this._text=String(value??''); this.children=[];}});
    Object.defineProperty(node, 'firstChild', {get(){return this.children[0]||null;}});
    Object.defineProperty(node, 'innerHTML', {get(){return this.children.map(child=>'<'+child.tag+'>'+child.innerHTML+'</'+child.tag+'>').join('')+this._text.replace(/[<>]/g, ch=>ch==='<'?'&lt;':'&gt;');}});
    return node;
  }
  const ids={};
  const summary=element('div');
  const banner=element('p');
  const upload=element('div');
  const objectAdd=element('button');
  const objects=element('div');
  const uploadInput=element('input');
  const uploadBtn=element('button');
  const complete=element('button');
  const todoWrap=element('div');
  const todoList=element('ul');
  const createText=element('div');
  const createPriority=element('div');
  const createActions=element('div');
  const todoText=element('input');
  const todoAdd=element('button');
  const todoPriority=element('select');
  const audience=element('div');
  const note=element('p');
  const tabList=element('ul');
  const todoProject=element('select');
  const nodes={
    prSummaryGrid:summary, pmOtherTeamBanner:banner, projUploadWrap:upload, projObjectAddBtn:objectAdd,
    projObjectsWrap:objects, projUploadInput:uploadInput, projUploadBtn:uploadBtn, pmCompleteProject:complete,
    pmProjectTodos:todoWrap, pmProjectTodoList:todoList, todoCreateText:createText, todoCreatePriority:createPriority,
    todoCreateActions:createActions, todoText, todoAdd, todoPriority, todoAudienceWrap:audience, todoOtherTeamNote:note,
    todoList:tabList, todoProject
  };
  const payload='<img src=x onerror=alert(1)>';
  const sandbox={
    document:{createElement:element, getElementById:id=>nodes[id]||ids[id]||(ids[id]=element(id))},
    projects:[
      {id:'mine', name:'Moj '+payload, myTeam:true, address:'Cesta 1'},
      {id:'other', name:'Tuj '+payload, myTeam:false, address:'Cesta 2', teamIds:['team-b']},
      {id:'plain', name:'Brez ekipe', myTeam:false, teamIds:[]}
    ],
    planningTeams:[{id:'team-b', name:'Ekipa '+payload}],
    prOpenId:'other',
    isOwnerCeoVodja:()=>true,
    isOwnerOrCeo:()=>false,
    getProjectState:()=>'active',
    projectStatusLabel:()=>({text:'Aktiven', cls:'badge badge-primary'}),
    openProjectModal(){},
    fetchJSON:async()=>[{id:'t1', text:'Obstoječi '+payload, done:false}],
    toggleTodo:async()=>{},
    HTTodoPolicy:{canReopen:()=>true}
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext([
    slice(html, 'function projectIsMine', 'function setDefaultRange'),
    slice(html, 'function projectTeamNames', 'async function renderProjectsPanel'),
    slice(html, 'function syncProjectModalAccess', 'async function openProjectModal'),
    slice(html, 'function syncOtherTeamTodoControls', 'async function loadTodos')
  ].join('\n'), sandbox);

  sandbox.fillProjectChoices(todoProject, 'Izberi projekt');
  assert.equal(todoProject.children[0].textContent, 'Izberi projekt');
  assert.equal(todoProject.children[1].tag, 'optgroup');
  assert.equal(todoProject.children[1].label, 'Moji projekti');
  assert.equal(todoProject.children[1].children[0].textContent, 'Moj '+payload);
  assert.equal(todoProject.children[2].label, 'Ostali projekti');
  assert.deepEqual(todoProject.children[2].children.map(option=>option.textContent), ['Tuj '+payload, 'Brez ekipe']);
  assert.doesNotMatch(todoProject.innerHTML, /<img src=x onerror=alert\(1\)>/);
  sandbox.projects=sandbox.projects.map(project=>({...project, myTeam:true}));
  sandbox.fillProjectChoices(todoProject, 'Izberi projekt');
  assert.equal(todoProject.children.some(child=>child.tag==='optgroup'), false);
  assert.equal(todoProject.innerHTML.includes('Ostali projekti'), false);

  sandbox.projects=[
    {id:'mine', name:'Moj '+payload, myTeam:true, address:'Cesta 1'},
    {id:'other', name:'Tuj '+payload, myTeam:false, address:'Cesta 2', teamIds:['team-b']},
    {id:'plain', name:'Brez ekipe', myTeam:false, teamIds:[]}
  ];
  sandbox.layoutProjectCards(summary, sandbox.projects, new Map([['mine', {total:2, done:1}]]));
  assert.equal(summary.children[0].children[0].textContent, 'Moji projekti');
  assert.equal(summary.children[1].children[0].textContent, 'Ostali projekti');
  const otherCard=summary.children[1].children[1].children[0];
  const otherInfo=otherCard.children[0].children[0];
  assert.equal(otherInfo.children[0].textContent, 'Tuj '+payload);
  assert.equal(otherInfo.children[2].textContent, 'Ekipa '+payload);
  assert.doesNotMatch(otherCard.innerHTML, /<img src=x onerror=alert\(1\)>/);
  const plainCard=summary.children[1].children[1].children[1];
  assert.equal(plainCard.children[0].children[0].children.length, 1);
  assert.equal(plainCard.children[0].children[0].children[0].textContent, 'Brez ekipe');
  assert.doesNotMatch(plainCard.innerHTML, /Druga ekipa|project-team-badge/);
  sandbox.layoutProjectCards(summary, sandbox.projects.filter(project=>project.myTeam!==false), new Map());
  assert.equal(summary.children.some(child=>child.textContent==='Ostali projekti'||child.children.some?.(node=>node.textContent==='Ostali projekti')), false);

  todoProject.value='other';
  sandbox.syncOtherTeamTodoControls();
  assert.equal(createText.classList.contains('hidden'), true);
  assert.equal(createActions.classList.contains('hidden'), true);
  assert.equal(todoAdd.disabled, true);
  assert.equal(todoText.disabled, true);
  assert.equal(note.textContent, 'Projekt druge ekipe — ogled, oddaja dnevnikov in opravljanje obstoječih ToDo');
  todoProject.value='mine';
  sandbox.syncOtherTeamTodoControls();
  assert.equal(todoAdd.disabled, false);
  assert.equal(note.classList.contains('hidden'), true);
  assert.equal(note.textContent, '');

  assert.equal(tabList.children.length, 0);
  assert.doesNotMatch(todoSource, /Druga ekipa/);

  sandbox.syncProjectModalAccess(sandbox.projects[1]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(banner.textContent, 'Projekt druge ekipe — ogled, oddaja dnevnikov in opravljanje obstoječih ToDo');
  assert.equal(upload.classList.contains('hidden'), true);
  assert.equal(uploadInput.disabled, true);
  assert.equal(complete.classList.contains('hidden'), true);
  assert.equal(todoWrap.classList.contains('hidden'), false);
  assert.equal(todoList.children.length, 1);
  assert.equal(todoList.children[0].children[0].children[0].type, 'checkbox');
  assert.equal(todoList.children[0].children[0].children[0].disabled, false);
  assert.equal(todoList.children[0].children[0].children[1].textContent, 'Obstoječi '+payload);
  assert.doesNotMatch(todoList.innerHTML, /<img src=x onerror=alert\(1\)>/);
  sandbox.syncProjectModalAccess(sandbox.projects[0]);
  assert.equal(banner.classList.contains('hidden'), true);
  assert.equal(banner.textContent, '');
  assert.equal(todoWrap.classList.contains('hidden'), true);
});

test('EVI-TV2 opens a DOM-only TV zaslon kiosk and skips forbidden calls', async ()=>{
  const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');
  function slice(source, start, end){
    const from=source.indexOf(start);
    const to=source.indexOf(end, from+start.length);
    assert.ok(from>=0 && to>from, start);
    return source.slice(from, to);
  }
  const kiosk=slice(html, 'function ensureTvKioskShell', 'async function refreshTvKiosk');
  assert.doesNotMatch(kiosk, /innerHTML|insertAdjacentHTML/);
  assert.match(kiosk, /createElement\(/);
  assert.match(kiosk, /textContent/);
  assert.match(kiosk, /HOUSETECH OPS/);
  assert.match(kiosk, /Ta teden/);
  assert.match(kiosk, /Odjava/);
  assert.match(html, /setInterval\(\(\)=>\{ refreshTvKiosk\(\); \}, 300000\)/);
  const control=fs.readFileSync(path.join(repo,'web/Control.html'),'utf8');
  const admin=fs.readFileSync(path.join(repo,'web/manager-admin.js'),'utf8');
  assert.match(control, /id="roleTvZaslon"/);
  assert.match(control, />TV zaslon</);
  assert.match(admin, /roles\.push\('TV zaslon'\)/);
  assert.match(admin, /roleTvZaslon'\)\.checked/);
  const boot=slice(html, 'async function loadBootstrapData(){', 'async function startSignedInApp');
  assert.ok(boot.indexOf('return;')>=0 && boot.indexOf('return;')<boot.indexOf('/materials'));
  const startFn=slice(html, 'async function startSignedInApp', 'let tvKioskTimer');
  assert.ok(startFn.indexOf('enterTvKiosk')>=0 && startFn.indexOf('enterTvKiosk')<startFn.indexOf('loadTodayInfo'));
  const loader=slice(html, "window.addEventListener('load'", 'function sanitizeHtml');
  assert.ok(loader.indexOf('isTvKioskUser')>=0 && loader.indexOf('isTvKioskUser')<loader.indexOf('/auth/config'));
  assert.match(loader, /startSignedInApp\(\)/);
  assert.doesNotMatch(loader, /loadTodayInfo|refreshAuthKpis|refreshLeavesBadge|\/materials|\/leaves|\/jobs/);
  const today=slice(html, 'async function loadTodayInfo', 'function applyRoleUI');
  assert.ok(today.indexOf('isTvKioskUser')>=0 && today.indexOf('isTvKioskUser')<today.indexOf('/todos'));

  function element(tag){
    const node={tag, className:'', value:'', type:'', disabled:false, hidden:false, dataset:{}, style:{}, attrs:{}, children:[], _text:''};
    node.classList={
      _set:new Set(String(node.className).split(/\s+/).filter(Boolean)),
      add(...names){names.forEach(name=>this._set.add(name));},
      remove(...names){names.forEach(name=>this._set.delete(name));},
      toggle(name, on){const next=on===undefined?!this._set.has(name):!!on; if(next)this._set.add(name); else this._set.delete(name); return next;},
      contains(name){return this._set.has(name);}
    };
    node.appendChild=child=>{node.children.push(child); child.parent=node; return child;};
    node.setAttribute=(name, value)=>{node.attrs[name]=String(value);};
    node.getAttribute=name=>node.attrs[name];
    node.addEventListener=()=>{};
    Object.defineProperty(node, 'id', {get(){return this._id||'';}, set(value){this._id=String(value); registry[this._id]=node;}});
    Object.defineProperty(node, 'textContent', {get(){return this._text;}, set(value){this._text=String(value??''); this.children=[];}});
    Object.defineProperty(node, 'innerHTML', {get(){return this.children.map(child=>'<'+child.tag+'>'+child.innerHTML+'</'+child.tag+'>').join('')+this._text.replace(/[<>]/g, ch=>ch==='<'?'&lt;':'&gt;');}});
    return node;
  }
  const registry={};
  const body=element('body');
  const payload='<img src=x onerror=alert(1)>';
  const calls=[];
  const intervals=[];
  let nextId=1;
  function dayKey(date){
    const local=new Date(date.getFullYear(), date.getMonth(), date.getDate());
    return new Date(local.getTime()-local.getTimezoneOffset()*60000).toISOString().slice(0,10);
  }
  function weekDays(){
    const today=new Date();
    const offset=(today.getDay()+6)%7;
    const monday=new Date(today.getFullYear(), today.getMonth(), today.getDate()-offset);
    return Array.from({length:6}, (_, index)=>{const day=new Date(monday); day.setDate(monday.getDate()+index); return day;});
  }
  const monday=dayKey(weekDays()[0]);
  const store={jwt:'token'};
  let loggedOut=false;
  const sandbox={
    document:{
      body,
      createElement:element,
      getElementById:id=>registry[id]||null,
      querySelector:()=>null
    },
    localStorage:{
      getItem:key=>store[key]??null,
      setItem:(key, value)=>{store[key]=String(value);},
      removeItem:key=>{delete store[key];}
    },
    setInterval(fn, ms){const id=nextId++; intervals.push({id, fn, ms, cleared:false}); return id;},
    clearInterval(id){const row=intervals.find(item=>item.id===id); if(row) row.cleared=true;},
    weekRange(date){
      const offset=(date.getDay()+6)%7;
      const start=new Date(date.getFullYear(), date.getMonth(), date.getDate()-offset);
      return Array.from({length:6}, (_, index)=>{const day=new Date(start); day.setDate(start.getDate()+index); return day;});
    },
    accessToken:'token',
    me:null,
    usersDir:{},
    projects:[],
    fetchJSON:async (url, options={})=>{
      const path=String(url);
      calls.push({url:path, method:options.method||'GET'});
      if(path==='/auth/session') return {email:'tv@example.invalid', name:'Zaslon', roles:['TV zaslon'], tvOnly:true};
      if(path==='/users') return {'ada@example.invalid':{email:'ada@example.invalid', name:'Ada '+payload}};
      if(path==='/teams') return [{id:'t1', name:'Ekipa '+payload}];
      if(path==='/projects') return [{id:'p1', name:'Objekt '+payload, objects:[{id:'o1', name:'Hiša '+payload}]}];
      if(path.startsWith('/workplan/month')) return {days:{[monday]:[{projectId:'p1', objectId:'o1', teamId:'t1', people:['ada@example.invalid'], note:payload, time:'08:00-16:00', status:'V teku'}]}};
      if(path==='/auth/logout' && (options.method||'GET')==='POST') return {ok:true};
      throw new Error('forbidden '+path);
    }
  };
  sandbox.window=sandbox;
  sandbox.location={reload(){}};
  sandbox.showLoggedOut=function(){
    loggedOut=true;
    sandbox.clearTvKioskTimers();
    sandbox.document.body.classList.remove('tv-kiosk-active');
  };
  vm.createContext(sandbox);
  vm.runInContext(slice(html, 'function isTvKioskUser', 'function renderProjects(){'), sandbox);
  assert.equal(sandbox.isTvKioskUser({tvOnly:true, roles:['zaposlen']}), true);
  assert.equal(sandbox.isTvKioskUser({tvOnly:true, roles:['TV']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV zaslon']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV ZASLON']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV zaslon', 'zaposlen']}), false);
  assert.equal(sandbox.isTvKioskUser({tvOnly:false, roles:['zaposlen']}), false);
  assert.equal(sandbox.isTvKioskUser({tvOnly:false, roles:['TV']}), false);
  await sandbox.loadBootstrapData();
  await sandbox.startSignedInApp();
  const urls=calls.map(call=>call.method+' '+call.url);
  assert.deepEqual(urls.filter(url=>url.startsWith('GET /auth/session')||url.startsWith('GET /users')||url.startsWith('GET /teams')||url.startsWith('GET /projects')||url.startsWith('GET /workplan/month')), urls);
  assert.equal(urls.some(url=>/\/leaves|\/jobs|\/reports|\/materials|\/catalog|\/finance|\/projects\/|\/presence|\/auth\/config/.test(url)), false);
  assert.equal(body.classList.contains('tv-kiosk-active'), true);
  assert.ok(intervals.some(item=>item.ms===300000 && !item.cleared));
  assert.ok(intervals.some(item=>item.ms===1000 && !item.cleared));
  const root=registry.tvKiosk;
  assert.equal(root.children[0].children[0].children[0].textContent, 'HOUSETECH OPS');
  assert.equal(registry.tvKioskWeek.textContent, 'Ta teden');
  assert.match(registry.tvKioskRefresh.textContent, /^Zadnja osvežitev: \d{2}:\d{2}$/);
  assert.equal(registry.tvKioskLogout.textContent, 'Odjava');
  const joined=registry.tvKioskBoard.innerHTML;
  assert.match(joined, /Objekt &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(joined, /Hiša &lt;img/);
  assert.match(joined, /Ekipa &lt;img/);
  assert.match(joined, /Ada &lt;img/);
  assert.match(joined, /08:00-16:00/);
  assert.match(joined, /V teku/);
  assert.doesNotMatch(joined, /<img src=x onerror=alert\(1\)>/);
  sandbox.localStorage.setItem('jwt','token');
  sandbox.localStorage.setItem('finance_token','finance-session');
  sandbox.localStorage.setItem('me','{"email":"tv@example.invalid"}');
  await sandbox.tvKioskLogout();
  assert.equal(loggedOut, true);
  assert.equal(sandbox.localStorage.getItem('jwt'), null);
  assert.equal(sandbox.localStorage.getItem('finance_token'), null);
  assert.equal(sandbox.localStorage.getItem('me'), null);
  assert.equal(calls.some(call=>call.method==='POST' && call.url==='/auth/logout'), true);
  assert.equal(sandbox.accessToken, null);
  assert.equal(sandbox.me, null);
  assert.equal(intervals.every(item=>item.cleared), true);
  assert.equal(body.classList.contains('tv-kiosk-active'), false);
});
