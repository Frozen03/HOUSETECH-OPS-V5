const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
test('leave submission awaits the server, prevents concurrent clicks and rejects reversed dates',async()=>{
 const elements={leaveFrom:{value:'2026-11-12'},leaveTo:{value:'2026-11-13'},leaveReason:{value:'Test'},'tab-leaves':{classList:{contains:()=>true}},'tab-plan':{classList:{contains:()=>true}}};
 let calls=0,finish,closed=0;const errors=[];
 const context={me:{roles:['zaposlen']},document:{getElementById:id=>elements[id],activeElement:null},leaveToday:()=> '2026-11-04',fetchJSON:async()=>{calls++;await new Promise(resolve=>finish=resolve);},closeLeaveModal:()=>closed++,closeSickModal(){},toast(){},refreshAuthKpis:async()=>{},refreshLeavesBadge:async()=>{},alert:message=>errors.push(message),setTimeout};
 context.window=context;vm.createContext(context);vm.runInContext(fs.readFileSync('web/save-guard.js','utf8'),context);
 const start=html.indexOf('async function submitLeave(');vm.runInContext(html.slice(start,html.indexOf('let leavesPanelRows=',start)),context);
 const save=context.HTSaveGuard.wrap(context.submitLeave,'request');const first=save('leave'),second=save('leave');assert.equal(calls,1);assert.equal(closed,0);finish();await Promise.all([first,second]);assert.equal(closed,1);
 elements.leaveTo.value='2026-11-11';await context.submitLeave('leave');assert.equal(calls,1);assert.match(errors[0],/Datum Do/);
 context.fetchJSON=async()=>{throw new Error('Offline');};elements.leaveTo.value='2026-11-13';await context.submitLeave('leave');assert.equal(closed,1);assert.equal(elements.leaveReason.value,'Test');assert.equal(errors.at(-1),'Offline');
});
test('leave filters, localized statuses and actions reflect role permissions',()=>{
 const elements=Object.fromEntries(['leavesTable','leavesStatusFilter','leavesTypeFilter','leavesEmployeeFilter','leavesPendingCount','leavesApprovedCount','leavesRejectedCount','leavesResultInfo','leavesPagination','leavesPageLabel','leavesPrev','leavesNext'].map(id=>[id,{value:'',innerHTML:'',textContent:''}]));
 const context={me:{roles:['Owner']},document:{getElementById:id=>elements[id]},escapeHtml:s=>String(s).replaceAll('<','&lt;')};
 vm.createContext(context);const start=html.indexOf('let leavesPanelRows=');vm.runInContext(html.slice(start,html.indexOf('async function refreshLeavesPanel(',start)),context);
 vm.runInContext(`leavesPanelRows=[{id:'a',name:'Ana',email:'a',type:'leave',status:'pending',from:'2026-11-12',to:'2026-11-13',reason:'<test>',ts:1},{id:'b',name:'Bojan',email:'b',type:'sick',status:'approved',from:'2026-11-02',to:'2026-11-03',ts:2}];renderLeavesRows();`,context);
 assert.match(elements.leavesTable.innerHTML,/Odobri/);assert.match(elements.leavesTable.innerHTML,/V obravnavi/);assert.match(elements.leavesTable.innerHTML,/&lt;test>/);assert.equal(elements.leavesPendingCount.textContent,1);
 elements.leavesStatusFilter.value='approved';context.renderLeavesRows();assert.doesNotMatch(elements.leavesTable.innerHTML,/Odobri|Ana/);assert.match(elements.leavesTable.innerHTML,/Bojan/);
 elements.leavesStatusFilter.value='';context.me.roles=['zaposlen'];context.renderLeavesRows();assert.doesNotMatch(elements.leavesTable.innerHTML,/onclick="setLeaveStatus/);
 vm.runInContext(`leavesPanelRows=Array.from({length:12},(_,i)=>({id:'row'+i,name:'Oseba '+i,email:'e'+i,status:'approved',type:'leave',from:'2026-11-01',to:'2026-11-02',ts:12-i}));leavesPage=1;renderLeavesRows();`,context);
 assert.equal((elements.leavesTable.innerHTML.match(/class="leave-row"/g)||[]).length,5);assert.equal(elements.leavesPagination.hidden,false);
 vm.runInContext('leavesPage=3;renderLeavesRows();',context);assert.equal((elements.leavesTable.innerHTML.match(/class="leave-row"/g)||[]).length,2);assert.equal(elements.leavesNext.disabled,true);
 elements.leavesEmployeeFilter.value='e0';context.renderLeavesRows();assert.equal(elements.leavesPagination.hidden,true);assert.match(elements.leavesTable.innerHTML,/Oseba 0/);
});
