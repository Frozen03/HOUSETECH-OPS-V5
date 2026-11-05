const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
test('configurable journal pages navigate and reset when page size or filters change; other lists retain 25',async()=>{
 const nodes=[],calls=[];const node=()=>{const n={id:'',children:[],classList:{add(){},toggle(){}},append(...children){this.children.push(...children)},replaceChildren(){this.children=[]},after(){}};nodes.push(n);return n;};
 const target=node();target.id='logs';
 const context={URLSearchParams,document:{getElementById:id=>nodes.find(n=>n.id===id),createElement:node},htPageFetch:async url=>{calls.push(url);const q=new URLSearchParams(url.split('?')[1]),limit=Number(q.get('limit')),page=Number(q.get('page'));const total=q.get('q')==='single'?1:21;return {items:Array.from({length:Math.min(limit,total-(page-1)*limit)},(_,i)=>({id:(page-1)*limit+i})),page,limit,total,pages:Math.ceil(total/limit)};}};
 context.window=context;vm.createContext(context);vm.runInContext(fs.readFileSync('web/paged-lists.js','utf8'),context);
 let limit=5,url='/jobs',lastRender;const render=()=>lastRender=context.htPageRows('journals',url,'logs',render,{limit});
 let rows=await render();assert.equal(rows.length,5);assert.equal(context.htPageMeta.journals.pages,5);
 let nav=nodes.find(n=>n.id==='pager-journals');assert.equal(nav.hidden,false);nav.children[2].onclick();rows=await lastRender;assert.equal(rows[0].id,5);assert.equal(context.htPageMeta.journals.page,2);
 limit=10;rows=await render();assert.equal(rows.length,10);assert.equal(rows[0].id,0);assert.equal(context.htPageMeta.journals.pages,3);
 url='/jobs?q=single';rows=await render();assert.equal(rows.length,1);assert.equal(nav.hidden,true);
 await context.htPageRows('other','/projects','logs',async()=>{});assert.ok(calls.some(call=>call==='/projects?page=1&limit=25'));
});
