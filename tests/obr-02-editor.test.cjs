const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const {compile,snapshot,isLocked}=require('../server/settlement-editor');
const root=path.resolve(__dirname,'..');

function freeze(value){
  if(!value||typeof value!=='object'||Object.isFrozen(value)) return value;
  Object.freeze(value);
  for(const child of Object.values(value)) freeze(child);
  return value;
}
const period={periodFrom:'2026-05-01',periodTo:'2026-05-31'};
function sample(mode){
  return {mode,...period,people:[{name:'Delavec A'}],projects:[{id:'proj-test-1',name:'Projekt Test 1'}],sites:[{id:'obj-test-1',name:'Objekt Test 1',projectId:'proj-test-1'}],
    hours:[{id:'ure-1',sourceJobId:'job-test-1',person:'Delavec A',hours:4,purchaseUnit:10,saleUnit:25,description:'Montaža test',purchaseTotal:1,saleTotal:2}],
    materials:[{description:'Kabel test',qty:3,uom:'m',purchaseUnit:2,saleUnit:6,purchaseTotal:999,saleTotal:1}],
    additions:[{kind:'dodatek',person:'Delavec A',description:'Malica',amount:5},{kind:'odbitek',person:'Delavec A',description:'Avans',amount:1}],
    fixedPayments:[{person:'Delavec A',description:'Fiksno mesečno plačilo',amount:100}],
    notes:'Testno podjetje d.o.o.'};
}
const job=freeze({id:'job-test-1',projectId:'proj-test-1',projectName:'Projekt Test 1',objectId:'obj-test-1',objectName:'Objekt Test 1',email:'delavec.a@example.invalid',employee:'Delavec A',hours:4,ts:Date.parse('2026-05-04T08:00:00Z'),dateISO:'2026-05-04',activity:'Montaža test',purchaseRate:10,saleRate:25,price:99,materials:[{name:'Kabel test',qty:3,uom:'m',price:50,purchasePrice:2,salePrice:6}]});

test('OBR-02 all four modes keep purchase and sale prices apart',()=>{
  for(const mode of ['people','project','site','custom','ljudi','projekti','objekti','po meri']){
    const doc=compile(sample(mode));
    assert.equal(doc.periodFrom,'2026-05-01');
    assert.equal(doc.periodTo,'2026-05-31');
    assert.equal(doc.hours[0].purchaseUnit,10);
    assert.equal(doc.hours[0].saleUnit,25);
    assert.equal(doc.hours[0].purchaseTotal,40);
    assert.equal(doc.hours[0].saleTotal,100);
    assert.equal(doc.materials[0].purchaseTotal,6);
    assert.equal(doc.materials[0].saleTotal,18);
    assert.equal(doc.totals.purchaseTotal,46);
    assert.equal(doc.totals.saleTotal,118);
    assert.equal(doc.totals.margin,72);
    assert.equal(doc.totals.additions,4);
    assert.equal(doc.totals.fixedPayments,100);
    assert.equal(doc.notes,'Testno podjetje d.o.o.');
    assert.equal(doc.people[0].name,'Delavec A');
    assert.equal(doc.projects[0].name,'Projekt Test 1');
    assert.equal(doc.sites[0].name,'Objekt Test 1');
  }
  assert.equal(compile(sample('people')).mode,'people');
  assert.equal(compile(sample('projekti')).mode,'project');
  assert.equal(compile(sample('objekti')).mode,'site');
  assert.equal(compile(sample('po meri')).mode,'custom');
  assert.equal(compile(sample('people')).hours[0].purchaseTotal===compile(sample('people')).hours[0].saleTotal,false);
});

test('OBR-02 invalid period and prices are rejected and journals stay frozen',()=>{
  assert.throws(()=>compile({...sample('custom'),periodTo:'2026-04-01'}));
  assert.throws(()=>compile({...sample('custom'),periodFrom:'2026-02-31'}));
  assert.throws(()=>compile({...sample('custom'),hours:[{hours:4,purchaseUnit:-1,saleUnit:2}]}));
  assert.throws(()=>compile({...sample('custom'),materials:[{qty:1,purchaseUnit:'ni-cena',saleUnit:2}]}));
  assert.throws(()=>compile({...sample('custom'),mode:'račun'}));
  const before=JSON.stringify(job);
  const drafted=snapshot([job],{mode:'people',...period,snapshot:true});
  assert.equal(JSON.stringify(job),before);
  assert.equal(drafted.hours[0].purchaseUnit,10);
  assert.equal(drafted.hours[0].saleUnit,25);
  assert.equal(drafted.hours[0].purchaseUnit===job.price,false);
  assert.equal(drafted.materials[0].purchaseUnit,2);
  assert.equal(drafted.materials[0].saleUnit,6);
  assert.equal(drafted.materials[0].saleUnit===job.materials[0].price,false);
  const saved=compile(drafted);
  assert.equal(saved.totals.purchaseTotal,46);
  assert.equal(saved.totals.saleTotal,118);
  assert.equal(isLocked({status:'Izdano'}),true);
  assert.equal(isLocked({status:'Arhivirano'}),true);
  assert.equal(isLocked({status:'Osnutek'}),false);
});

function miniDom(){
  const elements=new Map();
  function make(id){
    if(id&&elements.has(id)) return elements.get(id);
    const children=[], attrs=new Map();
    const el={id:id||'',className:'',textContent:'',value:'',disabled:false,type:'',dataset:{},tag:'div',children,parentElement:null,
      append(...nodes){for(const node of nodes)el.appendChild(node);},
      appendChild(child){child.parentElement=el;children.push(child);return child;},
      replaceChildren(...nodes){children.splice(0,children.length,...nodes);nodes.forEach(node=>{node.parentElement=el;});},
      setAttribute(name,value){attrs.set(name,String(value));},
      querySelectorAll(selector){const found=[];(function walk(node){for(const child of node.children||[]){if(matches(child,selector))found.push(child);walk(child);}})(el);return found;},
      addEventListener(type,fn){(el._listeners[type]||(el._listeners[type]=[])).push(fn);},
      dispatchEvent(event){(el._listeners[event.type]||[]).forEach(fn=>fn(event));}};
    el._listeners={};
    if(id) elements.set(id,el);
    return el;
  }
  function matches(el,selector){
    const parts=String(selector).split(',').map(item=>item.trim()).filter(Boolean);
    if(parts.length>1) return parts.some(part=>matches(el,part));
    let sel=parts[0]||'';
    const tagged=/^([a-z0-9]+)(\[.+\])$/.exec(sel);
    if(tagged){if(el.tag!==tagged[1]) return false; sel=tagged[2];}
    if(sel.startsWith('#')) return el.id===sel.slice(1);
    const attr=/^\[([^\]=]+)="([^"]*)"\]$/.exec(sel);
    if(!attr) return false;
    if(attr[1]==='data-row-group') return el.dataset.rowGroup===attr[2];
    if(attr[1]==='data-row') return el.dataset.row===attr[2];
    if(attr[1]==='data-field') return el.dataset.field===attr[2];
    return false;
  }
  const document={
    createElement(tag){const el=make('');el.tag=tag;return el;},
    getElementById:id=>make(id),
    querySelectorAll(selector){const found=[];for(const el of elements.values()){if(matches(el,selector))found.push(el);found.push(...el.querySelectorAll(selector));}return found;}
  };
  return {document,elements};
}

test('OBR-02 editor UI uses textContent and keeps a bad price on screen',()=>{
  const source=fs.readFileSync(path.join(root,'web/obracun-editor.js'),'utf8');
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  assert.equal(source.includes('innerHTML'),false);
  assert.equal(source.includes('insertAdjacentHTML'),false);
  assert.match(finance,/HTObracunEditor\.render/);
  assert.match(html,/id="obracunEditor"/);
  assert.match(html,/obracun-editor\.js/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  const dom=miniDom();
  const context=vm.createContext({window:{},document:dom.document,console});
  context.window=context;
  vm.runInContext(source,context,{filename:'web/obracun-editor.js'});
  const host=dom.document.createElement('div');
  const doc=compile(sample('site'));
  dom.document.getElementById('settleFrom').value=doc.periodFrom;
  dom.document.getElementById('settleTo').value=doc.periodTo;
  context.HTObracunEditor.render(host,doc);
  const textOf=node=>[node.textContent||'',...(node.children||[]).map(textOf)].join(' ');
  const text=textOf(host);
  assert.match(text,/Objekti/);
  assert.match(text,/Ure/);
  assert.match(text,/Material/);
  assert.match(text,/Dodatki in odbitki/);
  assert.match(text,/Fiksna plačila/);
  assert.match(text,/Nabavni znesek 46\.00/);
  assert.match(text,/Prodajni znesek 118\.00/);
  assert.match(text,/Marža 72\.00/);
  const sale=host.querySelectorAll('[data-field="saleUnit"]')[0];
  sale.value='30';
  const read=context.HTObracunEditor.read(host);
  assert.equal(read.ok,true);
  assert.equal(read.value.hours[0].saleUnit,30);
  assert.equal(read.value.hours[0].purchaseUnit,10);
  assert.equal(read.value.hours[0].sourceJobId,'job-test-1');
  assert.equal(read.value.mode,'site');
  sale.value='-5';
  const rejected=context.HTObracunEditor.read(host);
  assert.equal(rejected.ok,false);
  assert.match(textOf(host),/Ure/);
  const totals=context.HTObracunEditor.preview({hours:[{hours:4,purchaseUnit:10,saleUnit:30}],materials:[{qty:3,purchaseUnit:2,saleUnit:6}],fixedPayments:[{amount:100}]});
  assert.equal(totals.purchaseTotal,46);
  assert.equal(totals.saleTotal,138);
  assert.equal(totals.margin,92);
});

test('OBR-02 saving an obračun reopens it and leaves the work logs untouched',{timeout:90000},async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'obr02-'));
  const secret='synthetic-obr02-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  const logsFile=path.join(data,'jobs.json');
  const projectsFile=path.join(data,'projects.json');
  const stockFile=path.join(data,'materials.json');
  const storedJob={id:'job-test-1',projectId:'proj-test-1',projectName:'Projekt Test 1',objectId:'obj-test-1',objectName:'Objekt Test 1',email:'delavec.a@example.invalid',employee:'Delavec A',hours:4,ts:Date.parse('2026-05-04T08:00:00Z'),dateISO:'2026-05-04',activity:'Montaža test',purchaseRate:10,saleRate:25,price:99,materials:[{name:'Kabel test',qty:3,uom:'m',price:50,purchasePrice:2,salePrice:6}]};
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']},'admin@example.invalid':{roles:['Admin']}}));
  fs.writeFileSync(projectsFile,JSON.stringify([{id:'proj-test-1',name:'Projekt Test 1',objects:[{id:'obj-test-1',name:'Objekt Test 1'}]}]));
  fs.writeFileSync(stockFile,JSON.stringify([{id:'mat-test-1',name:'Kabel test',qty:12}]));
  fs.writeFileSync(logsFile,JSON.stringify([storedJob]));
  fs.writeFileSync(path.join(data,'finance_settings.json'),JSON.stringify({companyName:'Testno podjetje d.o.o.'}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk;});
  child.stderr.on('data',chunk=>{logs+=chunk;});
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);
      child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});
      child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});
    });
    const before={jobs:fs.readFileSync(logsFile),projects:fs.readFileSync(projectsFile),stock:fs.readFileSync(stockFile)};
    const token=email=>jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    async function call(email,url,body,method){
      const headers={'Content-Type':'application/json'};
      if(email) headers.Authorization='Bearer '+token(email);
      const response=await fetch('http://127.0.0.1:'+port+url,{method:method||'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
      const text=await response.text();
      let payload;try{payload=JSON.parse(text);}catch{payload=text;}
      return {status:response.status,data:payload};
    }
    const anonymous=await call('','/finance/settlement-editor',sample('people'));
    assert.equal(anonymous.status,401);
    const denied=await call('admin@example.invalid','/finance/settlement-editor',sample('people'));
    assert.equal(denied.status,403);
    assert.equal(denied.data.error,'FINANCE_ACCESS_DENIED');
    const badPeriod=await call('owner@example.invalid','/finance/settlement-editor',{...sample('custom'),periodTo:'2026-04-01'});
    assert.equal(badPeriod.status,400);
    const badPrice=await call('owner@example.invalid','/finance/settlement-editor',{...sample('custom'),materials:[{qty:1,purchaseUnit:-2,saleUnit:3}]});
    assert.equal(badPrice.status,400);
    const created={};
    for(const mode of ['people','project','site','custom']){
      const response=await call('owner@example.invalid','/finance/settlement-editor',sample(mode));
      assert.equal(response.status,201,JSON.stringify(response.data));
      assert.equal(response.data.mode,mode);
      assert.equal(response.data.status,'Osnutek');
      assert.equal(response.data.totals.purchaseTotal,46);
      assert.equal(response.data.totals.saleTotal,118);
      assert.equal(response.data.totals.margin,72);
      assert.equal(response.data.totals.fixedPayments,100);
      created[mode]=response.data;
    }
    const reopened=await call('owner@example.invalid','/finance/settlement-editor/'+created.people.id,undefined,'GET');
    assert.equal(reopened.status,200);
    assert.equal(reopened.data.hours[0].sourceJobId,'job-test-1');
    assert.equal(reopened.data.notes,'Testno podjetje d.o.o.');
    assert.equal(reopened.data.sites[0].name,'Objekt Test 1');
    const edited=sample('people');
    edited.hours[0].saleUnit=30;
    edited.notes='Popravek obračuna';
    edited.status='Izdano';
    edited.issued=true;
    const saved=await call('owner@example.invalid','/finance/settlement-editor/'+created.people.id,edited,'PUT');
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.status,'Osnutek');
    assert.equal(saved.data.issued,false);
    assert.equal(saved.data.hours[0].purchaseUnit,10);
    assert.equal(saved.data.hours[0].saleUnit,30);
    assert.equal(saved.data.hours[0].purchaseTotal,40);
    assert.equal(saved.data.hours[0].saleTotal,120);
    assert.equal(saved.data.totals.purchaseTotal,46);
    assert.equal(saved.data.totals.saleTotal,138);
    assert.equal(saved.data.totals.margin,92);
    assert.equal(saved.data.notes,'Popravek obračuna');
    const again=await call('owner@example.invalid','/finance/settlement-editor/'+created.people.id,undefined,'GET');
    assert.equal(again.data.totals.saleTotal,138);
    assert.equal(again.data.hours[0].sourceJobId,'job-test-1');
    const issued=await call('owner@example.invalid','/finance/settlement-editor/'+created.project.id+'/issue',{});
    assert.equal(issued.status,200);
    assert.equal(issued.data.status,'Izdano');
    const overwrite=await call('owner@example.invalid','/finance/settlement-editor/'+created.project.id,sample('project'),'PUT');
    assert.equal(overwrite.status,409);
    const archived=await call('owner@example.invalid','/finance/settlement-editor/'+created.site.id+'/issue',{status:'Arhivirano'});
    assert.equal(archived.data.status,'Arhivirano');
    const archivedWrite=await call('owner@example.invalid','/finance/settlement-editor/'+created.site.id,sample('site'),'PUT');
    assert.equal(archivedWrite.status,409);
    const deniedWrite=await call('admin@example.invalid','/finance/settlement-editor/'+created.custom.id,sample('custom'),'PUT');
    assert.equal(deniedWrite.status,403);
    const copied=await call('owner@example.invalid','/finance/settlement-editor',{mode:'people',...period,snapshot:true,notes:'Testno podjetje d.o.o.'});
    assert.equal(copied.status,201,JSON.stringify(copied.data));
    assert.equal(copied.data.hours[0].purchaseUnit,10);
    assert.equal(copied.data.hours[0].saleUnit,25);
    assert.equal(copied.data.materials[0].purchaseUnit,2);
    assert.equal(copied.data.materials[0].saleUnit,6);
    assert.equal(copied.data.materials[0].saleUnit===50,false);
    copied.data.hours[0].saleUnit=40;
    const copiedSave=await call('owner@example.invalid','/finance/settlement-editor/'+copied.data.id,copied.data,'PUT');
    assert.equal(copiedSave.status,200);
    assert.equal(copiedSave.data.hours[0].saleTotal,160);
    assert.equal(copiedSave.data.hours[0].purchaseTotal,40);
    assert.deepEqual(fs.readFileSync(logsFile),before.jobs);
    assert.deepEqual(fs.readFileSync(projectsFile),before.projects);
    assert.deepEqual(fs.readFileSync(stockFile),before.stock);
    const serverSource=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
    assert.match(serverSource,/app\.put\("\/finance\/docs"/);
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(data,{recursive:true,force:true});
  }
});
