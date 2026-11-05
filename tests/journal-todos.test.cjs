const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
const selectionCode=html.slice(html.indexOf('const journalTodoInsertions='),html.indexOf('async function qjSave(){'));
function selectionFixture(){
  const stores={log:{a:{activity:'Ročno vpisano delo',materials:[]}},qj:{a:{activity:'Ročno vpisano delo',materials:[]}}};
  const selections={log:['a'],qj:['a']},renders=[];
  const context={qjTodoSelectedIds:[],logTodoSelectedIds:[],objStore:p=>stores[p],freshObjEntry:()=>({activity:'',materials:[]}),selectedObjectIds:p=>selections[p],syncObjectEntryCards:p=>renders.push(p),renderObjectPicker:(p,pid,ids)=>{selections[p]=ids;renders.push(p);},document:{getElementById:()=>({value:'project'})}};
  vm.createContext(context);vm.runInContext(selectionCode,context);
  const button=(id,text,objectId)=>({dataset:{id,text,objectId},querySelector:()=>({classList:{add(){},remove(){}}}),setAttribute(){}});
  return {context,stores,selections,renders,button};
}
for(const prefix of ['log','qj'])test(`${prefix}: task text goes into the saved object activity; deselection preserves manual work`,()=>{
  const {context,stores,selections,button}=selectionFixture();
  const task=button('t','Montaža vtičnic','b');
  context.toggleJournalTodo(prefix,task);
  assert.ok(selections[prefix].includes('b'));
  assert.equal(stores[prefix].b.activity,'Montaža vtičnic');
  assert.equal(stores[prefix].a.activity,'Ročno vpisano delo');
  assert.ok(context[prefix==='qj'?'qjTodoSelectedIds':'logTodoSelectedIds'].includes('t'));
  context.toggleJournalTodo(prefix,task);
  assert.equal(stores[prefix].b.activity,'');assert.equal(stores[prefix].a.activity,'Ročno vpisano delo');
  const wholeProject=button('u','Meritve','');context.toggleJournalTodo(prefix,wholeProject);
  assert.equal(stores[prefix].a.activity,'Ročno vpisano delo\nMeritve');
  context.toggleJournalTodo(prefix,wholeProject);assert.equal(stores[prefix].a.activity,'Ročno vpisano delo');
});
test('identical tasks, multiline tasks and already typed text are preserved correctly',()=>{
  const {context,stores,button}=selectionFixture();
  const first=button('one','Test\nMeritve','a'),second=button('two','Test\nMeritve','a');
  context.toggleJournalTodo('log',first);context.toggleJournalTodo('log',second);
  assert.equal(stores.log.a.activity,'Ročno vpisano delo\nTest\nMeritve');
  context.toggleJournalTodo('log',first);assert.ok(stores.log.a.activity.endsWith('Test\nMeritve'));
  context.toggleJournalTodo('log',second);assert.equal(stores.log.a.activity,'Ročno vpisano delo');
  const typed=button('typed','Ročno vpisano delo','a');context.toggleJournalTodo('log',typed);context.toggleJournalTodo('log',typed);
  assert.equal(stores.log.a.activity,'Ročno vpisano delo');
});
test('deselecting an object also deselects its proposed task, so it cannot complete without saved work',()=>{
  const {context,stores,button}=selectionFixture();
  context.toggleJournalTodo('log',button('t','Montaža','b'));
  context.reconcileJournalTodoSelection('log',['a']);
  assert.equal(context.logTodoSelectedIds.length,0);
  assert.equal(stores.log.b.activity,'');assert.equal(stores.log.a.activity,'Ročno vpisano delo');
});
test('task completion errors propagate instead of reporting a false success',async()=>{
  const start=html.indexOf('async function markTodosDone(');
  const context={fetchJSON:async()=>{throw new Error('No connection');},loadTodos:async()=>{}};
  vm.createContext(context);vm.runInContext(html.slice(start,html.indexOf('// === ToDo tab',start)),context);
  await assert.rejects(context.markTodosDone('p',['t']),/No connection/);
});
for(const prefix of ['log','qj'])test(`${prefix}: tasks complete only after successful journal save, using the submitted selection`,async()=>{
  let save,finish;const order=[],completed=[];
  const selected=['first'];
  const entries=[{objectId:'a',activity:'First task',materials:[]}];
  const context={me:{email:'test'},editingLogId:null,editingPhotos:[],logTodoSelectedIds:selected,qjTodoSelectedIds:selected,journalEntries:()=>entries,diffHours:()=>8,
    document:{getElementById:id=>({value:id.endsWith('Project')?'p':id==='qjHours'?'8':'',files:[],disabled:false,addEventListener:(type,fn)=>save=fn})},
    fetchJSON:async()=>{order.push('save');await new Promise(resolve=>finish=resolve);order.push('saved');},
    markTodosDone:async(pid,ids)=>{order.push('complete');completed.push(...ids);},refreshLogTodos:async()=>{},resetLogForm(){},renderJobLogs(){},qjClose(){},showSaveNotification(){},alert:assert.fail};
  vm.createContext(context);
  if(prefix==='qj'){vm.runInContext(html.slice(html.indexOf('async function qjSave(){'),html.indexOf('/* ============ Dnevnik: Add/Edit')),context);save=context.qjSave;}
  else {const start=html.indexOf('document.getElementById("addLog")?.addEventListener("click", async ()=>{');vm.runInContext(html.slice(start,html.indexOf('// klik na Prekliči urejanje',start)),context);}
  const saving=save();assert.deepEqual(order,['save']);selected.push('added-later');finish();await saving;
  assert.deepEqual(order,['save','saved','complete']);assert.deepEqual(completed,['first']);
  context.fetchJSON=async()=>{throw new Error('Save failed');};order.length=0;completed.length=0;await save();assert.deepEqual(completed,[]);
});
