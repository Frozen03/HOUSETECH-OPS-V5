const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const QRCode=require('qrcode');
const {buildUpnQr,si00Reference,encodeIso88592}=require('../server/upn-qr');
const root=path.resolve(__dirname,'..');
const IBAN='SI59191000000000000';
const SAMPLE={
  amount:123.45,
  payerName:'Janez Novak',
  payerAddress:'Cesta 1',
  payerCity:'1000 Ljubljana',
  payeeIban:IBAN,
  payeeName:'HOUSETECH',
  payeeAddress:'Zelezna 1',
  payeeCity:'2000 Maribor',
  reference:'SI00 1-2026',
  purposeCode:'OTHR',
  purpose:'Placilni nalog',
  dueDate:'2026-12-05'
};
const SAMPLE_PAYLOAD='UPNQR\n\n\n\n\nJanez Novak\nCesta 1\n1000 Ljubljana\n00000012345\n\n\nOTHR\nPlacilni nalog\n05.12.2026\nSI59191000000000000\nSI001-2026\nHOUSETECH\nZelezna 1\n2000 Maribor\n154\n';

function rejectionCode(promise){
  return promise.then(()=>{throw new Error('expected rejection');},error=>error.code);
}

test('UPN QR payload follows the ZBS field order, padding, and length total',async()=>{
  const qr=await buildUpnQr(SAMPLE);
  assert.equal(qr.payload,SAMPLE_PAYLOAD);
  assert.ok(qr.payload.length<=411);
  assert.equal(qr.payload.endsWith('\n'),true);
  const lines=qr.payload.split('\n');
  assert.equal(lines.length,21);
  assert.equal(lines[0],'UPNQR');
  assert.deepEqual(lines.slice(1,5),['','','','']);
  assert.equal(lines[8],'00000012345');
  assert.equal(lines[11],'OTHR');
  assert.equal(lines[13],'05.12.2026');
  assert.equal(lines[14],IBAN);
  assert.equal(lines[15],'SI001-2026');
  assert.equal(lines[19],'154');
  assert.equal(lines[20],'');
  const counted=lines.slice(0,19).join('\n')+'\n';
  assert.equal(encodeIso88592(counted).length,154);
});

test('ISO-8859-2 encodes Slovenian characters and the QR uses ECI 000004',async()=>{
  assert.deepEqual([...encodeIso88592('čšžČŠŽĆĐ')],[0xE8,0xB9,0xBE,0xC8,0xA9,0xAE,0xC6,0xD0]);
  const qr=await buildUpnQr({...SAMPLE,payerName:'čšžČŠŽ'});
  assert.equal(qr.payload.split('\n')[5],'čšžČŠŽ');
  const encoded=encodeIso88592(qr.payload);
  const at=encoded.indexOf(0xE8);
  assert.deepEqual([...encoded.subarray(at,at+6)],[0xE8,0xB9,0xBE,0xC8,0xA9,0xAE]);
  const body=qr.payload.slice(0,-4);
  assert.equal(Number(qr.payload.slice(-4,-1)),encodeIso88592(body).length);
  const segments=[{mode:'eci',assignment:4},{data:encoded,mode:'byte'}];
  const options={errorCorrectionLevel:'M',version:15,margin:4};
  assert.equal(await QRCode.toDataURL(segments,options),qr.pngDataUrl);
  assert.equal(await QRCode.toString(segments,{...options,type:'svg'}),qr.svg);
  const symbol=QRCode.create(segments,options);
  assert.equal(symbol.version,15);
  assert.equal(symbol.errorCorrectionLevel.bit,0);
  assert.equal(symbol.segments[0].mode.bit,0b0111);
  assert.equal(symbol.segments[1].data[at],0xE8);
});

test('text fields drop control characters and truncate to the UPN limits',async()=>{
  const qr=await buildUpnQr({
    ...SAMPLE,
    payerName:'  Janez\r\n\0 Novak\t ',
    payerAddress:'€Cesta 1',
    payerCity:'X'.repeat(40),
    purpose:'Y'.repeat(50)+'\nZ',
    payeeName:'Ž'.repeat(40)
  });
  const lines=qr.payload.split('\n');
  assert.equal(lines[5],'Janez Novak');
  assert.equal(lines[6],'Cesta 1');
  assert.equal(lines[7],'X'.repeat(33));
  assert.equal(lines[12],'Y'.repeat(42));
  assert.equal(lines[16],'Ž'.repeat(33));
  assert.equal(qr.payload.includes('\r'),false);
  assert.equal(qr.payload.includes('\0'),false);
});

test('amount, IBAN, reference, purpose code, and due date are rejected with codes',async()=>{
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,amount:-0.01})),'INVALID_AMOUNT');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,amount:1000000000})),'INVALID_AMOUNT');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,amount:Number.NaN})),'INVALID_AMOUNT');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,amount:Number.POSITIVE_INFINITY})),'INVALID_AMOUNT');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,amount:'123.45'})),'INVALID_AMOUNT');
  assert.equal((await buildUpnQr({...SAMPLE,amount:0})).payload.split('\n')[8],'00000000000');
  assert.equal((await buildUpnQr({...SAMPLE,amount:999999999.99})).payload.split('\n')[8],'99999999999');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,payeeIban:'SI56000000000000000'})),'INVALID_IBAN');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,payeeIban:'DE89370400440532013000'})),'INVALID_IBAN');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,payeeIban:'SI59191'})),'INVALID_IBAN');
  const spaced=await buildUpnQr({...SAMPLE,payeeIban:'SI59 1910 0000 0000 000'});
  assert.equal(spaced.payload.split('\n')[14],IBAN);
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'NOT-A-REF'})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'SI77 1'})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'SI00'})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'SI12 15'})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'SI99 1'})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'SI00 '+'1'.repeat(30)})),'INVALID_REFERENCE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,reference:'RF00SBO2010'})),'INVALID_REFERENCE');
  assert.equal((await buildUpnQr({...SAMPLE,reference:'SI12 19'})).payload.split('\n')[15],'SI1219');
  assert.equal((await buildUpnQr({...SAMPLE,reference:'RF45SBO2010'})).payload.split('\n')[15],'RF45SBO2010');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,purposeCode:'OT'})),'INVALID_PURPOSE_CODE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,purposeCode:'COST1'})),'INVALID_PURPOSE_CODE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,purposeCode:'C0ST'})),'INVALID_PURPOSE_CODE');
  assert.equal((await buildUpnQr({...SAMPLE,purposeCode:'cost'})).payload.split('\n')[11],'COST');
  assert.equal((await buildUpnQr({...SAMPLE,purposeCode:''})).payload.split('\n')[11],'OTHR');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,dueDate:'2026-02-31'})),'INVALID_DUE_DATE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,dueDate:'05.12.2026'})),'INVALID_DUE_DATE');
  assert.equal(await rejectionCode(buildUpnQr({...SAMPLE,dueDate:'2026-13-01'})),'INVALID_DUE_DATE');
  const open=await buildUpnQr({...SAMPLE,dueDate:''});
  assert.equal(open.payload.split('\n')[13],'');
});

test('si00Reference follows B1 invoice numbers',()=>{
  assert.equal(si00Reference({type:'invoice',status:'Izdano',no:'001/2026'}),'SI00 1-2026');
  assert.equal(si00Reference({type:'invoice',status:'Izdano',no:'1/2026'}),'SI00 1-2026');
  assert.equal(si00Reference({type:'advance',status:'Izdano',no:'A001/2026'}),'SI00 1-2026-2');
  assert.equal(si00Reference({type:'advance',no:'A012/2026'}),'SI00 12-2026-2');
  assert.equal(si00Reference({type:'invoice',status:'Osnutek',no:''}),null);
  assert.equal(si00Reference({type:'invoice',status:'Osnutek',no:'001/2026'}),null);
  assert.equal(si00Reference({type:'proforma',status:'Izdano',no:'P001/2026'}),null);
  assert.equal(si00Reference({type:'invoice',no:''}),null);
});

test('png and svg are produced from the same UPN segments',async()=>{
  const qr=await buildUpnQr(SAMPLE);
  assert.equal(qr.pngDataUrl.startsWith('data:image/png;base64,'),true);
  assert.equal(qr.svg.includes('<svg'),true);
  assert.equal(qr.svg.includes('viewBox="0 0 85 85"'),true);
});

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
function issued(id,extra){return {id,type:'invoice',status:'Izdano',no:'001/2026',date:'2026-03-01',dueDate:'2026-03-15',customer:{name:'Janez Novak',address:'Cesta 1',post:'1000 Ljubljana'},items:[],totals:{net:100,vat:22,gross:122},...extra};}
async function boot(t,files){
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'upn-qr-')),secret='synthetic-upn-qr-secret-1234567890',port=await freePort();
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({
    'owner@example.invalid':{roles:['Owner']},
    'admin@example.invalid':{roles:['Admin']},
    'worker@example.invalid':{name:'Worker',roles:['zaposlen']}
  }));
  fs.writeFileSync(path.join(data,'projects.json'),'[]');
  for(const [name,value] of Object.entries(files)) fs.writeFileSync(path.join(data,name),JSON.stringify(value));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
  function token(email){return jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});}
  async function call(email,url){
    const response=await fetch('http://127.0.0.1:'+port+url,{headers:{Authorization:'Bearer '+token(email)}});
    const body=Buffer.from(await response.arrayBuffer());
    return {status:response.status,headers:response.headers,body,text:body.toString('utf8')};
  }
  return {data,call};
}

test('UPN SVG route checks finance access before lookup',{timeout:90000},async t=>{
  const docs=[issued('inv'),issued('draft',{status:'Osnutek',no:''})];
  const {data,call}=await boot(t,{
    'finance_docs.json':docs,
    'finance_settings.json':{companyName:'HOUSETECH',address:'Zelezna 1',post:'2000 Maribor',iban:'SI59 1910 0000 0000 000'}
  });
  const before=fs.readFileSync(path.join(data,'finance_docs.json'));
  for(const email of ['admin@example.invalid','worker@example.invalid']){
    for(const id of ['missing-doc','inv']){
      const denied=await call(email,'/finance/docs/'+id+'/upn-qr.svg');
      assert.equal(denied.status,403,email+' '+id+' '+denied.text);
      assert.equal(JSON.parse(denied.text).error,'FINANCE_ACCESS_DENIED');
    }
  }
  const missing=await call('owner@example.invalid','/finance/docs/missing-doc/upn-qr.svg');
  assert.equal(missing.status,404);
  const draft=await call('owner@example.invalid','/finance/docs/draft/upn-qr.svg');
  assert.equal(draft.status,400);
  assert.equal(JSON.parse(draft.text).error,'DRAFT');
  const svg=await call('owner@example.invalid','/finance/docs/inv/upn-qr.svg');
  assert.equal(svg.status,200,svg.text);
  assert.match(svg.headers.get('content-type')||'',/image\/svg\+xml/);
  assert.equal(svg.headers.get('x-content-type-options'),'nosniff');
  assert.match(svg.headers.get('cache-control')||'',/no-store/);
  assert.equal(svg.text.includes('<svg'),true);
  assert.equal(fs.readFileSync(path.join(data,'finance_docs.json')).equals(before),true);
});

test('UPN SVG route rejects a company account without an IBAN',{timeout:90000},async t=>{
  const {call}=await boot(t,{
    'finance_docs.json':[issued('inv')],
    'finance_settings.json':{companyName:'HOUSETECH',address:'Zelezna 1',post:'2000 Maribor'}
  });
  const response=await call('owner@example.invalid','/finance/docs/inv/upn-qr.svg');
  assert.equal(response.status,400,response.text);
  assert.equal(JSON.parse(response.text).error,'MISSING_IBAN');
});
