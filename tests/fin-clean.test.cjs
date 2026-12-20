const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');

function freePort(){return new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});}
async function boot(t, users){
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-clean-'));
  const secret='synthetic-fin-clean-secret-123456';
  const port=await freePort();
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify(users));
  fs.writeFileSync(path.join(data,'materials.json'),JSON.stringify([
    {id:'mat-a',name:'Kabel A',uom:'m',qty:4,lastFullQty:4,category:'MATERIAL'},
    {id:'mat-b',name:'Kabel B',uom:'m',qty:6,lastFullQty:6,category:'MATERIAL'}
  ]));
  fs.writeFileSync(path.join(data,'finance_catalog.json'),JSON.stringify({version:2,items:[
    {id:'cat-a',name:'Kabel A',kind:'MATERIAL',uom:'m',materialId:'mat-a',activePrice:1,vat:22,priceHistory:[{price:1,qty:4}]},
    {id:'cat-b',name:'Kabel B',kind:'MATERIAL',uom:'m',materialId:'mat-b',activePrice:2,vat:22,priceHistory:[{price:2,qty:6}]}
  ]}));
  fs.writeFileSync(path.join(data,'finance_docs.json'),JSON.stringify([
    {id:'issued',type:'invoice',status:'Izdano',no:'001/2026',date:'2026-11-01',customer:{name:'Testna stranka d.o.o.'},items:[{desc:'Kabel',qty:1,price:1,vat:22,refId:'cat-a',catalogId:'cat-a'}],totals:{net:1,vat:0.22,gross:1.22}},
    {id:'archived',type:'advance',status:'Arhivirano',no:'A001/2026',date:'2026-11-01',customer:{name:'Testna stranka d.o.o.'},items:[{desc:'Kabel',qty:1,price:1,vat:22,refId:'cat-a',catalogId:'cat-a'}],totals:{net:1,vat:0.22,gross:1.22}},
    {id:'draft',type:'invoice',status:'Osnutek',date:'2026-11-02',customer:{name:'Testna stranka d.o.o.'},items:[{desc:'Kabel',qty:2,price:1,vat:22,refId:'cat-a',catalogId:'cat-a'}]}
  ]));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);
    child.stdout.on('data',chunk=>{
      if(String(chunk).includes('Server running')){clearTimeout(timer);resolve({data,secret,port,logs});}
    });
    child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});
  });
}

async function api(port, secret, email, pathname, body){
  const token=jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const res=await fetch('http://127.0.0.1:'+port+pathname,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  return {status:res.status,data:await res.json()};
}

test('FIN-CLEAN only owners can approve, and cleanup preserves history',{timeout:90000},async t=>{
  const server=await boot(t,{
    'owner@example.invalid':{roles:['Owner']},
    'ceo@example.invalid':{roles:['CEO']},
    'books@example.invalid':{roles:['računovodja']},
    'admin@example.invalid':{roles:['Admin']},
    'worker@example.invalid':{roles:['zaposlen']}
  });
  const {data,secret,port}=server;
  const mapping=[{fromId:'cat-a',toId:'cat-b'}];
  for(const email of ['books@example.invalid','admin@example.invalid','worker@example.invalid']){
    for(const pathname of ['/finance/catalog/cleanup/preview','/finance/catalog/cleanup/approve','/finance/catalog/cleanup/apply','/finance/catalog/cleanup/rollback']){
      const denied=await api(port,secret,email,pathname,{mappings:mapping,planHash:'x',backupId:'x'});
      assert.equal(denied.status,403,email+' '+pathname+' '+JSON.stringify(denied.data));
    }
  }
  const traversal=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/rollback',{backupId:'../finance_catalog'});
  assert.equal(traversal.status,400);
  const catalogBefore=fs.readFileSync(path.join(data,'finance_catalog.json'));
  const materialsBefore=fs.readFileSync(path.join(data,'materials.json'));
  const docsBefore=fs.readFileSync(path.join(data,'finance_docs.json'));
  const preview=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/preview',{mappings:mapping});
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.equal(preview.data.deletes,0);
  assert.equal(preview.data.requiredApprovals,2);
  assert.equal(preview.data.preservedQuantities[0].historicalQty,10);
  assert.equal(preview.data.issuedUntouched,2);
  assert.equal(fs.readFileSync(path.join(data,'finance_catalog.json')).equals(catalogBefore),true);
  assert.equal(fs.readFileSync(path.join(data,'materials.json')).equals(materialsBefore),true);
  assert.equal(fs.readFileSync(path.join(data,'finance_docs.json')).equals(docsBefore),true);
  const hash=preview.data.planHash;
  const tooSoon=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/apply',{mappings:mapping,planHash:hash});
  assert.equal(tooSoon.status,403);
  const first=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:hash});
  assert.equal(first.status,200,JSON.stringify(first.data));
  assert.equal(first.data.ready,false);
  const again=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:hash});
  assert.equal(again.status,409);
  const one=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/apply',{mappings:mapping,planHash:hash});
  assert.equal(one.status,403);
  const tampered=await api(port,secret,'ceo@example.invalid','/finance/catalog/cleanup/approve',{mappings:[{fromId:'cat-b',toId:'cat-a'}],planHash:hash});
  assert.equal(tampered.status,409);
  const second=await api(port,secret,'ceo@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:hash});
  assert.equal(second.status,200,JSON.stringify(second.data));
  assert.equal(second.data.ready,true);
  const badApply=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/apply',{mappings:[{fromId:'cat-b',toId:'cat-a'}],planHash:hash});
  assert.equal(badApply.status,409);
  const applied=await api(port,secret,'ceo@example.invalid','/finance/catalog/cleanup/apply',{mappings:mapping,planHash:hash});
  assert.equal(applied.status,200,JSON.stringify(applied.data));
  const catalog=JSON.parse(fs.readFileSync(path.join(data,'finance_catalog.json'),'utf8'));
  const mats=JSON.parse(fs.readFileSync(path.join(data,'materials.json'),'utf8'));
  const docs=JSON.parse(fs.readFileSync(path.join(data,'finance_docs.json'),'utf8'));
  const source=catalog.items.find(item=>item.id==='cat-a');
  const target=catalog.items.find(item=>item.id==='cat-b');
  assert.ok(source);
  assert.equal(source.historicalQty,4);
  assert.equal(source.mappedTo,'cat-b');
  assert.equal(target.historicalQty,10);
  assert.equal(target.mappedFrom[0].id,'cat-a');
  assert.equal(mats.find(row=>row.id==='mat-b').qty,10);
  assert.equal(mats.find(row=>row.id==='mat-a').historicalQty,4);
  assert.equal(docs.find(row=>row.id==='issued').items[0].catalogId,'cat-a');
  assert.equal(docs.find(row=>row.id==='archived').items[0].refId,'cat-a');
  assert.equal(docs.find(row=>row.id==='draft').items[0].catalogId,'cat-b');
  const backupFile=path.join(data,'finance-catalog-backups',applied.data.backupId+'.json');
  const backupCopy=fs.readFileSync(backupFile,'utf8');
  const stripped=JSON.parse(backupCopy);
  delete stripped.digest;
  fs.writeFileSync(backupFile,JSON.stringify(stripped));
  const missingDigest=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/rollback',{backupId:applied.data.backupId});
  assert.equal(missingDigest.status,409);
  fs.writeFileSync(backupFile,backupCopy);
  const restored=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/rollback',{backupId:applied.data.backupId});
  assert.equal(restored.status,200,JSON.stringify(restored.data));
  assert.equal(fs.readFileSync(path.join(data,'finance_catalog.json')).equals(catalogBefore),true);
  assert.equal(fs.readFileSync(path.join(data,'materials.json')).equals(materialsBefore),true);
  assert.equal(fs.readFileSync(path.join(data,'finance_docs.json')).equals(docsBefore),true);
});

test('FIN-CLEAN one owner can approve the cleanup alone',{timeout:90000},async t=>{
  const {secret,port}=await boot(t,{'owner@example.invalid':{roles:['Owner']}});
  const mapping=[{fromId:'cat-a',toId:'cat-b'}];
  const preview=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/preview',{mappings:mapping});
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.equal(preview.data.requiredApprovals,1);
  const approved=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:preview.data.planHash});
  assert.equal(approved.data.ready,true);
  const applied=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/apply',{mappings:mapping,planHash:preview.data.planHash});
  assert.equal(applied.status,200,JSON.stringify(applied.data));
});

test('FIN-CLEAN a demoted approver no longer counts toward the owner quorum',{timeout:90000},async t=>{
  const {secret,port}=await boot(t,{
    'owner@example.invalid':{roles:['Owner']},
    'ceo@example.invalid':{roles:['CEO'],name:'Ceo'},
    'second@example.invalid':{roles:['CEO'],name:'Second'}
  });
  const mapping=[{fromId:'cat-a',toId:'cat-b'}];
  const preview=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/preview',{mappings:mapping});
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.equal(preview.data.requiredApprovals,2);
  const ownerToken=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const approved=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:preview.data.planHash});
  const second=await api(port,secret,'ceo@example.invalid','/finance/catalog/cleanup/approve',{mappings:mapping,planHash:preview.data.planHash});
  assert.equal(approved.status,200);
  assert.equal(second.data.ready,true);
  const demote=await fetch('http://127.0.0.1:'+port+'/users/'+encodeURIComponent('ceo@example.invalid'),{method:'PATCH',headers:{Authorization:'Bearer '+ownerToken,'Content-Type':'application/json'},body:JSON.stringify({roles:['zaposlen']})});
  assert.equal(demote.status,200,JSON.stringify(await demote.clone().json()));
  const blocked=await api(port,secret,'owner@example.invalid','/finance/catalog/cleanup/apply',{mappings:mapping,planHash:preview.data.planHash});
  assert.equal(blocked.status,403,JSON.stringify(blocked.data));
});

test('FIN-CLEAN cleanup controls stay on textContent',()=>{
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const block=finance.slice(finance.indexOf('function bindCatalogCleanup'),finance.indexOf('async function init'));
  assert.match(block,/textContent/);
  assert.equal(block.includes('innerHTML'),false);
  assert.match(html,/id="catalogCleanup"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
});

test('FIN-CLEAN stale review, inactive source and post-merge edits cannot be overwritten',()=>{
 const clean=require('../server/finance-catalog-clean'),users={owner:{roles:['Owner']}},store=clean.emptyStore();
 const mappings=[{fromId:'a',toId:'b'}];
 const catalog={items:['a','b'].map(id=>({id,name:'Kabel',materialId:id,uom:'m',kind:'MATERIAL'}))};
 const base={catalog,materials:[{id:'a',qty:5},{id:'b',qty:2}],docs:[],mappings,users};
 const hash=clean.preview(base).planHash;
 assert.ok(clean.approve(store,users,'owner',mappings,hash,catalog,base).ok);
 assert.equal(clean.apply(store,{...base,docs:[{id:'new'}]},users,'owner',mappings,hash).status,409);
 assert.equal(clean.apply(store,{...base,materials:[]},users,'owner',mappings,hash).status,409);
 const next=clean.apply(store,{...base,catalogText:JSON.stringify(catalog),materialsText:JSON.stringify(base.materials),docsText:'[]'},users,'owner',mappings,hash);
 assert.equal(next.materials[1].qty,7);
 assert.equal(clean.preview({...next,mappings,users}).canApply,false);
 assert.equal(clean.rollback(store,users,'owner',next.backup,{...next,docs:[{id:'new'}]}).status,409);
 assert.equal(clean.rollback(store,users,'owner',next.backup,next).ok,true);
 assert.equal(clean.rollback(store,users,'owner',next.backup,next).status,409);
});
