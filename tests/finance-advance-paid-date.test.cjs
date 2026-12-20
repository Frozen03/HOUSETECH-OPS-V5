const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm'),os=require('os');
const root=path.join(__dirname,'..');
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
    const classes=new Set();
    const listeners={};
    const attrs=new Map();
    const el={
      id:id||'',tag:'div',value:'',textContent:'',hidden:false,disabled:false,checked:false,readOnly:false,
      selectedOptions:[],files:[],style:{setProperty(){}},dataset:{},parentElement:null,_children:[],_listeners:listeners,_attrs:attrs,_html:'',
      classList:classListFor(classes),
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
      appendChild(child){child.parentElement=el;el._children.push(child);return child;},
      remove(){if(el.parentElement)el.parentElement._children=el.parentElement._children.filter(child=>child!==el);},
      replaceChildren(){el._children=[];},
      closest(selector){let node=el;while(node){if(matches(node,selector))return node;node=node.parentElement;}return selector==='details'?details:null;},
      querySelector(selector){return el.querySelectorAll(selector)[0]||null;},
      querySelectorAll(selector){const found=[];const parts=String(selector).split(',').map(part=>part.trim());(function walk(node){for(const child of node._children||[]){if(parts.some(part=>matches(child,part)))found.push(child);walk(child);}})(el);return found;},
      getContext(){return {clearRect(){},fillRect(){},fillText(){},beginPath(){},stroke(){},moveTo(){},lineTo(){},font:'',fillStyle:'',strokeStyle:''};},
      focus(){},scrollIntoView(){},click(){if(el.onclick)el.onclick({target:el,preventDefault(){}});}
    };
    Object.defineProperty(el,'innerHTML',{get(){return el._html;},set(html){el._html=String(html);el._children=[];const re=/<button\b([^>]*)>([\s\S]*?)<\/button>/gi;let match;while((match=re.exec(el._html))){const child=makeEl('');child.parentElement=el;const attrRe=/([\w:-]+)="([^"]*)"/g;let attr;while((attr=attrRe.exec(match[1])))child.setAttribute(attr[1],attr[2]);child.textContent=match[2].replace(/<[^>]+>/g,'').trim();el._children.push(child);}}});
    el.width=900;el.height=280;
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
    body:makeEl('body'),
    documentElement:makeEl('documentElement'),
    activeElement:null,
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
    else if(target.startsWith('/finance/next-number'))body={no:'A001/2026'};
    return {ok:true,status:200,json:async()=>body,blob:async()=>new Blob(),text:async()=>JSON.stringify(body)};
  };
  window.__docs=[];
  window.__calls=[];
  window.__errors=[];
  window.console={log(){},error(...args){window.__errors.push(args.map(String).join(' '));},warn(){}};
  window.houseApplyTheme=()=>{};
  window.HTDocumentItems={init(){},render(){},sectionGroups:()=>[],sectionSubtotals:()=>[],searchCatalog:()=>[],fitLogoPixels:()=>({width:1,height:1}),configurationQuotes:()=>({groups:[]}),applyConfiguration:items=>items};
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
  window.URL=URL;
  window.Blob=Blob;
  window.Intl=Intl;
  window.AbortController=AbortController;
  window.FormData=FormData;
  window.Headers=Headers;
  window.TextEncoder=TextEncoder;
  window.TextDecoder=TextDecoder;
  return window;
}

async function boot(options={}){
  const storage={...options.storage};
  const window=makeDom(storage);
  window.__docs=options.docs||[];
  if(options.token!==false){
    storage.jwt='test-token';
    storage.me=JSON.stringify({email:'owner@example.invalid',name:'Owner',roles:['Owner']});
  }
  const context=vm.createContext(window);
  context.window=context;
  for(const file of ['web/app-session.js','web/save-guard.js','web/finance-calc.js','web/document-workflow.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  vm.runInContext(fs.readFileSync(path.join(root,'web/finance.js'),'utf8'),context,{filename:'web/finance.js'});
  window.__probe={outerFns:(window.document._listeners.DOMContentLoaded||[]).length,same:window===context};
  vm.runInContext('Promise.all((document._listeners.DOMContentLoaded||[]).map(fn=>{try{return Promise.resolve(fn());}catch(error){return Promise.reject(error);}})).then(()=>{__bootDone=true;},error=>{__errors.push(error&&error.stack||String(error));__bootDone=true;});',context);
  const started=Date.now();
  while(Date.now()-started<4000){
    if(window.document.getElementById('kpiMonth').textContent.includes('€')||window.__errors.length||window.__bootDone)break;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  if(!window.document.getElementById('kpiMonth').textContent.includes('€')){
    const toasts=window.document.getElementById('toastHost')._children.map(child=>child.textContent).join(' | ');
    throw new Error('Finance did not finish loading. '+toasts+' '+window.__errors.join(' | ')+' calls '+window.__calls.slice(0,12).join(', ')+' probe '+JSON.stringify(window.__probe)+' done '+window.__bootDone);
  }
  window.__storage=storage;
  return window;
}
function clickNew(window,type){
  const button=window.document.createElement('button');
  button.dataset.newDocument=type;
  button.setAttribute('data-new-document',type);
  window.document.dispatchEvent({type:'click',target:button,preventDefault(){}});
}
function input(window,id,value){
  const el=window.document.getElementById(id);
  el.value=value;
  el.dispatchEvent({type:'input',target:el,preventDefault(){}});
}
function draftOf(window){return JSON.parse(window.__storage['ht_finance_draft_v3:'+window.HTSession.scope({email:'owner@example.invalid'})]).formDoc;}
function paid(window){return window.document.getElementById('advancePaidDate').value;}
function sourcePaid(window){return window.document.getElementById('builderAdvancePaidDate').value;}

test('new advance invoice defaults both payment-received dates to today and keeps a user change',async()=>{
  const window=await boot();
  clickNew(window,'advance');
  assert.equal(window.document.getElementById('docType').value,'advance');
  assert.equal(paid(window),today());
  assert.equal(sourcePaid(window),today());
  assert.equal(draftOf(window).paidDate,today());
  input(window,'advancePaidDate','2026-02-02');
  assert.equal(paid(window),'2026-02-02');
  assert.equal(draftOf(window).paidDate,'2026-02-02');
  assert.notEqual(draftOf(window).paidDate,today());
  input(window,'advancePaidDate','');
  assert.equal(paid(window),'');
  assert.equal(draftOf(window).paidDate,'');
  input(window,'advancePaidDate','2026-02-02');
  const reloaded=await boot({storage:window.__storage});
  assert.equal(paid(reloaded),'2026-02-02');
  assert.equal(sourcePaid(reloaded),'2026-02-02');
  assert.equal(draftOf(reloaded).paidDate,'2026-02-02');
});

test('opening a saved advance keeps its earlier payment date and non-advance documents stay untouched',async()=>{
  const savedAdvance={id:'adv-old',type:'advance',status:'Plačano',no:'A001/2026',date:'2026-01-20',paidDate:'2026-01-15',customer:{id:'c1',name:'Stranka'},items:[],totals:{net:10,vat:2.2,gross:12.2}};
  const savedBlank={id:'adv-blank',type:'advance',status:'Osnutek',no:'',date:'2026-01-18',customer:{id:'c1',name:'Stranka'},items:[],totals:{net:0,vat:0,gross:0}};
  const savedOffer={id:'offer-1',type:'offer',status:'Izdano',no:'O001/2026',date:'2026-01-10',customer:{id:'c1',name:'Stranka'},items:[{desc:'Delo',qty:1,price:10}],totals:{net:10,vat:2.2,gross:12.2}};
  const savedInvoice={id:'inv-1',type:'invoice',status:'Plačano',no:'001/2026',date:'2026-01-12',paidDate:'2026-04-01',dueDate:'2026-01-20',customer:{id:'c1',name:'Stranka'},items:[],totals:{net:10,vat:2.2,gross:12.2}};
  const window=await boot({docs:[savedOffer,savedAdvance,savedBlank,savedInvoice]});
  const callsBefore=window.__calls.filter(call=>call.startsWith('PUT /finance/docs')).length;
  const edit=window.document.getElementById('docsBody').querySelectorAll('[data-edit]').find(button=>button.dataset.edit==='adv-old');
  assert.ok(edit,'saved advance edit button');
  edit.onclick();
  assert.equal(paid(window),'2026-01-15');
  assert.equal(sourcePaid(window),'2026-01-15');
  assert.notEqual(paid(window),today());
  input(window,'notes','opomba');
  assert.equal(paid(window),'2026-01-15');
  assert.equal(window.__calls.filter(call=>call.startsWith('PUT /finance/docs')).length,callsBefore);
  input(window,'advancePaidDate','2026-01-10');
  assert.equal(paid(window),'2026-01-10');
  const blank=window.document.getElementById('docsBody').querySelectorAll('[data-edit]').find(button=>button.dataset.edit==='adv-blank');
  blank.onclick();
  assert.equal(paid(window),'');
  assert.equal(sourcePaid(window),'');
  assert.equal(savedBlank.paidDate,undefined);
  const chain=window.document.getElementById('docsBody').querySelectorAll('[data-chain="advance"]').find(button=>button.dataset.doc==='offer-1');
  assert.ok(chain,'offer to advance button');
  chain.onclick();
  assert.equal(window.document.getElementById('docType').value,'advance');
  assert.equal(paid(window),today());
  assert.equal(sourcePaid(window),today());
  assert.equal(savedOffer.paidDate,undefined);
  assert.equal(savedAdvance.paidDate,'2026-01-15');
  clickNew(window,'offer');
  assert.equal(window.document.getElementById('docType').value,'offer');
  assert.equal(paid(window),'');
  assert.equal(draftOf(window).type,'offer');
  assert.equal(draftOf(window).paidDate,undefined);
  clickNew(window,'invoice');
  assert.equal(window.document.getElementById('docType').value,'invoice');
  assert.equal(paid(window),'');
  assert.equal(draftOf(window).paidDate,undefined);
  input(window,'docType','advance');
  assert.equal(paid(window),today());
  assert.equal(sourcePaid(window),today());
  input(window,'advancePaidDate','2026-05-05');
  input(window,'docType','invoice');
  input(window,'docType','advance');
  assert.equal(paid(window),'2026-05-05');
  const invoiceEdit=window.document.getElementById('docsBody').querySelectorAll('[data-edit]').find(button=>button.dataset.edit==='inv-1');
  invoiceEdit.onclick();
  assert.equal(window.document.getElementById('docType').value,'invoice');
  assert.equal(paid(window),'2026-04-01');
  assert.notEqual(paid(window),today());
  assert.equal(savedInvoice.paidDate,'2026-04-01');
});

test('gates and issued-document payment date stay intact',()=>{
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const server=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.match(html,/id="advancePaidDate"/);
  assert.match(html,/id="builderAdvancePaidDate"/);
  assert.match(html,/Datum prejetega plačila/);
  assert.match(server,/app\.put\("\/finance\/docs"/);
  assert.match(server,/d\.type!=='advance'&&require\('\.\/journal-date'\)\.validDate\(paidDate\)/);
  assert.equal(server.includes('issuedOn'),false);
});

test('server draft creation defaults only a new advance and never rewrites a saved one',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fin-adv1-'));
  const previous=process.env.NODE_ENV;
  process.env.NODE_ENV='test';
  const docs=[];
  const app={get(){},use(route,router){if(route==='/finance/v5')app.router=router;}};
  const context={
    dataDir:dir,auth(req,res,next){next();},finance(req,res,next){next();},
    upload:{single:()=>()=>{},array:()=>()=>{}},
    writeJSON:(file,value)=>fs.writeFileSync(file,JSON.stringify(value)),
    catalog:()=>({items:[]}),projects:()=>[],users:()=>({}),settings:()=>({}),
    customers:()=>[{id:'c1',name:'Stranka',address:'Test',post:'1000 Ljubljana'}],
    docs:()=>docs,addDoc:async doc=>{docs.push(doc);},
    leaves:()=>[],plannedTasks:()=>[],todos:()=>[],
    drive:{status:()=>({}),personal:{begin(){return {state:'',url:''};},complete:async()=>{}}},
    storage:{status:()=>({}),exclusive:async fn=>{await fn();}}
  };
  try{
    require(path.join(root,'server/v5-routes'))(app,context);
    async function quote(body){
      let data,status=200;
      const res={status:code=>(status=code,res),json:payload=>(data=payload,res),sendStatus(code){status=code;return res;}};
      const layer=app.router.stack.find(item=>item.route?.path==='/quote-document');
      await layer.route.stack.at(-1).handle({body,user:{email:'owner@example.invalid',roles:['Owner']}},res);
      return {status,data};
    }
    const item={description:'Avans',qty:1,price:10,uom:'kos',kind:'MATERIAL',taxCategory:'goods'};
    const profile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
    const created=await quote({confirmed:true,type:'advance',customerId:'c1',requestId:'adv-keep',taxProfile:profile,items:[item]});
    assert.equal(created.status,200,JSON.stringify(created.data));
    assert.equal(created.data.type,'advance');
    assert.equal(created.data.status,'Osnutek');
    assert.equal(created.data.paidDate,today());
    assert.equal(created.data.date,today());
    docs[0].paidDate='2026-01-15';
    const again=await quote({confirmed:true,type:'advance',customerId:'c1',requestId:'adv-keep',taxProfile:profile,items:[item]});
    assert.equal(again.status,200,JSON.stringify(again.data));
    assert.equal(again.data.id,created.data.id);
    assert.equal(again.data.paidDate,'2026-01-15');
    assert.equal(docs.length,1);
    for(const type of ['offer','invoice']){
      const other=await quote({confirmed:true,type,customerId:'c1',taxProfile:profile,items:[item]});
      assert.equal(other.status,200,JSON.stringify(other.data));
      assert.equal(other.data.type,type);
      assert.equal(Object.hasOwn(other.data,'paidDate'),false);
      assert.equal(other.data.date,today());
    }
    assert.equal(docs[0].paidDate,'2026-01-15');
  }finally{
    process.env.NODE_ENV=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
