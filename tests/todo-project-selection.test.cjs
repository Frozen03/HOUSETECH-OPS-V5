const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
const start=html.indexOf('function syncOtherTeamTodoControls(){');
const code=html.slice(start,html.indexOf('async function toggleTodo(',start));
function fixture(){
 const list={innerHTML:''},project={value:'A'},object={value:''},pending=[];
 const context={me:{roles:['zaposlen']},window:{},document:{getElementById:id=>({todoList:list,todoProject:project,todoObject:object})[id]},htPageRows:async()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),isOwnerCeoVodja:()=>false,normalizePriority:p=>p||'Srednja',todoPriorityOrder:()=>1,computeEffectivePriority:t=>t.priority,escapeHtml:s=>String(s),objectName:()=>'',HTTodoPolicy:require('../web/todo-policy'),projects:[],todoEditRows:[]};
 vm.createContext(context);vm.runInContext(code,context);
 return {context,list,project,object,pending};
}
const row=(projectId,text)=>[{id:text,projectId,text,done:false,priority:'Srednja'}];
test('late A response cannot overwrite B tasks or its edit cache',async()=>{
 const {context,list,project,pending}=fixture();const a=context.loadTodos();project.value='B';const b=context.loadTodos();
 pending[1].resolve(row('B','Latest B'));await b;pending[0].resolve(row('A','Old A'));await a;
 assert.match(list.innerHTML,/Latest B/);assert.doesNotMatch(list.innerHTML,/Old A/);assert.equal(context.todoEditRows[0].projectId,'B');
});
test('A-B-A navigation, clearing project, object filters and stale errors preserve the latest view',async()=>{
 const {context,list,project,object,pending}=fixture();const oldA=context.loadTodos();project.value='B';const b=context.loadTodos();project.value='A';const newA=context.loadTodos();
 pending[2].resolve(row('A','Latest A'));await newA;pending[0].resolve(row('A','Stale A'));await oldA;pending[1].reject(new Error('Old error'));await b;
 assert.match(list.innerHTML,/Latest A/);assert.doesNotMatch(list.innerHTML,/Stale A|Old error/);
 const obsolete=context.loadTodos();project.value='';await context.loadTodos();pending[3].resolve(row('A','Late task'));await obsolete;assert.match(list.innerHTML,/Najprej izberi projekt/);
 project.value='A';object.value='a';const oldObject=context.loadTodos();object.value='b';const newObject=context.loadTodos();pending[5].resolve([{...row('A','Object B')[0],objectId:'b'}]);await newObject;pending[4].resolve([{...row('A','Object A')[0],objectId:'a'}]);await oldObject;assert.match(list.innerHTML,/Object B/);assert.doesNotMatch(list.innerHTML,/Object A/);
});
test('dashboard refresh keeps a manually selected To-Do project',async()=>{
 const project={value:'B'},object={value:'b'},today=new Date();if(today.getHours()>=18)today.setDate(today.getDate()+1);
 const day=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
 const context={window:{currentProjectId:null},accessToken:'test',me:{email:'test',roles:['zaposlen']},isTvKioskUser:()=>false,document:{getElementById:id=>id==='todoProject'?project:id==='todoObject'?object:null},projects:[{id:'A'}],URLSearchParams,console,renderTodayMaterialList(){},fetchJSON:async url=>url.startsWith('/workplan/month')?{days:{[day]:[{projectId:'A',people:['test']}]}}:[]};
 const start=html.indexOf('async function loadTodayInfo(');vm.createContext(context);vm.runInContext(html.slice(start,html.indexOf('function applyRoleUI(){',start)),context);
 await context.loadTodayInfo('test');assert.equal(context.window.currentProjectId,'A');assert.equal(project.value,'B');assert.equal(object.value,'b');
});
