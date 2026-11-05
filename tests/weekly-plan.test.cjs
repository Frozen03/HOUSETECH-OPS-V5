const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
test('weekly view loads both months and saves the correct item without using calendar month state',async()=>{
  const elements=Object.fromEntries(['weekGrid','weekLabel','weekPrev','weekNext','weekToday'].map(id=>[id,{innerHTML:'',setAttribute(){}}]));
  const calls=[],saved=[],prefills=[];
  const rows={'2026-11':{days:{'2026-11-30':[{id:'nov',projectId:'p',people:['me'],note:'November'}]}},'2026-12':{days:{'2026-12-01':[{id:'dec',projectId:'p',people:['me'],note:'<December>'}]}}};
  const context={Date,document:{getElementById:id=>elements[id]},weekRef:new Date(2026,10,30),me:{email:'me'},projects:[{id:'p',name:'Projekt'}],usersDir:{},objectName:()=>'',ymd:d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,todayYMD:()=> '2026-11-30',escapeHtml:s=>String(s).replaceAll('<','&lt;'),HTSaveGuard:{wrap:fn=>fn},toast:message=>{throw new Error(message)},qjOpen:(...args)=>prefills.push(args),fetchJSON:async(url,options)=>{calls.push(url);if(url.startsWith('/leaves'))return [{email:'me',status:'approved',type:'sick',from:'2026-12-01',to:'2026-12-02'}];if(options?.method==='PUT'){saved.push(options.body);return {};}return structuredClone(rows[url.slice(-10,-3)]);}};
  context.window=context;vm.createContext(context);const start=html.indexOf('function weekRange('),end=html.indexOf('\nfunction todayYMD()',start);vm.runInContext(html.slice(start,end),context);
  await context.renderWeek();assert.equal(calls.length,3);assert.ok(calls.some(x=>x.endsWith('2026-12-01')));assert.match(elements.weekGrid.innerHTML,/November/);assert.match(elements.weekGrid.innerHTML,/Bolniška · odobreno/);assert.match(elements.weekGrid.innerHTML,/&lt;December>/);
  await context.updatePersonalStatus('2026-12-01','dec','Opravljeno',{});assert.equal(saved.length,1);assert.equal(saved[0].start,'2026-12-01');assert.equal(saved[0].days['2026-12-01'][0].statuses.me,'Opravljeno');assert.deepEqual(prefills[0],['p','<December>']);
});
