const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {prepare,types}=require('../server/document-preparation');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5r8AAAAASUVORK5CYII=','base64');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'document-prep-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return (name,bytes)=>{const file=path.join(dir,name);fs.writeFileSync(file,bytes);return {path:file,originalname:name};};}
test('each document type retains selected purpose and scope; unknown amounts stay missing for review',async()=>{
 for(const type of types){let data;const result=await prepare({type,notes:'Pripravi dokument',scope:{project:'Projekt',person:'Oseba'}},{json:async(_,d)=>{data=d;return {items:[{description:'Montaža',qty:null,price:null,uom:'h',kind:'STORITVE'}],questions:['Koliko ur?']};}});
  assert.equal(data.type,type);assert.equal(data.scope.person,'Oseba');assert.equal(result.items[0].qty,null);assert.equal(result.items[0].price,null);assert.deepEqual(result.questions,['Koliko ur?']);
 }
 await assert.rejects(()=>prepare({type:'wrong',notes:'x'},{}),/izberi vrsto/);
});
test('PNG is sent as a vision input; mismatched file signatures fail before calling AI',async t=>{
 const file=fixture(t),calls=[];const ai={json:async(_,d,o)=>(calls.push({d,o}),{items:[],questions:['Kaj naj vključim?']})};
 await prepare({type:'invoice',files:[file('scan.png',png)]},ai);assert.match(calls[0].o.images[0],/^data:image\/png;base64,/);assert.equal(calls[0].d.source,'scan.png');
 await assert.rejects(()=>prepare({type:'offer',files:[file('fake.png',Buffer.from('text'))]},ai),/veljaven/);assert.equal(calls.length,1);
});
test('text PDFs use extracted text; scanned pages use vision; oversized page counts do not silently truncate',async t=>{
 const file=fixture(t),{PDFDocument}=require('pdf-lib'),calls=[];const ai={json:async(_,d,o)=>(calls.push({d,o}),{items:[{description:'Kabel',qty:1,price:2,uom:'m'}],questions:[]})};
 const text=await PDFDocument.create();text.addPage().drawText('Material Kabel: 1 m po ceni 2 EUR. Cena brez DDV.');await prepare({type:'offer',files:[file('text.pdf',await text.save())]},ai);
 assert.match(calls[0].d.text,/Kabel/);assert.equal(calls[0].o.images.length,0);
 const scan=await PDFDocument.create();scan.addPage([100,100]).drawImage(await scan.embedPng(png),{x:0,y:0,width:100,height:100});await prepare({type:'internal',files:[file('scan.pdf',await scan.save())]},ai);assert.equal(calls[1].o.images.length,1);assert.match(calls[1].o.images[0],/^data:image\/png/);
 const many=await PDFDocument.create();for(let i=0;i<13;i++)many.addPage();const large=file('many.pdf',await many.save());await assert.rejects(()=>prepare({type:'invoice',files:[large]},ai),/12 strani/);assert.equal(calls.length,2);
});
test('multiple page images select the vision model in the existing AI provider',async t=>{
 const env={...process.env},fetch=global.fetch;t.after(()=>{process.env=env;global.fetch=fetch;});Object.assign(process.env,{AI_PROVIDER:'groq',GROQ_API_KEY:'test',GROQ_VISION_MODEL:'vision-test'});let body;
 global.fetch=async(_,o)=>(body=JSON.parse(o.body),{ok:true,json:async()=>({choices:[{message:{content:'{"items":[]}'}}]})});
 await require('../server/v5-ai').json('scan',{}, {images:['data:image/png;base64,AA','data:image/png;base64,BB']});assert.equal(body.model,'vision-test');assert.equal(body.messages[1].content.filter(c=>c.type==='image_url').length,2);
});
test('offers and proformas use planned PZI quantities or a work list, without consulting completed journals',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'document-plan-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let router;
 fs.writeFileSync(path.join(dir,'v5-workspace.json'),JSON.stringify({pzi:[{id:'pzi',name:'Načrt',projectId:'project',items:[{id:'line',description:'Montaža',qty:25,executedQty:9,billedQty:8,uom:'kos',price:8,kind:'STORITVE'}]}]}));
 const c={dataDir:dir,auth(){},finance(){},upload:{single:()=>()=>{},array:()=>()=>{}},writeJSON:(p,v)=>fs.writeFileSync(p,JSON.stringify(v)),catalog:()=>({items:[]}),projects:()=>[],users:()=>({}),settings:()=>({}),jobs:()=>assert.fail('Planned documents must never read journals')};
 require('../server/v5-routes')({get(){},use:(route,r)=>{if(route==='/finance/v5')router=r;}},c);
 async function call(body){let data,status=200;const res={status:s=>(status=s,res),json:d=>(data=d,res)};await router.stack.find(l=>l.route?.path==='/document-plan').route.stack.at(-1).handle({body},res);return {data,status};}
 for(const type of ['offer','proforma']){const result=await call({type,pziId:'pzi'});assert.equal(result.status,200);assert.equal(result.data.items[0].qty,25);assert.equal(result.data.items[0].sourcePziLineId,'line');assert.equal(result.data.projectId,'project');}
 const list=await call({type:'offer',text:'12 kos montaža vtičnic'});assert.equal(list.status,200,JSON.stringify(list.data));assert.equal(list.data.items[0].qty,12);assert.match(list.data.items[0].description,/vtičnic/);assert.equal(list.data.items[0].price,null);
 assert.equal((await call({type:'invoice',pziId:'pzi'})).status,400);assert.equal((await call({type:'offer',pziId:'missing'})).status,400);
});
