const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
test('missing-diary action prefills date and the chosen project and protects unsaved work',()=>{
 const html=fs.readFileSync('web/index.html','utf8'),start=html.indexOf('window.prefillJournalReminder=function('),code=html.slice(start,html.indexOf('// klik na Shrani/Posodobi',start));
 let changes=0,resets=0,tab='',confirmations=0,accept=true;
 const selector={value:'',options:[{value:'p'},{value:'q'}],dispatchEvent(){changes++;},closest:()=>({scrollIntoView(){}})};
 const elements={logProject:selector,logDate:{value:''},logTimeFrom:{value:''},logTimeTo:{value:''},logMedia:{files:[]}};
 const context={projects:[{id:'p',name:'Projekt'},{id:'q',name:'Drugi projekt'}],editingLogId:null,logObjectData:{},document:{getElementById:id=>elements[id],querySelector:()=>({focus(){}})},toast:()=>false,confirm:()=>{confirmations++;return accept;},Event:class{},resetLogForm:()=>{resets++;context.logObjectData={};selector.value='';elements.logDate.value='';},selectTab:value=>tab=value};context.window=context;
 vm.createContext(context);vm.runInContext(code,context);
 assert.equal(context.prefillJournalReminder('2026-11-03','q'),true);assert.equal(tab,'jobs');assert.equal(selector.value,'q');assert.equal(elements.logDate.value,'2026-11-03');assert.equal(changes,1);
 context.logObjectData={o:{activity:'Nedokončano delo',materials:[]}};accept=false;assert.equal(context.prefillJournalReminder('2026-11-02','p'),false);assert.equal(selector.value,'q');assert.equal(resets,1);assert.equal(confirmations,1);
 accept=true;assert.equal(context.prefillJournalReminder('2026-11-02','p'),true);assert.equal(selector.value,'p');assert.equal(elements.logDate.value,'2026-11-02');assert.equal(resets,2);
 context.logObjectData={o:{activity:'Ohrani',materials:[]}};context.prefillJournalReminder('2026-11-02','p');assert.equal(context.logObjectData.o.activity,'Ohrani');assert.equal(resets,2);
 assert.equal(context.prefillJournalReminder('2026-11-02','missing'),false);assert.equal(resets,2);
});
