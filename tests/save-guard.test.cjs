const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
function fixture(){
  const timers=[],attrs=new Map(),classes=new Set();
  const button={disabled:false,getAttribute:k=>attrs.has(k)?attrs.get(k):null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),classList:{add:k=>classes.add(k),remove:k=>classes.delete(k)}};
  const root={document:{activeElement:{closest:()=>button}},crypto:{getRandomValues:array=>array.fill(1)}};
  vm.runInNewContext(fs.readFileSync('web/save-guard.js','utf8'),{window:root,setTimeout:fn=>timers.push(fn)});
  return {guard:root.HTSaveGuard,button,timers,attrs,classes};
}
test('twenty concurrent save clicks run one workflow and restore the button after completion',async()=>{
  const {guard,button,timers,attrs,classes}=fixture();let calls=0,finish;
  assert.match(guard.key(),/^[a-zA-Z0-9-]{16,100}$/);
  const save=guard.wrap(async()=>{calls++;await new Promise(resolve=>finish=resolve);return 'saved';},'save');
  const work=Array.from({length:20},()=>save());
  assert.equal(calls,1);assert.equal(button.disabled,true);assert.equal(attrs.get('aria-busy'),'true');assert.ok(classes.has('write-pending'));
  finish();assert.deepEqual(await Promise.all(work),Array(20).fill('saved'));
  assert.equal(button.disabled,false);assert.equal(attrs.has('aria-busy'),false);
  await save();assert.equal(calls,1);timers.splice(0).forEach(fn=>fn());
  const next=save();assert.equal(calls,2);finish();await next;
});
test('failed saves unlock the button and can be retried; unrelated actions do not block each other',async()=>{
  const {guard,button,timers}=fixture();
  await assert.rejects(guard.run('failed',()=>Promise.reject(new Error('Offline')),button),/Offline/);
  assert.equal(button.disabled,false);timers.splice(0).forEach(fn=>fn());
  assert.equal(await guard.run('failed',()=>42,button),42);
  let resolve;const first=guard.run('first',()=>new Promise(done=>resolve=done));
  assert.equal(await guard.run('second',()=>7),7);resolve(1);assert.equal(await first,1);
});
