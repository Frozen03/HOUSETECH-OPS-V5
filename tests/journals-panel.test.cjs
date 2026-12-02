const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
function fixture(){
 const elements=Object.fromEntries(['jnFrom','jnTo','jnProject','jnEmployee','jnAgg','jnStatus','jnLogs','jnMaterials','jnCount','jnHours','jnMaterialCount','jnRefresh','jnMaterialsPanel','jnPageSize'].map(id=>[id,{value:'',innerHTML:'',textContent:'',addEventListener(){}}]));
 elements.jnFrom.value='2026-11-01';elements.jnTo.value='2026-11-30';elements.jnAgg.value='all';let invalidations=0;
 const context={Date,URLSearchParams,URL,location:{href:'https://test.invalid/'},document:{getElementById:id=>elements[id],querySelector:()=>({setAttribute(){}})},matchMedia:()=>({matches:true}),htPageMeta:{journals:{total:70}},htPageInvalidate:()=>invalidations++,ymd:d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,projectName:()=>'<Project>',escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),leaveDateLabel:s=>s,dmy:s=>s,usersDir:{},journalTimeRange:()=>'<p>07:00–15:00</p>',journalWorkDetails:()=>'<p>Objekt: Delo</p>',htPageRows:async()=>[{id:'j',projectId:'p',employee:'<Employee>',hours:8,dateISO:'2026-11-04',photos:[{url:'javascript:alert(1)',name:'Bad'}]}],fetchJSON:async url=>url.includes('summary=hours')?{p:120}:{p:{Skupno:{'<Kabel>':{qty:12.5,uom:'m'}}}}};
 context.window=context;vm.createContext(context);const helpers=html.slice(html.indexOf('function isStrictProjectMediaRoute'),html.indexOf('function renderTodayMaterialList'));const start=html.indexOf('function setDefaultDates(');vm.runInContext(helpers+'\n'+html.slice(start,html.indexOf('function openMaterialFromAlert()',start)),context);
 return {context,elements,invalidations:()=>invalidations};
}
test('journal totals cover all results and rendered labels and attachment URLs are safe',async()=>{
 const {context,elements}=fixture();await context.renderJournals();
 assert.equal(elements.jnCount.textContent,'70');assert.match(elements.jnHours.textContent,/120 h/);assert.equal(elements.jnMaterialCount.textContent,'1');
 assert.match(elements.jnLogs.innerHTML,/&lt;Employee>/);assert.doesNotMatch(elements.jnLogs.innerHTML,/javascript:|id="authKpis"/);
 assert.match(elements.jnMaterials.innerHTML,/&lt;Kabel>/);assert.match(elements.jnStatus.textContent,/1 od 70/);
 assert.equal((html.match(/id="authKpis"/g)||[]).length,1);
});
test('old journal responses cannot replace a more recently selected project',async()=>{
 const {context,elements}=fixture(),pending=[];context.htPageRows=()=>new Promise(resolve=>pending.push(resolve));
 const old=context.renderJournals();elements.jnProject.value='new';const latest=context.renderJournals();
 pending[1]([{projectId:'new',employee:'Latest',hours:1}]);await latest;pending[0]([{projectId:'old',employee:'Stale',hours:1}]);await old;
 assert.match(elements.jnLogs.innerHTML,/Latest/);assert.doesNotMatch(elements.jnLogs.innerHTML,/Stale/);
});
test('invalid periods and failed loads clear old results; reopening preserves selected dates',async()=>{
 const f=fixture(),{context,elements}=f;await context.renderJournals();elements.jnTo.value='2026-10-01';await context.renderJournals();assert.equal(elements.jnLogs.innerHTML,'');assert.match(elements.jnStatus.textContent,/veljavno obdobje/);assert.equal(f.invalidations(),1);
 elements.jnTo.value='2026-11-30';context.fetchJSON=async()=>{throw Error('Offline');};await context.renderJournals();assert.match(elements.jnLogs.innerHTML,/Offline/);assert.equal(elements.jnHours.textContent,'—');
 context.renderJournals=()=>{};context.renderJournalsInit();elements.jnFrom.value='2026-09-02';elements.jnTo.value='2026-09-03';context.renderJournalsInit();assert.equal(elements.jnFrom.value,'2026-09-02');assert.equal(elements.jnTo.value,'2026-09-03');assert.equal(elements.jnMaterialsPanel.open,false);
});
