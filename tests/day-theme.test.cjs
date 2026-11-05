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
