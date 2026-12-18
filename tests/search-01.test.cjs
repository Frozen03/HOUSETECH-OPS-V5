const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const search=require('../server/finance-search');
const root=path.resolve(__dirname,'..');

function doc(extra){return {id:extra.id,type:extra.type||'invoice',status:extra.status||'Osnutek',date:extra.date||'2026-05-04',no:extra.no||'',title:extra.title||'',customer:{name:extra.partner||'Stranka Test',vatId:'SI12345678',address:'Testna 1'},project:'Projekt Test 1',site:extra.site||'Objekt Sever',items:extra.items||[],totals:extra.totals||{net:0,gross:0},notes:extra.notes||'',extractedText:extra.extractedText||'',pdfText:extra.pdfText||''};}

test('SEARCH-01 finds Ajax cameras, folded text, amounts and ignores regex noise',()=>{
  search.rebuild([
    doc({id:'cam-bullet',no:'R-1',title:'Ponudba',items:[{desc:'Ajax BulletCam',sku:'BC-100',description:'Zunanja kamera'}],notes:'Bela opomba',totals:{net:1000,gross:1250}}),
    doc({id:'cam-dome',no:'R-2',type:'offer',items:[{name:'Ajax DomeCam',code:'DC-7'}],site:'Objekt Sever'}),
    doc({id:'pred',type:'proforma',title:'Predračun za kabel',date:'2026-06-01',status:'Izdano',partner:'Stranka Test',pdfText:'Izvleček PDF vodnik',totals:{gross:80}}),
    doc({id:'old',type:'credit',date:'2026-01-01',status:'Osnutek',notes:'star dobropis'})
  ]);
  const cameras=search.search('Ajax kamera');
  assert.equal(cameras.total,2);
  const ids=cameras.results.map(row=>row.id).sort();
  assert.deepEqual(ids,['cam-bullet','cam-dome']);
  for(const row of cameras.results){
    assert.match(row.snippet,/BulletCam|DomeCam/);
    assert.match(row.link,/^#doc=/);
    assert.equal(row.snippet.includes('<'),false);
  }
  assert.equal(search.search('kamrea').results.some(row=>row.id==='cam-bullet'),true);
  assert.equal(search.search('BulleCam').results.some(row=>row.id==='cam-bullet'),true);
  assert.equal(search.search('predracun').results.some(row=>row.id==='pred'),true);
  assert.equal(search.search('BC-100').results.some(row=>row.id==='cam-bullet'),true);
  assert.equal(search.search('Stranka Test').results.some(row=>row.id==='pred'),true);
  assert.equal(search.search('Objekt Sever').results.some(row=>row.id==='cam-dome'),true);
  assert.equal(search.search('1.250,00').results.some(row=>row.id==='cam-bullet'),true);
  assert.equal(search.search('1250').results.some(row=>row.id==='cam-bullet'),true);
  assert.equal(search.search('Izvleček').results.some(row=>row.id==='pred'),true);
  assert.equal(search.search('vodnik').results.some(row=>row.id==='pred'),true);
  const filtered=search.search('Ajax',{type:'offer',status:'Osnutek',dateFrom:'2026-05-01',dateTo:'2026-05-31'});
  assert.deepEqual(filtered.results.map(row=>row.id),['cam-dome']);
  assert.equal(search.search('.*+?()[]').total,0);
  assert.throws(()=>search.search(''),/Vpiši/);
  assert.throws(()=>search.search('a'.repeat(81)),/predolg/);
  const ui=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const block=ui.slice(ui.indexOf('function renderFinanceSearchResults'), ui.indexOf("addEventListener('input'", ui.indexOf('financeSearch')));
  assert.equal(block.includes('innerHTML'),false);
  assert.match(block,/textContent/);
  assert.match(html,/Išči dokumente/);
  assert.match(html,/id="financeSearch"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.match(fs.readFileSync(path.join(root,'server/server.js'),'utf8'),/app\.put\("\/finance\/docs"/);
});

test('SEARCH-01 refreshes the index on save and delete and enforces access first',{timeout:90000},async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'search01-'));
  const secret='synthetic-search01-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const assigned=listener.address().port;listener.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']},'delavec.a@example.invalid':{roles:['zaposlen']},'tv@example.invalid':{roles:['TV zaslon']}}));
  fs.writeFileSync(path.join(data,'projects.json'),'[]');
  fs.writeFileSync(path.join(data,'jobs.json'),'[]');
  fs.writeFileSync(path.join(data,'finance_settings.json'),JSON.stringify({companyName:'Testno podjetje d.o.o.'}));
  const issued={id:'issued-doc',type:'invoice',status:'Izdano',no:'1/2026',date:'2026-05-04',customer:{name:'Stranka Test'},items:[{desc:'IZDAN-SEARCH-01'}],totals:{net:10,gross:12.2,vat:2.2}};
  const archived={id:'archived-doc',type:'invoice',status:'Osnutek',no:'',date:'2026-05-04',archived:true,pdfArchive:{status:'archived'},customer:{name:'Stranka Test'},items:[{desc:'ARHIV-SEARCH-01'}],totals:{gross:5}};
  fs.writeFileSync(path.join(data,'finance_docs.json'),JSON.stringify([issued,archived]));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk;});
  child.stderr.on('data',chunk=>{logs+=chunk;});
  try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
    const token=email=>jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    async function call(email,url,body,method){
      const headers={};
      if(body!==undefined) headers['Content-Type']='application/json';
      if(email) headers.Authorization='Bearer '+token(email);
      const response=await fetch('http://127.0.0.1:'+port+url,{method:method||'GET',headers,body:body===undefined?undefined:JSON.stringify(body)});
      const text=await response.text();
      let payload;try{payload=JSON.parse(text);}catch{payload=text;}
      return {status:response.status,data:payload};
    }
    const bullet={id:'cam-bullet',type:'invoice',status:'Osnutek',date:'2026-05-04',no:'',customer:{name:'Stranka Test'},project:'Projekt Test 1',site:'Objekt Sever',items:[{desc:'Ajax BulletCam',sku:'BC-100'}],totals:{net:1000,gross:1250},notes:'Bela opomba',extractedText:''};
    const dome={id:'cam-dome',type:'offer',status:'Osnutek',date:'2026-05-04',no:'',customer:{name:'Stranka Test'},items:[{name:'Ajax DomeCam'}],totals:{gross:10}};
    assert.equal((await call('','/finance/search?q=Ajax')).status,401);
    assert.equal((await call('tv@example.invalid','/finance/search?q=Ajax+kamera')).status,403);
    assert.equal((await call('delavec.a@example.invalid','/finance/search?q=Ajax+kamera')).status,403);
    const created=await call('owner@example.invalid','/finance/docs',[bullet,dome,issued,archived],'PUT');
    assert.equal(created.status,200,JSON.stringify(created.data));
    const found=await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('Ajax kamera'));
    assert.equal(found.status,200,JSON.stringify(found.data));
    assert.equal(found.data.total,2);
    assert.equal(found.data.results.every(row=>row.snippet&&row.link.startsWith('#doc=')),true);
    const onlyOffer=await call('owner@example.invalid','/finance/search?q=Ajax&type=offer&status=Osnutek&dateFrom=2026-05-01&dateTo=2026-05-31');
    assert.deepEqual(onlyOffer.data.results.map(row=>row.id),['cam-dome']);
    bullet.items=[{desc:'Navaden senzor',sku:'BC-100'}];
    const edited=await call('owner@example.invalid','/finance/docs',[bullet,dome,issued,archived],'PUT');
    assert.equal(edited.status,200,JSON.stringify(edited.data));
    const afterEdit=await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('Ajax kamera'));
    assert.deepEqual(afterEdit.data.results.map(row=>row.id),['cam-dome']);
    assert.equal((await call('owner@example.invalid','/finance/search?q=senzor')).data.results.some(row=>row.id==='cam-bullet'),true);
    const removed=await call('owner@example.invalid','/finance/docs/cam-dome',undefined,'DELETE');
    assert.equal(removed.status,200,JSON.stringify(removed.data));
    const afterDelete=await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('DomeCam'));
    assert.equal(afterDelete.data.total,0);
    const keepIssued=await call('owner@example.invalid','/finance/docs/issued-doc',undefined,'DELETE');
    assert.equal(keepIssued.status,409);
    const keepArchived=await call('owner@example.invalid','/finance/docs/archived-doc',undefined,'DELETE');
    assert.equal(keepArchived.status,409);
    const docs=await call('owner@example.invalid','/finance/docs');
    assert.equal(docs.data.some(row=>row.id==='issued-doc'),true);
    assert.equal(docs.data.some(row=>row.id==='archived-doc'),true);
    assert.equal((await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('IZDAN-SEARCH-01'))).data.results.some(row=>row.id==='issued-doc'),true);
    assert.equal((await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('ARHIV-SEARCH-01'))).data.results.some(row=>row.id==='archived-doc'),true);
    assert.equal((await call('owner@example.invalid','/finance/search?q=')).status,400);
    assert.equal((await call('owner@example.invalid','/finance/search?q='+encodeURIComponent('.*+?()[]'))).status,200);
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(data,{recursive:true,force:true});
  }
});
