const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
const PAYLOAD='<img src=x onerror=alert(1)>';
const ESCAPED='&lt;img src=x onerror=alert(1)&gt;';

function slice(source,startMarker,endMarker){
  const start=source.indexOf(startMarker);
  const end=source.indexOf(endMarker,start+startMarker.length);
  assert.ok(start>=0,'missing '+startMarker);
  assert.ok(end>start,'missing '+endMarker);
  return source.slice(start,end);
}

function element(tag){
  const node={tag,attrs:{},children:[],className:'',style:{},value:'',_text:'',_html:null,classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(name,value){this.attrs[name]=String(value);},getAttribute(name){return this.attrs[name];},appendChild(child){this.children.push(child);this._html=null;return child;},append(...children){children.forEach(child=>this.appendChild(child));},addEventListener(){},remove(){},focus(){}};
  Object.defineProperty(node,'textContent',{get(){return this._text;},set(value){this._text=String(value??'');this.children=[];this._html=null;}});
  Object.defineProperty(node,'innerHTML',{get(){if(this._html!=null&&!this.children.length&&!this._text)return this._html;return this.children.map(serialize).join('')+escapeText(this._text);},set(value){this._html=String(value);this.children=[];this._text='';}});
  return node;
}
function escapeText(value){return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function serialize(node){
  const attrs=Object.entries(node.attrs).map(([name,value])=>' '+name+'="'+escapeText(value)+'"').join('');
  const cls=node.className?' class="'+escapeText(node.className)+'"':'';
  return '<'+node.tag+cls+attrs+'>'+node.innerHTML+'</'+node.tag+'>';
}
function assertEscaped(value,label){
  assert.match(String(value),/&lt;img src=x onerror=alert\(1\)&gt;/,label);
  assert.doesNotMatch(String(value),/<img src=x onerror=alert\(1\)>/,label);
}

function context(){
  const elements=new Proxy({},{get(target,id){if(typeof id!=='string')return target[id];if(!target[id])target[id]=element(id);return target[id];}});
  const body=element('body');
  const sandbox={
    PAYLOAD,elements,console,URL,JSON,Math,Date,Number,String,encodeURIComponent,
    location:{origin:'https://ops.example',href:'https://ops.example/index.html'},URLSearchParams,refreshAuthKpis(){},
    document:{getElementById:id=>elements[id],createElement:tag=>element(tag),body,createTextNode:text=>({text})},
    projects:[{id:'p1',name:PAYLOAD,objects:[{id:'o1',name:PAYLOAD}]}],
    usersDir:{'ada@example.test':{name:PAYLOAD,roles:['zaposlen'],email:'ada@example.test'}},
    materialsCatalog:{[PAYLOAD]:{id:'m1',uom:PAYLOAD}},
    materials:[{name:PAYLOAD,qty:PAYLOAD,uom:'kos'}],
    qjMaterials:[{name:PAYLOAD,qty:PAYLOAD,uom:'kos'}],
    pmMaterials:[{name:PAYLOAD,qty:PAYLOAD,uom:'kos'}],
    prOpenId:'p1',prCache:[{id:'p1',objects:[{id:'o1',name:PAYLOAD}]}],
    planMonth:{days:{'2026-11-25':[{projectId:'p1',people:['ada@example.test'],note:PAYLOAD,time:PAYLOAD,category:PAYLOAD,status:PAYLOAD}]}},
    me:{email:'me@example.test',roles:[]},
    isTvKioskUser:()=>false,
    isOwnerCeoVodja:()=>false,isOwnerOrCeo:()=>false,
    journalTodoInsertions:{qj:{clear(){}},log:{clear(){}}},
    qjTodoSelectedIds:[],qjObjectData:{},
    renderObjectPicker(){},qjLoadTodosForProject(){},fillTodoObjects(){},loadTodos(){},
    updatePresenceButtons(){},splitPeopleByStatus:()=>({done:[PAYLOAD],pending:[PAYLOAD]}),
    planMaterialsSummary:()=>'',projectName:id=>sandbox.projects.find(p=>p.id===id)?.name||'',
    journalWorkDetails:()=>'',journalTimeRange:()=>'',dmy:()=>'25. 11. 2026',fmt:()=>'12:00',
    fetchJSON:async url=>String(url).includes('/presence')?[{type:PAYLOAD,ts:1,employee:PAYLOAD,email:'other@example.test',id:'presence-1'}]:{p1:2.5},
    htPageRows:async(kind,url)=>{
      const path=String(url);
      if(path.includes('/media'))return [
        {type:'image/jpeg',url:'/uploads/ok.jpg'},
        {type:'video/mp4',url:'/uploads/clip.mp4'},
        {type:'image/jpeg',url:PAYLOAD},
        {type:'image/jpeg',url:'javascript:alert(1)'},
        {type:'image/jpeg',url:'https://evil.example/a.jpg'},
        {type:'image/jpeg',url:'/uploads/../secret.jpg'}
      ];
      if(path.includes('/files'))return [
        {id:'f1',url:'/uploads/projects/p1/file.pdf',name:PAYLOAD,originalName:PAYLOAD,filename:'file.pdf',type:'application/pdf',size:2048},
        {id:'f2',url:PAYLOAD,name:'opis.pdf',type:'application/pdf',size:100}
      ];
      if(kind==='jobs'||path.startsWith('/jobs'))return [{id:'j1',projectId:'p1',employee:PAYLOAD,hours:2,ts:1,photos:[{url:PAYLOAD,name:PAYLOAD,mime:'image/jpeg'},{url:'/uploads/pic.jpg',name:PAYLOAD,mime:'image/jpeg'}]}];
      return [];
    }
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  const parts=[
    ['function escapeHtml(input) {','function renderTodayMaterialList(items, email){'],
    ['function renderProjects(){','function setDefaultRange(fromEl, toEl){'],
    ['async function renderMyHours(){','function renderProjectsAdmin(){'],
    ['function renderMaterialsCatalogDatalist(){','(function initLogTimeCalc(){'],
    ['function renderProjectObjects(){','async function saveProjectObjects(objects){'],
    ['function projectItemExtension(item){',"document.getElementById('projUploadBtn')"],
    ['async function renderJobLogs(){','async function deleteLog(id){'],
    ['async function renderTimeEntries(){','async function deletePresence(id){'],
    ['function qjOpen(projectId, activity){',"const tf = document.getElementById('qjTimeFrom');"],
    ['function qjRenderMaterials(){','window.qjOnMatNameInput='],
    ['function pm_fillProjects(){','function pm_fillObjects(selected='],
    ['function pmRenderMaterials(){','window.pmOnMatNameInput='],
    ['function openPlanDetails(dayKey, idx){','function closePlanDetails(){']
  ];
  const admin=fs.readFileSync('web/manager-admin.js','utf8');
  const adminFns=[
    slice(admin,'const hasProtectedAccess=','let editingUser'),
    slice(admin,'function renderUsersAdmin(){','async function admReset2fa')
  ].join('\n');
  vm.runInContext(parts.map(([start,end])=>slice(html,start,end)).join('\n')+'\n'+adminFns,sandbox);
  return {sandbox,elements};
}

test('gallery renders same-origin upload paths with DOM APIs and escapes file names',async()=>{
  const gallery=slice(html,'async function refreshProjectMediaAndFiles(){',"document.getElementById('projUploadBtn')");
  assert.match(gallery,/createElement\('video'\)/);
  assert.match(gallery,/createElement\('img'\)/);
  assert.match(gallery,/setAttribute\('src'/);
  assert.match(gallery,/textContent/);
  assert.doesNotMatch(gallery,/\$\{(?:m|f|p)\.(?:url|name|originalName|filename)\}/);
  const {sandbox,elements}=context();
  sandbox.isOwnerCeoVodja=()=>true;
  await sandbox.refreshProjectMediaAndFiles();
  const media=elements.projMedia.innerHTML;
  assert.match(media,/src="\/uploads\/ok\.jpg"/);
  assert.match(media,/src="\/uploads\/clip\.mp4"/);
  assert.doesNotMatch(media,/<img src=x onerror=alert\(1\)>|javascript:|evil\.example|secret\.jpg/);
  const card=elements.projFiles.children[0];
  const link=card.children[0].children[1].children[0];
  assert.equal(link.textContent,PAYLOAD);
  assert.equal(link.getAttribute('href'),'/uploads/projects/p1/file.pdf');
  assertEscaped(card.innerHTML,'project file name');
  const rejected=elements.projFiles.children[1].children[0].children[1].children[0];
  assert.equal(rejected.getAttribute('href'),undefined);
  assert.equal(rejected.textContent,'opis.pdf');
});

test('project, employee, material, note and description sinks escape the image payload',async()=>{
  const {sandbox,elements}=context();
  sandbox.renderProjects();
  for(const id of ['repProject','jnProject','mhProject','currentProject','logProject','todoProject'])assertEscaped(elements[id].innerHTML,id);
  sandbox.fillProjectsSelect('todoProject');
  assertEscaped(elements.todoProject.innerHTML,'fillProjectsSelect');
  sandbox.renderEmployeesFilter();
  sandbox.renderJournalsFilters();
  assertEscaped(elements.repEmployee.innerHTML,'employee filter');
  assertEscaped(elements.jnEmployee.innerHTML,'journal employee filter');
  sandbox.renderMaterialsCatalogDatalist();
  assertEscaped(elements.materialsCatalog.innerHTML,'material catalog');
  sandbox.renderMaterials();
  sandbox.qjRenderMaterials();
  sandbox.pmRenderMaterials();
  assertEscaped(elements.materialsList.innerHTML,'journal material name');
  assertEscaped(elements.qjMaterialsList.innerHTML,'quick journal material name');
  assertEscaped(elements.pmMaterialsList.innerHTML,'plan material name');
  sandbox.qjOpen('p1','');
  sandbox.pm_fillProjects();
  assertEscaped(elements.qjProject.innerHTML,'quick journal project');
  assertEscaped(elements.pmProject.innerHTML,'plan project');
  sandbox.renderUsersAdmin();
  sandbox.renderProjectObjects();
  assertEscaped(elements.admUserList.innerHTML,'user name');
  assertEscaped(elements.projObjectsList.innerHTML,'object name');
  elements.mhFrom.value='2026-11-01';elements.mhTo.value='2026-11-30';elements.mhProject.value='';
  await sandbox.renderMyHours();
  assertEscaped(elements.mhTable.innerHTML,'hours project name');
  await sandbox.renderJobLogs();
  assertEscaped(elements.logList.innerHTML,'journal project and photo name');
  assert.match(elements.logList.innerHTML,/src="\/uploads\/pic\.jpg"/);
  assert.doesNotMatch(elements.logList.innerHTML,/javascript:|evil\.example/);
  sandbox.openPlanDetails('2026-11-25',0);
  assertEscaped(elements.planDetailsBody.innerHTML,'plan note and project');
  await sandbox.renderTimeEntries();
  assertEscaped(elements.todayEntries.innerHTML,'presence employee');
});

test('safe media urls stay on this origin under /uploads',()=>{
  const {sandbox}=context();
  assert.equal(sandbox.safeRelativeMediaUrl('/uploads/ok.jpg'),'/uploads/ok.jpg');
  assert.equal(sandbox.safeRelativeMediaUrl('/uploads/projects/p1/file.pdf'),'/uploads/projects/p1/file.pdf');
  for(const bad of [PAYLOAD,'javascript:alert(1)','https://evil.example/a.jpg','//evil.example/a.jpg','/uploads/../secret.jpg','/uploads/%2e%2e/secret.jpg','/uploads/a.jpg?onerror=1','/\\evil.example/a.jpg','uploads/ok.jpg']){
    assert.equal(sandbox.safeRelativeMediaUrl(bad),'',bad);
  }
});
