const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),express=require('express');
const AdmZip=require('adm-zip');
const policy=require('../server/upload-policy.cjs');

const serverName=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function zip(entries){
  const archive=new AdmZip();
  for(const [name,body] of Object.entries(entries))archive.addFile(name,Buffer.from(body));
  return archive.toBuffer();
}
function heic(brand){
  const buf=Buffer.alloc(12);
  buf.writeUInt32BE(12,0);buf.write('ftyp',4);buf.write(brand,8);
  return buf;
}
const samples={
  pdf:{name:'racun.pdf',bytes:Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')},
  png:{name:'photo.png',bytes:Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00])},
  jpg:{name:'photo.jpg',bytes:Buffer.from([0xFF,0xD8,0xFF,0xE0,0x00,0x10,0x4A,0x46,0x49,0x46])},
  jpeg:{name:'photo.jpeg',bytes:Buffer.from([0xFF,0xD8,0xFF,0xE1,0x00,0x10])},
  webp:{name:'photo.webp',bytes:Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBP')])},
  heic:{name:'photo.heic',bytes:heic('heic')},
  xlsx:{name:'knjiga.xlsx',bytes:zip({'[Content_Types].xml':'<Types/>','xl/workbook.xml':'<workbook/>'})},
  xls:{name:'knjiga.xls',bytes:Buffer.from([0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1])},
  csv:{name:'stranke.csv',bytes:Buffer.from('naziv,kolicina\nKabel,1\n')},
  dwg:{name:'nacrt.dwg',bytes:Buffer.from('AC1027\n')},
  dxf:{name:'nacrt.dxf',bytes:Buffer.from('0\nSECTION\n2\nHEADER\n')}
};

function uploaded(sample,originalname=sample.name){return {originalname,buffer:sample.bytes};}
test('magic bytes accept only the allowed types and the stored extension comes from the type',()=>{
  assert.equal(policy.checkUpload(uploaded(samples.pdf)).ext,'.pdf');
  assert.equal(policy.checkUpload(uploaded(samples.png)).ext,'.png');
  assert.equal(policy.checkUpload(uploaded(samples.jpg,'Photo.JPG')).ext,'.jpg');
  assert.equal(policy.checkUpload(uploaded(samples.jpeg)).ext,'.jpg');
  assert.equal(policy.checkUpload(uploaded(samples.webp)).ext,'.webp');
  for(const brand of ['heic','heix','mif1','msf1'])assert.equal(policy.checkUpload({originalname:'a.heic',buffer:heic(brand)}).ext,'.heic');
  assert.equal(policy.checkUpload(uploaded(samples.xlsx)).ext,'.xlsx');
  assert.equal(policy.checkUpload(uploaded(samples.xls)).ext,'.xls');
  assert.equal(policy.checkUpload(uploaded(samples.csv)).ext,'.csv');
  assert.equal(policy.checkUpload(uploaded(samples.dwg,'NACRT.DWG')).ext,'.dwg');
  assert.equal(policy.checkUpload({originalname:'nacrt.dxf',buffer:Buffer.from('  0\r\nSECTION\n')}).ext,'.dxf');
  assert.equal(policy.checkUpload(uploaded(samples.pdf)).ok,true);
});

test('renamed macro workbook, html disguised as pdf, and other rejected names are denied',()=>{
  const xlsm=zip({'xl/workbook.xml':'<workbook/>','xl/vbaProject.bin':'macro'});
  assert.equal(policy.checkUpload({originalname:'knjiga.xlsx',buffer:xlsm}).ok,false);
  assert.equal(policy.checkUpload({originalname:'knjiga.xlsm',buffer:samples.xlsx.bytes}).ok,false);
  const html=Buffer.from('<html><img src=x onerror=alert(1)></html>');
  assert.equal(policy.checkUpload({originalname:'racun.pdf',buffer:html}).error,'UPLOAD_TYPE_DENIED');
  for(const name of ['page.html','page.svg','app.js','page.xhtml','app.mjs','readme','archive.zip','clip.webm']){
    assert.equal(policy.checkUpload({originalname:name,buffer:Buffer.from('not a real file')}).ok,false,name);
  }
  assert.equal(policy.checkUpload({originalname:'photo.png',buffer:samples.jpg.bytes}).ok,false);
});

function listen(app){
  return new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve(server));});
}
async function post(url,files,field='file'){
  const body=new FormData();
  for(const file of files)body.append(field,new File([file.bytes],file.name),file.name);
  const res=await fetch(url,{method:'POST',body});
  const json=await res.json().catch(()=>({}));
  return {status:res.status,json};
}

test('upload routes keep allowed files under a server-chosen name and delete rejected files',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-upload-policy-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const app=express();
  const upload=policy.createUploader((req,file,cb)=>cb(null,dir));
  app.post('/upload',upload.array('file',10),(req,res)=>res.json({files:(req.files||[]).map(file=>({filename:file.filename,exists:fs.existsSync(file.path)}))}));
  const server=await listen(app);
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const saved=await post(base+'/upload',[samples.pdf,samples.jpeg]);
  assert.equal(saved.status,200);
  assert.equal(saved.json.files.length,2);
  assert.match(saved.json.files[0].filename,new RegExp('^'+serverName.source+'\\.pdf$','i'));
  assert.match(saved.json.files[1].filename,new RegExp('^'+serverName.source+'\\.jpg$','i'));
  assert.equal(saved.json.files[0].exists,true);
  assert.notEqual(saved.json.files[0].filename,'racun.pdf');
  assert.equal(fs.readFileSync(path.join(dir,saved.json.files[0].filename)).subarray(0,4).toString(),'%PDF');

  const html=await post(base+'/upload',[{name:'racun.pdf',bytes:Buffer.from('<html><script>alert(1)</script></html>')}]);
  assert.equal(html.status,415);
  assert.deepEqual(html.json,{error:'UPLOAD_TYPE_DENIED'});
  const xlsm=await post(base+'/upload',[{name:'knjiga.xlsx',bytes:zip({'xl/workbook.xml':'<workbook/>','xl/vbaProject.bin':'macro'})}]);
  assert.equal(xlsm.status,415);
  assert.deepEqual(xlsm.json,{error:'UPLOAD_TYPE_DENIED'});
  const bare=await post(base+'/upload',[{name:'page.html',bytes:Buffer.from('<html></html>')}]);
  assert.equal(bare.status,415);
  assert.deepEqual(fs.readdirSync(dir).sort(),saved.json.files.map(file=>file.filename).sort());

  const oversized=await post(base+'/upload',[{name:'big.pdf',bytes:Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(policy.MAX_FILE_BYTES)])}]);
  assert.equal(oversized.status,413);
  assert.deepEqual(oversized.json,{error:'UPLOAD_TOO_LARGE'});
  const many=await post(base+'/upload',Array.from({length:11},(_,i)=>({name:'row-'+i+'.csv',bytes:Buffer.from('a,b\n1,2\n')})));
  assert.equal(many.status,413);
  assert.deepEqual(many.json,{error:'UPLOAD_TOO_LARGE'});
  assert.deepEqual(fs.readdirSync(dir).sort(),saved.json.files.map(file=>file.filename).sort());
});

test('static uploads download everything except jpg, png, webp and pdf',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-upload-static-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['a.jpg','a.jpeg','a.png','a.webp','a.pdf','a.heic','a.csv','a.html','a.xlsx'])fs.writeFileSync(path.join(dir,name),'x');
  const app=express();
  app.use('/uploads',(req,res,next)=>{policy.applyDownloadHeaders(res,req.path);next();},express.static(dir));
  const server=await listen(app);
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/uploads/';
  for(const name of ['a.jpg','a.jpeg','a.png','a.webp','a.pdf']){
    const res=await fetch(base+name);
    assert.equal(res.status,200,name);
    assert.equal(res.headers.get('content-disposition'),null,name);
    assert.equal(res.headers.get('x-content-type-options'),null,name);
  }
  for(const name of ['a.heic','a.csv','a.html','a.xlsx']){
    const res=await fetch(base+name);
    assert.equal(res.status,200,name);
    assert.equal(res.headers.get('content-disposition'),'attachment',name);
    assert.equal(res.headers.get('x-content-type-options'),'nosniff',name);
  }
});
