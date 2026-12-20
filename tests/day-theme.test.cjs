const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
test('page layout moves only the identified app footer and leaves dialog actions inside their form',()=>{
  const moved=[],listeners={};
  const modalFooter={id:'dialog-actions'},appFooter={id:'appFooter'},section={id:'tab-extra'};
  const root={appendChild:element=>moved.push(element)};
  const context={document:{
    body:{classList:{toggle(){}},style:{setProperty(){}}},
    getElementById:id=>id==='appRoot'?root:id==='appFooter'?appFooter:null,
    querySelector:()=>modalFooter,
    querySelectorAll:()=>[section],
    addEventListener:(name,handler)=>listeners[name]=handler
  },localStorage:{getItem:()=> 'dark'},addEventListener(){}};
  context.window=context;
  vm.runInNewContext(fs.readFileSync('web/day-theme.js','utf8'),context);
  listeners.DOMContentLoaded();
  assert.deepEqual(moved,[section,appFooter]);assert.ok(!moved.includes(modalFooter));
  const html=fs.readFileSync('web/index.html','utf8');
  assert.equal((html.match(/id="appFooter"/g)||[]).length,1);
  assert.match(html,/<footer id="appFooter"[^>]*>© HOUSETECH<\/footer>/);
});

test('automatic sky jumps on first paint, resume, mode switch and midnight',()=>{
  let mode='auto',hour=19,minute=30;
  const classes=new Set(),styles={},events={};
  const context={Date:class{getHours(){return hour;}getMinutes(){return minute;}},
    localStorage:{getItem:()=>mode},addEventListener(){},document:{
      getElementById:()=>null,addEventListener:(name,fn)=>events[name]=fn,
      body:{classList:{toggle:(key,flag)=>flag?classes.add(key):classes.delete(key)},style:{setProperty:(key,val)=>styles[key]=val}}
    }};
  context.window=context;
  vm.runInNewContext(fs.readFileSync('web/day-theme.js','utf8'),context);
  assert.equal(styles['--sky-position'],'81.2500%');
  assert.ok(classes.has('auto-evening')&&!classes.has('sky-tick'));
  minute=45;context.houseApplyTheme();assert.ok(classes.has('sky-tick'));
  context.document.hidden=true;events.visibilitychange();
  context.document.hidden=false;hour=23;events.visibilitychange();
  assert.ok(classes.has('auto-night')&&!classes.has('sky-tick'));
  hour=0;minute=0;context.houseApplyTheme();assert.ok(!classes.has('sky-tick'));
  for(mode of ['light','dark']){
    context.houseApplyTheme();assert.ok(!classes.has('auto-theme')&&!classes.has('auto-night'));
    assert.equal(classes.has('dark-mode'),mode==='dark');
  }
  mode='auto';hour=7;context.houseApplyTheme();
  assert.ok(classes.has('auto-morning')&&!classes.has('sky-tick'));
});
