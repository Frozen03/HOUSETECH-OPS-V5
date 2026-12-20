const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'..');

function makeDom(storage){
  const elements=new Map();
  const details={tag:'details',classList:null,_children:[],parentElement:null,_listeners:{},dataset:{},_attrs:new Map()};
  function classListFor(set){return {add(...names){names.forEach(name=>set.add(name));},remove(...names){names.forEach(name=>set.delete(name));},toggle(name,force){const on=force===undefined?!set.has(name):!!force;if(on)set.add(name);else set.delete(name);return on;},contains(name){return set.has(name);}};}
  details.classList=classListFor(new Set());
  function makeEl(id){
    if(id&&elements.has(id)) return elements.get(id);
    const classes=new Set(), listeners={}, attrs=new Map();
    const el={id:id||'',tag:'div',value:'',textContent:'',hidden:false,disabled:false,checked:false,readOnly:false,selectedOptions:[],files:[],style:{setProperty(){}},dataset:{},parentElement:null,_children:[],_listeners:listeners,_attrs:attrs,_html:'',classList:classListFor(classes),options:[],
      setAttribute(name,value){attrs.set(name,String(value));if(name==='class')String(value).split(/\s+/).filter(Boolean).forEach(item=>classes.add(item));if(name.startsWith('data-'))el.dataset[dataKey(name)]=String(value);},
      getAttribute(name){return attrs.has(name)?attrs.get(name):null;},hasAttribute(name){return attrs.has(name);},removeAttribute(name){attrs.delete(name);},
      addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},removeEventListener(){},
      dispatchEvent(event){(listeners[event.type]||[]).forEach(fn=>fn(event));},
      get children(){return el._children;},
      append(...nodes){for(const node of nodes)el.appendChild(node);},
      contains(node){for(;node;node=node.parentElement)if(node===el)return true;return false;},
      appendChild(child){child.parentElement=el;el._children.push(child);if(child.tag==='option')el.options.push(child);return child;},
      remove(){},replaceChildren(){el._children=[];el.options=[];},
      closest(selector){let node=el;while(node){if(matches(node,selector))return node;node=node.parentElement;}return selector==='details'?details:null;},
      querySelector(selector){return el.querySelectorAll(selector)[0]||null;},
      querySelectorAll(selector){const found=[];(function walk(node){for(const child of node._children||[]){if(matches(child,selector))found.push(child);walk(child);}})(el);return found;},
      getContext(){return {clearRect(){},fillRect(){},fillText(){},beginPath(){},stroke(){},moveTo(){},lineTo(){},font:'',fillStyle:'',strokeStyle:''};},
      focus(){},scrollIntoView(){},click(){el.dispatchEvent({type:'click',target:el,preventDefault(){}});}};
    Object.defineProperty(el,'innerHTML',{get(){return el._html;},set(html){el._html=String(html);el._children=[];el.options=[];const re=/<button\b([^>]*)>([\s\S]*?)<\/button>/gi;let match;while((match=re.exec(el._html))){const child=makeEl('');child.parentElement=el;const attrRe=/([\w:-]+)="([^"]*)"/g;let attr;while((attr=attrRe.exec(match[1])))child.setAttribute(attr[1],attr[2]);child.textContent=match[2].replace(/<[^>]+>/g,'').trim();el._children.push(child);}}});
    if(id)elements.set(id,el);
    if(id==='builderAdvances')el.parentElement=details;
    return el;
  }
  function dataKey(name){return name.slice(5).replace(/-([a-z])/g,(_,ch)=>ch.toUpperCase());}
  function matches(el,selector){
    if(!el||!selector)return false;
    const parts=String(selector).trim().split(/\s+/).filter(Boolean);
    if(parts.length>1){
      if(!matches(el,parts[parts.length-1]))return false;
      const rest=parts.slice(0,-1).join(' ');
      let node=el.parentElement;
      while(node){if(matches(node,rest))return true;node=node.parentElement;}
      return false;
    }
    const sel=parts[0];
    if(sel.startsWith('#'))return el.id===sel.slice(1);
    if(sel.startsWith('.')&&!sel.includes(' '))return el.classList.contains(sel.slice(1));
    const attr=/^\[([^\]=~]+)(?:="([^"]*)")?\]$/.exec(sel);
    if(attr)return attr[2]===undefined?el.hasAttribute(attr[1]):el.getAttribute(attr[1])===attr[2];
    return false;
  }
  const document={body:makeEl('body'),documentElement:makeEl('documentElement'),activeElement:null,createElement:tag=>{const el=makeEl('');el.tag=tag;return el;},getElementById:id=>makeEl(id),querySelector(selector){if(selector.startsWith('#')&&!/[\s.[\]]/.test(selector.slice(1)))return makeEl(selector.slice(1));return document.querySelectorAll(selector)[0]||null;},querySelectorAll(selector){const found=[];for(const el of elements.values()){if(matches(el,selector))found.push(el);for(const child of el.querySelectorAll(selector))found.push(child);}return found;},addEventListener(type,fn){(document._listeners[type]||(document._listeners[type]=[])).push(fn);},removeEventListener(){},dispatchEvent(event){(document._listeners[event.type]||[]).forEach(fn=>fn(event));}};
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
  window.HTDocumentItems={init(){},render(){},sectionGroups:()=>[{name:'',lines:[]}],sectionSubtotals:()=>[{net:0}],searchCatalog:()=>[],fitLogoPixels:()=>({width:1,height:1}),configurationQuotes:()=>({groups:[]}),applyConfiguration:items=>items};
  window.HTInbound={init(){},load:async()=>{}};
  window.HTV5={init(){},load:async()=>{}};
  window.HTSettlements={init(){},configure(){},load:async()=>{}};
  window.HTWorklist={prepare:()=>({lines:[],groups:[],subject:''})};
  window.HTPayroll={calculate:()=>({meal:0,mealDays:0,transport:0,workDays:0,totalKm:0,total:0})};
  window.setTimeout=(fn,ms)=>{const timer=setTimeout(fn,ms);timer.unref?.();return timer;};
  window.clearTimeout=clearTimeout;window.setInterval=(fn,ms)=>{const timer=setInterval(fn,ms);timer.unref?.();return timer;};window.clearInterval=clearInterval;
  window.confirm=()=>true;window.prompt=()=>null;window.queueMicrotask=queueMicrotask;window.structuredClone=structuredClone;
  window.URL=URL;window.Blob=Blob;window.Intl=Intl;window.AbortController=AbortController;window.FormData=FormData;window.Headers=Headers;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;
  return window;
}
function wireNav(window){
  const doc=window.document;
  const side=doc.getElementById('financeSidebar');
  const sub=doc.getElementById('docsSub');
  side.appendChild(sub);
  const plus=doc.createElement('button');
  plus.setAttribute('class','docs-add-btn');
  plus.setAttribute('data-new-document','');
  plus.setAttribute('aria-label','Nov dokument');
  sub.appendChild(plus);
  const tabs=[['offer','Ponudbe'],['proforma','Predračuni'],['advance','Avansni računi'],['invoice','Računi'],['credit','Dobropisi'],['settlement','Obračuni']];
  const buttons={};
  for(const [type,label] of tabs){
    const button=doc.createElement('button');
    button.setAttribute('data-view','docs');
    button.setAttribute('data-doc-type',type);
    button.textContent=label;
    side.appendChild(button);
    buttons[type]=button;
  }
  const bad=doc.createElement('button');
  bad.setAttribute('data-view','docs');
  bad.setAttribute('data-doc-type','not-a-real-tab');
  bad.textContent='Neznano';
  side.appendChild(bad);
  buttons.bad=bad;
  window.__nav=buttons;
  window.__plus=plus;
}
async function boot(){
  const storage={jwt:'test-token',me:JSON.stringify({email:'owner@example.invalid',name:'Owner',roles:['Owner']})};
  const window=makeDom(storage);
  wireNav(window);
  const context=vm.createContext(window);context.window=context;
  for(const file of ['web/app-session.js','web/save-guard.js','web/finance-calc.js','web/document-workflow.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  vm.runInContext(fs.readFileSync(path.join(root,'web/finance.js'),'utf8'),context,{filename:'web/finance.js'});
  vm.runInContext('Promise.all((document._listeners.DOMContentLoaded||[]).map(fn=>{try{return Promise.resolve(fn());}catch(error){return Promise.reject(error);}})).then(()=>{__bootDone=true;},error=>{__errors.push(error&&error.stack||String(error));__bootDone=true;});',context);
  const started=Date.now();
  while(Date.now()-started<4000){if(window.document.getElementById('kpiMonth').textContent.includes('€')||window.__errors.length||window.__bootDone)break;await new Promise(resolve=>setTimeout(resolve,15));}
  if(!window.document.getElementById('kpiMonth').textContent.includes('€'))throw new Error('Finance did not finish loading. '+window.__errors.join(' | '));
  window.__storage=storage;
  return window;
}
function clickNew(window,type){const button=window.document.createElement('button');button.setAttribute('data-new-document',type);window.document.dispatchEvent({type:'click',target:button,preventDefault(){}});}
function openTab(window,type){window.__nav[type].dispatchEvent({type:'click',target:window.__nav[type],preventDefault(){}});}
function clickPlus(window){window.document.dispatchEvent({type:'click',target:window.__plus,preventDefault(){}});}
function draftOf(window){return JSON.parse(window.__storage['ht_finance_draft_v3:'+window.HTSession.scope({email:'owner@example.invalid'})]).formDoc;}

test('OBR-01 plus on Računi opens a račun and plus on Obračuni opens an obračun',async()=>{
  const window=await boot();
  assert.equal(window.__errors.length,0,window.__errors.join(' | '));
  openTab(window,'invoice');
  assert.equal(window.__plus.getAttribute('data-new-document'),'invoice');
  assert.match(window.__plus.getAttribute('aria-label'),/Račun/);
  clickPlus(window);
  assert.equal(draftOf(window).type,'invoice');
  assert.equal(window.document.getElementById('docType').value,'invoice');
  assert.match(window.document.getElementById('builderHeading').textContent,/Račun/);
  openTab(window,'settlement');
  assert.equal(window.__nav.settlement.getAttribute('data-doc-type'),'settlement');
  assert.equal(window.__plus.getAttribute('data-new-document'),'internal');
  assert.match(window.__plus.getAttribute('aria-label'),/Obračun/);
  clickPlus(window);
  // Internal settlements have their own editor. Preserve the previous sales draft.
  assert.equal(draftOf(window).type,'invoice');
  assert.equal(window.document.getElementById('docType').value,'internal');
  assert.match(window.document.getElementById('builderHeading').textContent,/Obračun/);
  const empty=window.document.getElementById('docsBody').querySelector('[data-new-document]');
  assert.equal(empty.getAttribute('data-new-document'),'internal');
  assert.equal(empty.textContent,'+ Obračun');
  for(const [tab,type] of [['offer','offer'],['proforma','proforma'],['advance','advance'],['credit','credit']]){
    openTab(window,tab);
    assert.equal(window.__plus.getAttribute('data-new-document'),type);
    clickPlus(window);
    assert.equal(draftOf(window).type,type);
  }
  clickNew(window,'credit_note');
  assert.equal(draftOf(window).type,'credit');
  clickNew(window,'obračun');
  assert.equal(draftOf(window).type,'credit');
  assert.equal(window.document.getElementById('docType').value,'internal');
  assert.equal(window.__errors.length,0,window.__errors.join(' | '));
});

test('OBR-01 an unknown tab falls back without a white screen',async()=>{
  const window=await boot();
  openTab(window,'bad');
  assert.equal(window.__plus.getAttribute('data-new-document'),'');
  assert.equal(window.__plus.getAttribute('aria-label'),'Nov dokument');
  clickPlus(window);
  assert.equal(draftOf(window).type,'');
  assert.equal(window.document.getElementById('docType').value,'');
  assert.match(window.document.getElementById('builderHeading').textContent,/Nov dokument/);
  clickNew(window,'not-a-real-tab');
  assert.equal(draftOf(window).type,'');
  clickNew(window,'invoice');
  assert.equal(draftOf(window).type,'invoice');
  assert.equal(window.__errors.length,0,window.__errors.join(' | '));
});

test('OBR-01 Obračun labels stay user-facing and internal ids stay put',()=>{
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const workflow=fs.readFileSync(path.join(root,'web/document-workflow.js'),'utf8');
  assert.match(html,/>Obračuni</);
  assert.match(html,/data-doc-type="settlement"/);
  assert.match(html,/data-doc-type="invoice"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.match(finance,/\["internal","Obračun"\]/);
  assert.match(finance,/data-new-document="internal">\+ Obračun/);
  assert.match(finance,/settlement:"internal"/);
  assert.match(finance,/state\.newDocType=contextualNewType\(b\.dataset\.docType\)/);
  assert.match(workflow,/internal:\['Obračun'/);
  assert.equal(html.includes('data-doc-type="obracun"'),false);
  assert.equal(html.includes('>Interni'),false);
  const block=finance.slice(finance.indexOf('function contextualNewType'),finance.indexOf('function syncDocsAddButton'));
  assert.equal(block.includes('innerHTML'),false);
  assert.equal(block.includes('return "";'),true);
});
