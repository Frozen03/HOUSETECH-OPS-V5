const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
test('offers and proformas use planned PZI quantities or a work list, without consulting completed journals',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'document-plan-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let router;
 fs.writeFileSync(path.join(dir,'v5-workspace.json'),JSON.stringify({pzi:[{id:'pzi',name:'Načrt',projectId:'project',items:[{id:'line',description:'Montaža',qty:25,executedQty:9,billedQty:8,uom:'kos',price:8,kind:'STORITVE'}]}]}));
 const c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{},array:()=>()=>{}},writeJSON:(p,v)=>fs.writeFileSync(p,JSON.stringify(v)),catalog:()=>({items:[]}),materials:()=>[],projects:()=>[],users:()=>({}),settings:()=>({}),jobs:()=>assert.fail('Planned documents must never read journals')};
 require('../server/v5-routes')({get(){},use:(route,r)=>{if(route==='/finance/v5')router=r;}},c);
 async function call(body){let data,status=200;const res={status:s=>(status=s,res),json:d=>(data=d,res)};await router.stack.find(l=>l.route?.path==='/document-plan').route.stack.at(-1).handle({body},res);return {data,status};}
 for(const type of ['offer','proforma']){const result=await call({type,pziId:'pzi'});assert.equal(result.status,200);assert.equal(result.data.items[0].qty,25);assert.equal(result.data.items[0].sourcePziLineId,'line');assert.equal(result.data.projectId,'project');}
 const list=await call({type:'offer',text:'12 kos montaža vtičnic'});assert.equal(list.status,200,JSON.stringify(list.data));const planned=list.data.items.find(i=>i.type!=='section');assert.ok(list.data.items.some(i=>i.type==='section'));assert.equal(planned.qty,12);assert.match(planned.description,/vtičnic/);assert.equal(planned.price,null);
 assert.equal((await call({type:'invoice',pziId:'pzi'})).status,400);assert.equal((await call({type:'offer',pziId:'missing'})).status,400);
});
