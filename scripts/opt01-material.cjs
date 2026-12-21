'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
const {fixture}=require('./flow-sandbox.cjs');

const seed={
  materials:['Doza knauf fi60','Doza knauf fi60','100L ZALOGOVNIK BREZ IZM',
    '100 L zalogovnik brez izmenjevalnika','100 L zalogovnik brez izolacije'].map((name,i)=>({
    id:'m'+i,name,uom:'kos',qty:i===0?-32:0,lastFullQty:0,price:0
  }))
};

test('Izoliran pregled zaloge, prostornine in CSV',async t=>{
  const {origin,admin,worker,read}=await fixture(t,seed);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({baseURL:origin,viewport:{width:1440,height:940},serviceWorkers:'block'});
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const login=async email=>assert.equal((await page.request.post('/sandbox/switch',{data:{email}})).status(),200);
  const post=async (action,data={})=>page.request.post('/finance/v5/materials/'+action,{data});
  async function shots(name){
    if(!process.env.HT_SHOTS)return;
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:width===390?844:940});
      await page.screenshot({path:path.join(process.env.HT_SHOTS,name+'-'+width+'.png'),fullPage:true,animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:940});
  }
  await login(worker);
  assert.equal((await post('review')).status(),403);
  await login(admin);
  await page.goto('/Finance.html');
  await page.locator('#docType option[value=invoice]').waitFor({state:'attached'});
  await page.click('button[data-view=material-maintenance]');
  const req=page.waitForResponse(r=>r.url().endsWith('/materials/review'));
  await page.click('#v5ReviewMaterials');
  const review=await (await req).json();
  let current=review;
  const row=review.proposals.find(p=>p.materialIds.includes('m0'));
  assert.equal(row.qty,-32);
  await page.selectOption('#v5MaterialFilter','all');
  await shots('material');
  const before=await read('materials');
  const results=[];
  for(const countedQty of [null,0]){
    const row=current.proposals.find(p=>p.materialIds.includes('m0'));
    const res=await post('apply',{confirmed:true,reviewId:current.id,selectedIds:[row.id],
      edits:[{id:row.id,name:row.name,price:0.63,countedQty,targetKey:row.targets[0].key}]});
    const body=await res.json();
    results.push(res.status());
    t.diagnostic(JSON.stringify({countedQty,status:res.status(),error:body.error}));
    if(res.ok()){
      const merged=(await read('materials')).find(m=>m.id===row.targets[0].materialId);
      assert.equal(merged.qty,countedQty??-32);
      assert.equal(merged.price,0.63);
      assert.equal((await post('undo',{confirmed:true,undoId:body.undoId})).status(),200);
      current=await (await post('review')).json();
    }
  }
  const tanks=current.proposals.filter(p=>p.materialIds.some(id=>['m2','m3'].includes(id)));
  const group=await post('group',{reviewId:current.id,selectedIds:tanks.map(r=>r.id),name:seed.materials[3].name});
  t.diagnostic(JSON.stringify({group:group.status(),error:(await group.json()).error}));
  assert.deepEqual(await read('materials'),before);
  await page.click('button[data-view=imports]');
  await page.selectOption('#localImportPurpose','materials');
  const file=path.resolve(__dirname,'../tests/material-pregled.csv');
  await page.setInputFiles('#localImportFile',file);
  const pending=page.waitForResponse(r=>r.url().endsWith('/imports/local'));
  await page.click('#localImportStart');
  const batch=await (await pending).json();
  assert.equal(batch.rows.length,3,JSON.stringify(batch.errors));
  t.diagnostic(JSON.stringify(batch.rows.map(({name,sku,proposedPrice})=>({name,sku,proposedPrice}))));
  await shots('uvoz');
  const source=await page.request.get('/finance/v5/imports/batches/'+batch.id+'/original/'+batch.rows[0].id);
  assert.deepEqual(await source.body(),await fs.readFile(file));
  assert.deepEqual(await read('materials'),before);
  assert.deepEqual(errors,[]);
  assert.deepEqual(results,[200,200]);
  assert.equal(group.status(),200);
  assert.deepEqual(batch.rows.map(r=>r.proposedPrice).sort((a,b)=>a-b),[0.63,1.85,45]);
  assert.equal(batch.rows.find(r=>r.name.startsWith('Kabel')).sku,'00125');
});
