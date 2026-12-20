const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

function makeDom(storage){
  const elements=new Map();
  const details={tag:'details',classList:null,_children:[],parentElement:null,_listeners:{},dataset:{},_attrs:new Map()};
  function classListFor(set){
    return {add(...names){names.forEach(name=>set.add(name));},remove(...names){names.forEach(name=>set.delete(name));},toggle(name,force){const on=force===undefined?!set.has(name):!!force;if(on)set.add(name);else set.delete(name);return on;},contains(name){return set.has(name);}};
  }
  details.classList=classListFor(new Set());
  function makeEl(id){
    if(id&&elements.has(id)) return elements.get(id);
    const classes=new Set(), listeners={}, attrs=new Map();
    const el={
      id:id||'',tag:'div',value:'',textContent:'',hidden:false,disabled:false,checked:false,readOnly:false,
      selectedOptions:[],files:[],style:{setProperty(){}},dataset:{},parentElement:null,_children:[],_listeners:listeners,_attrs:attrs,_html:'',
      classList:classListFor(classes),options:[],
      setAttribute(name,value){attrs.set(name,String(value));if(name==='class')String(value).split(/\s+/).filter(Boolean).forEach(item=>classes.add(item));if(name.startsWith('data-'))el.dataset[dataKey(name)]=String(value);},
      getAttribute(name){return attrs.has(name)?attrs.get(name):null;},
      hasAttribute(name){return attrs.has(name);},
      removeAttribute(name){attrs.delete(name);},
      addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},
      removeEventListener(){},
      dispatchEvent(event){(listeners[event.type]||[]).forEach(fn=>fn(event));},
      get children(){return el._children;},
      append(...nodes){for(const node of nodes)el.appendChild(node);},
      contains(node){for(;node;node=node.parentElement)if(node===el)return true;return false;},
      appendChild(child){child.parentElement=el;el._children.push(child);if(child.tag==='option')el.options.push(child);return child;},
      remove(){if(el.parentElement)el.parentElement._children=el.parentElement._children.filter(child=>child!==el);},
      replaceChildren(){el._children=[];el.options=[];},
      closest(selector){let node=el;while(node){if(matches(node,selector))return node;node=node.parentElement;}return selector==='details'?details:null;},
      querySelector(selector){return el.querySelectorAll(selector)[0]||null;},
      querySelectorAll(selector){const found=[];const parts=String(selector).split(',').map(part=>part.trim());(function walk(node){for(const child of node._children||[]){if(parts.some(part=>matches(child,part)))found.push(child);walk(child);}})(el);return found;},
      getContext(){return {clearRect(){},fillRect(){},fillText(){},beginPath(){},stroke(){},moveTo(){},lineTo(){},font:'',fillStyle:'',strokeStyle:''};},
      focus(){},scrollIntoView(){},click(){if(el.onclick)el.onclick({target:el,preventDefault(){}});}
    };
    Object.defineProperty(el,'innerHTML',{get(){return el._html;},set(html){el._html=String(html);el._children=[];el.options=[];const re=/<button\b([^>]*)>([\s\S]*?)<\/button>/gi;let match;while((match=re.exec(el._html))){const child=makeEl('');child.parentElement=el;const attrRe=/([\w:-]+)="([^"]*)"/g;let attr;while((attr=attrRe.exec(match[1])))child.setAttribute(attr[1],attr[2]);child.textContent=match[2].replace(/<[^>]+>/g,'').trim();el._children.push(child);}}});
    if(id)elements.set(id,el);
    if(id==='builderAdvances')el.parentElement=details;
    return el;
  }
  function dataKey(name){return name.slice(5).replace(/-([a-z])/g,(_,ch)=>ch.toUpperCase());}
  function matches(el,selector){
    if(!el||!selector)return false;
    if(selector.startsWith('#'))return el.id===selector.slice(1);
    if(selector.startsWith('.')&&!selector.includes(' '))return el.classList.contains(selector.slice(1));
    const attr=/^\[([^\]=~]+)(?:="([^"]*)")?\]$/.exec(selector);
    if(attr)return attr[2]===undefined?el.hasAttribute(attr[1]):el.getAttribute(attr[1])===attr[2];
    return false;
  }
  const document={
    body:makeEl('body'),documentElement:makeEl('documentElement'),activeElement:null,
    createElement:(tag)=>{const el=makeEl('');el.tag=tag;return el;},
    getElementById:id=>makeEl(id),
    querySelector(selector){if(selector.startsWith('#'))return makeEl(selector.slice(1));return document.querySelectorAll(selector)[0]||null;},
    querySelectorAll(selector){const found=[];for(const el of elements.values()){if(matches(el,selector))found.push(el);for(const child of el.querySelectorAll(selector))found.push(child);}return found;},
    addEventListener(type,fn){(document._listeners[type]||(document._listeners[type]=[])).push(fn);},
    removeEventListener(){},
    dispatchEvent(event){(document._listeners[event.type]||[]).forEach(fn=>fn(event));}
  };
  document._listeners={};
  const window=makeEl('window');
  window.document=document;
  makeEl('documentModes').classList.add('document-modes');
  window.addEventListener=(type,fn)=>{(window._listeners[type]||(window._listeners[type]=[])).push(fn);};
  window.removeEventListener=()=>{};
  window._listeners={};
  window.getComputedStyle=()=>({getPropertyValue:()=>''});
  window.location={replace(){}};
  window.navigator={clipboard:{async writeText(){}}};
  window.localStorage={getItem:key=>Object.prototype.hasOwnProperty.call(storage,key)?storage[key]:null,setItem:(key,value)=>{storage[key]=String(value);},removeItem(key){delete storage[key];}};
  window.crypto=globalThis.crypto;
  window.fetch=async(url,options={})=>{
    const target=String(url),method=options.method||'GET';
    window.__calls.push(method+' '+target);
    let body={};
    if(target.startsWith('/auth/session'))body={email:'owner@example.invalid',name:'Owner',roles:['Owner']};
    else if(target.startsWith('/auth/2fa/status'))body={enabled:true,verified:true,setup_required:false,reset_requested:false};
    else if(target.startsWith('/finance/docs'))body=method==='PUT'?JSON.parse(options.body):window.__docs;
    else if(target.startsWith('/finance/customers'))body=[];
    else if(target.startsWith('/finance/services'))body=[];
    else if(target.startsWith('/finance/material-prices'))body={byId:{}};
    else if(target.startsWith('/materials'))body=[];
    else if(target.startsWith('/projects'))body=[];
    else if(target.startsWith('/users'))body={};
    else if(target.startsWith('/reports/'))body=null;
    else if(target.startsWith('/finance/transactions'))body=[];
    else if(target.startsWith('/finance/received'))body=[];
    else if(target.startsWith('/catalog'))body={items:[]};
    else if(target.startsWith('/finance/payments'))body=[];
    else if(target.startsWith('/finance/accounts'))body={accounts:[],totals:{},unassigned:0};
    else if(target.startsWith('/finance/work-settlements/preview'))body={from:'1999-01-01',byPerson:[],material:[]};
    else if(target.startsWith('/finance/work-settlements')||target.startsWith('/finance/settlement-editor'))body=[];
    else if(target.startsWith('/finance/ai/rules'))body=[];
    else if(target.startsWith('/finance/next-number'))body={no:'001/2026'};
    return {ok:true,status:200,json:async()=>body,blob:async()=>new Blob(),text:async()=>JSON.stringify(body)};
  };
  window.__docs=[];window.__calls=[];window.__errors=[];
  window.console={log(){},error(...args){window.__errors.push(args.map(String).join(' '));},warn(){}};
  window.houseApplyTheme=()=>{};
  window.HTDocumentItems={init(){},render(){},sectionGroups:items=>[{name:'',lines:(items||[]).filter(row=>row&&row.type!=='section')}],sectionSubtotals:()=>[{net:0}],searchCatalog:()=>[],fitLogoPixels:()=>({width:1,height:1}),configurationQuotes:()=>({groups:[]}),applyConfiguration:items=>items};
  window.HTInbound={init(){},load:async()=>{}};
  window.HTV5={init(){},load:async()=>{}};
  window.HTSettlements={init(){},configure(){},load:async()=>{}};
  window.HTWorklist={prepare:()=>({lines:[],groups:[],subject:''})};
  window.HTPayroll={calculate:()=>({meal:0,mealDays:0,transport:0,workDays:0,totalKm:0,total:0})};
  window.setTimeout=(fn,ms)=>{const timer=setTimeout(fn,ms);timer.unref?.();return timer;};
  window.clearTimeout=clearTimeout;
  window.setInterval=(fn,ms)=>{const timer=setInterval(fn,ms);timer.unref?.();return timer;};
  window.clearInterval=clearInterval;
  window.confirm=()=>true;
  window.prompt=()=>null;
  window.queueMicrotask=queueMicrotask;
  window.structuredClone=structuredClone;
  window.URL=URL;window.Blob=Blob;window.Intl=Intl;window.AbortController=AbortController;
  window.FormData=FormData;window.Headers=Headers;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;
  return window;
}
async function boot(options={}){
  const storage={...options.storage};
  const window=makeDom(storage);
  window.__docs=options.docs||[];
  storage.jwt='test-token';
  storage.me=JSON.stringify({email:'owner@example.invalid',name:'Owner',roles:['Owner']});
  const context=vm.createContext(window);
  context.window=context;
  for(const file of ['web/app-session.js','web/save-guard.js','web/finance-calc.js','web/document-workflow.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  vm.runInContext(fs.readFileSync(path.join(root,'web/finance.js'),'utf8'),context,{filename:'web/finance.js'});
  vm.runInContext('Promise.all((document._listeners.DOMContentLoaded||[]).map(fn=>{try{return Promise.resolve(fn());}catch(error){return Promise.reject(error);}})).then(()=>{__bootDone=true;},error=>{__errors.push(error&&error.stack||String(error));__bootDone=true;});',context);
  const started=Date.now();
  while(Date.now()-started<4000){
    if(window.document.getElementById('kpiMonth').textContent.includes('€')||window.__errors.length||window.__bootDone)break;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  if(!window.document.getElementById('kpiMonth').textContent.includes('€'))throw new Error('Finance did not finish loading. '+window.__errors.join(' | '));
  window.__storage=storage;
  return window;
}
function clickNew(window,type){
  const button=window.document.createElement('button');
  button.setAttribute('data-new-document',type);
  window.document.dispatchEvent({type:'click',target:button,preventDefault(){}});
}
function input(window,id,value){
  const el=window.document.getElementById(id);
  el.value=value;
  el.dispatchEvent({type:'input',target:el,preventDefault(){}});
}
function draftOf(window){return JSON.parse(window.__storage['ht_finance_draft_v3:'+window.HTSession.scope({email:'owner@example.invalid'})]).formDoc;}

test('FIN-F4 reopening keeps the saved document and a new plus starts clean',async()=>{
  const saved={
    id:'offer-1',type:'offer',status:'Osnutek',preparationMode:'manual',title:'Ponudba test',subject:'Predmet',
    notes:'Opomba ostane',date:'2026-11-01',dueDate:'2026-11-20',paymentDays:'14',advancePercent:'30',
    customer:{id:'c-test',name:'Testna stranka d.o.o.',address:'Testna 1',post:'1000 Ljubljana',vatId:'SI12345678'},
    items:[{id:'line-1',desc:'Delo',qty:2,price:10,discount:5,vat:22,alternatives:[{id:'alt-1',name:'Druga oprema',price:12}]}],
    taxProfile:{issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'}
  };
  const partial={id:'bad',type:'credit_note',status:'Osnutek',date:'2026-11-02',customer:null,items:null,notes:'Delni dobropis'};
  const window=await boot({docs:[saved,partial,null]});
  const list=window.document.getElementById('docsBody').innerHTML;
  assert.match(list,/Dobropis/);
  assert.match(list,/Ponudba/);
  assert.equal(window.__errors.length,0);
  const edit=[...window.document.getElementById('docsBody')._children].find(button=>button.dataset.edit==='offer-1');
  assert.ok(edit,'edit button for the saved offer');
  edit.click();
  assert.equal(window.document.getElementById('docType').value,'offer');
  assert.equal(window.document.getElementById('notes').value,'Opomba ostane');
  assert.equal(window.document.getElementById('customerSelect').value,'c-test');
  assert.equal(window.document.getElementById('paymentDays').value,'14');
  assert.equal(window.document.getElementById('advancePercent').value,'30');
  input(window,'notes','Opomba spremenjena');
  const reopened=draftOf(window);
  assert.equal(reopened.type,'offer');
  assert.equal(reopened.preparationMode,'manual');
  assert.equal(reopened.title,'Ponudba test');
  assert.equal(reopened.subject,'Predmet');
  assert.equal(reopened.notes,'Opomba spremenjena');
  assert.equal(reopened.dueDate,'2026-11-20');
  assert.equal(reopened.paymentDays,'14');
  assert.equal(reopened.advancePercent,'30');
  assert.equal(reopened.customer.name,'Testna stranka d.o.o.');
  assert.equal(reopened.customer.address,'Testna 1');
  assert.equal(reopened.customer.vatId,'SI12345678');
  assert.equal(reopened.items[0].discount,5);
  assert.equal(reopened.items[0].alternatives[0].name,'Druga oprema');
  window.document.getElementById('builderAdvanceAmount').value='999.00';
  clickNew(window,'invoice');
  const fresh=draftOf(window);
  assert.equal(fresh.type,'invoice');
  assert.equal(fresh.notes,'');
  assert.equal(fresh.title,'');
  assert.equal(fresh.customer.id,undefined);
  assert.equal(fresh.preparationMode,'auto');
  assert.deepEqual(fresh.items,[]);
  assert.equal(window.document.getElementById('builderAdvanceAmount').value,'');
  for(const type of ['proforma','advance','credit','credit_note']){
    clickNew(window,type);
    const doc=draftOf(window);
    assert.equal(doc.type,type==='credit_note'?'credit':type);
    assert.equal(doc.notes,'');
    assert.equal(doc.status,'Osnutek');
    if(type==='advance') assert.equal(doc.paidDate,today());
    else assert.notEqual(doc.type,'advance');
  }
});

test('FIN-F4 the contextual plus follows the open document tab and preview stays on text',()=>{
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const workflow=fs.readFileSync(path.join(root,'web/document-workflow.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  assert.match(finance,/function contextualNewType/);
  assert.match(finance,/resetBuilder\(contextualNewType\(create\.dataset\.newDocument\)\)/);
  assert.match(finance,/syncDocsAddButton\(\)/);
  assert.match(finance,/credit_note/);
  assert.match(finance,/option\.textContent=customer\.name/);
  assert.match(finance,/Predogleda ni bilo mogoče prikazati/);
  assert.match(workflow,/function resetEntry/);
  assert.equal(workflow.slice(workflow.indexOf('function resetEntry'),workflow.indexOf('window.HTDocumentWorkflow')).includes('innerHTML'),false);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.match(html,/data-doc-type="offer"/);
  assert.match(html,/data-doc-type="proforma"/);
  assert.match(html,/data-doc-type="advance"/);
  assert.match(html,/data-doc-type="invoice"/);
  assert.match(html,/data-doc-type="credit"/);
});

test('FIN-F4 the server keeps a draft and does not rewrite an issued document',{timeout:90000},async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-f4-'));
  const secret='synthetic-fin-f4-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function put(body){const res=await fetch('http://127.0.0.1:'+port+'/finance/docs',{method:'PUT',headers,body:JSON.stringify(body)});return {status:res.status,data:await res.json()};}
  const issuer={companyName:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana',companyVat:'SI12345678',iban:'SI59191000000000000'};
  const customer={id:'c-test',name:'Testna stranka d.o.o.',address:'Testna 1',post:'1000 Ljubljana',vatId:'SI12345678'};
  const profile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
  const item={id:'line-1',desc:'Delo',qty:2,price:10,discount:5,vat:22,taxCategory:'service',alternatives:[{id:'alt-1',name:'Druga oprema',price:12}]};
  const drafts=['offer','proforma','advance','invoice','credit_note'].map(type=>({
    id:'draft-'+type,type,status:'Osnutek',preparationMode:type==='offer'?'manual':'auto',title:'Naslov '+type,notes:'Opomba '+type,
    date:'2026-11-01',dueDate:type==='advance'?'':'2026-11-20',paidDate:type==='advance'?'2026-11-01':'',paymentDays:'14',advancePercent:'30',
    customer,items:[item],taxProfile:profile,settingsSnapshot:issuer
  }));
  const saved=await put(drafts);
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  for(const type of ['offer','proforma','advance','invoice','credit']){
    const id=type==='credit'?'draft-credit_note':'draft-'+type;
    const doc=saved.data.find(row=>row.id===id);
    assert.equal(doc.type,type);
    assert.equal(doc.notes,'Opomba '+(type==='credit'?'credit_note':type));
    assert.equal(doc.title,'Naslov '+(type==='credit'?'credit_note':type));
    assert.equal(doc.customer.name,'Testna stranka d.o.o.');
    assert.equal(doc.items[0].discount,5);
    assert.equal(doc.items[0].alternatives[0].name,'Druga oprema');
    assert.equal(doc.paymentDays,'14');
    assert.equal(doc.advancePercent,'30');
  }
  assert.equal(saved.data.find(row=>row.id==='draft-offer').preparationMode,'manual');
  assert.equal(saved.data.find(row=>row.id==='draft-advance').paidDate,'2026-11-01');
  const invoice={
    id:'issued-inv',type:'invoice',status:'Izdano',date:'2026-11-02',dueDate:'2026-11-16',serviceDate:'2026-11-02',
    customer,items:[{id:'line-2',desc:'Delo',qty:1,price:100,discount:0,vat:22,taxCategory:'service'}],
    taxProfile:profile,settingsSnapshot:issuer,notes:'Original',title:'Racun test',preparationMode:'auto'
  };
  const issued=await put([...saved.data,invoice]);
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  const changed=issued.data.find(row=>row.id==='issued-inv');
  const frozen=await put(issued.data.map(row=>row.id==='issued-inv'?{...row,notes:'Spremenjeno',title:'Drugo',items:[],customer:{name:''},preparationMode:'manual'}:row));
  assert.equal(frozen.status,200,JSON.stringify(frozen.data));
  const kept=frozen.data.find(row=>row.id==='issued-inv');
  assert.equal(kept.notes,changed.notes);
  assert.equal(kept.title,changed.title);
  assert.equal(kept.items[0].desc,'Delo');
  assert.equal(kept.customer.name,'Testna stranka d.o.o.');
  assert.equal(kept.preparationMode,changed.preparationMode);
});
