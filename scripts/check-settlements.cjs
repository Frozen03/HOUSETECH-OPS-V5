// End-to-end verification on isolated synthetic data; never uses the live DATA_DIR.
const fs=require('fs'),path=require('path'),net=require('net'),assert=require('node:assert/strict');
const {spawn}=require('child_process'),jwt=require('jsonwebtoken');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),tests=path.join(root,'tests');
const dir=fs.mkdtempSync(path.join(tests,'settlement-e2e-'));
if(!dir.startsWith(tests+path.sep))throw new Error('Invalid test directory');
const output=path.join(root,'tmp','settlement-qa');fs.mkdirSync(output,{recursive:true});
const write=(name,data)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data));
const project={id:'p',name:'Vila Črešnja',address:'Testna ulica 1, Ljubljana',objects:[{id:'a',name:'Hiša'},{id:'b',name:'Garaža'}]};
const users={'owner@test.local':{name:'Lastnik',roles:['Owner']},'sp@test.local':{name:'Žiga s.p.',roles:['sp']},'employee@test.local':{name:'Zaposleni',roles:['zaposlen']},'student@test.local':{name:'Študent',roles:['študent']}};
write('finance_customers',[{id:'customer',name:'Testna stranka',country:'SI'}]);
write('todos',[{id:'todo',projectId:'p',text:'Vezava vtičnic',done:false,priority:'Visoka'}]);
write('users',users);write('projects',[project]);write('jobs',Array.from({length:1000},(_,i)=>({id:'old-'+i,projectId:'p',email:'sp@test.local',employee:'Žiga s.p.',hours:1,ts:Date.parse('2019-01-01T12:00:00Z')+i,dateISO:'2019-01-01',objectEntries:[{objectId:'a',activity:'Arhiv '+i,materials:[]}]})));
write('materials',[{id:'cable',name:'Kabel',uom:'m',qty:100,price:2,lastFullQty:100},{id:'doza-a',name:'Doza fi60',uom:'kos',qty:3,price:1},{id:'doza-b',name:'Doza fi60',uom:'kos',qty:4,price:2}]);
write('finance_settings',{companyName:'HOUSETECH',address:'Fužine 134',post:'1241 Kamnik',companyVat:'SI31875327',email:'info@housetech.si',payroll:{members:{'sp@test.local':{hourlyRate:15}}}});
const secret='settlement-e2e-local-only-secret';
let child,browser,base,logs='';
async function request(url,{email='owner@test.local',method='GET',body}={}){
 const token=jwt.sign({sub:email,roles:users[email].roles,ver:0,scope:'access'},secret,{expiresIn:'10m'});
 const res=await fetch(base+url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 return {status:res.status,data:res.headers.get('content-type')?.includes('json')?await res.json():Buffer.from(await res.arrayBuffer())};
}
(async()=>{
 const port=await new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});base='http://127.0.0.1:'+port;
 child=spawn(process.execPath,['server/server.js'],{cwd:root,env:{...process.env,DATA_DIR:dir,PORT:String(port),NODE_ENV:'test',DATA_BACKEND:'local',ONEDRIVE_CLIENT_ID:'',LOCAL_AI_URL:'',LOCAL_SPEECH_URL:'',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',CORS_ORIGIN:base,PUBLIC_URL:base,WEB_DIR:path.join(root,'web')},windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
 for(let i=0;i<400;i++){if(child.exitCode!==null)throw new Error('Test server exited: '+logs);try{await fetch(base+'/Finance.html');break;}catch{await new Promise(r=>setTimeout(r,100));}}

 assert.equal((await request('/materials/in',{email:'student@test.local',method:'POST',body:{name:'Kabel',qty:1}})).status,201);
 assert.equal((await request('/materials/out',{email:'student@test.local',method:'POST',body:{id:'cable',qty:1}})).status,201);
 assert.equal((await request('/materials/cable/nfc',{email:'student@test.local'})).status,403);
 assert.equal((await request('/materials/cable/nfc',{email:'employee@test.local'})).status,403);
 const nfcTarget=await request('/materials/cable/nfc');assert.equal(nfcTarget.status,200);assert.equal(nfcTarget.data.url,base+'/nfc/material/cable');
 assert.equal((await request('/materials/in',{email:'employee@test.local',method:'POST',body:{name:'Nov artikel',qty:1}})).status,403);
 assert.equal((await request('/materials/out',{email:'sp@test.local',method:'POST',body:{id:'cable',qty:101}})).status,400);
 assert.equal((await request('/finance/v5/materials/review',{email:'employee@test.local',method:'POST',body:{useAI:false}})).status,403);
 let materialReview=await request('/finance/v5/materials/review',{method:'POST',body:{useAI:false}});assert.equal(materialReview.status,200,JSON.stringify(materialReview.data));
 let duplicate=materialReview.data.proposals.find(p=>p.materialIds.includes('doza-a'));assert.equal(duplicate.qty,7);assert.equal(duplicate.materialIds.length,2);
 await request('/materials/in',{method:'POST',body:{name:'Doza fi60',qty:1,uom:'kos'}});
 assert.equal((await request('/finance/v5/materials/apply',{method:'POST',body:{reviewId:materialReview.data.id,selectedIds:[duplicate.id],confirmed:true}})).status,400);
 materialReview=await request('/finance/v5/materials/review',{method:'POST',body:{useAI:false}});duplicate=materialReview.data.proposals.find(p=>p.materialIds.includes('doza-a'));
 const applied=await request('/finance/v5/materials/apply',{method:'POST',body:{reviewId:materialReview.data.id,selectedIds:[duplicate.id],confirmed:true}});assert.equal(applied.status,200,JSON.stringify(applied.data));
 assert.equal((await request('/materials')).data.filter(m=>m.name==='Doza fi60').length,1);
 assert.equal((await request('/materials')).data.find(m=>m.name==='Doza fi60').qty,8);
 assert.equal((await request('/materials/out',{email:'employee@test.local',method:'POST',body:{id:'doza-b',qty:1}})).status,201);
 assert.equal((await request('/materials/in',{email:'employee@test.local',method:'POST',body:{name:'Doza fi60',qty:1,uom:'kos'}})).status,201);
 assert.equal((await request('/leaves',{email:'sp@test.local',method:'POST',body:{type:'leave',from:'2026-10-29'}})).status,403);
 assert.equal((await request('/finance/work-settlements',{email:'sp@test.local'})).status,403);
 const newJob={projectId:'p',hours:8,dateISO:'2026-10-23',timeFrom:'08:00',timeTo:'16:00',objectEntries:[
  {objectId:'a',activity:'Vezava vtičnic in pregled razdelilca',materials:[{name:'Kabel',qty:3,uom:'m'}]},
  {objectId:'b',activity:'Montaža luči v garaži',materials:[{name:'Lastni kabel',qty:10,uom:'m',ownership:'own',price:3,ownerEmail:'forged'}]}
 ]};
 assert.equal((await request('/jobs',{email:'employee@test.local',method:'POST',body:newJob})).status,400);
 const created=await request('/jobs',{email:'sp@test.local',method:'POST',body:newJob});assert.equal(created.status,201,JSON.stringify(created.data));const job=created.data;
 assert.equal(job.materials.find(m=>m.ownership==='own').ownerEmail,'sp@test.local');
 const stock=await request('/materials');assert.equal(stock.data.find(m=>m.id==='cable').qty,97);assert.equal(stock.data.some(m=>m.name==='Lastni kabel'),false);
 const edited=await request('/jobs/'+job.id,{email:'sp@test.local',method:'PUT',body:{...newJob,hours:7,timeTo:'15:00'}});assert.equal(edited.status,200,JSON.stringify(edited.data));
 assert.equal((await request('/materials')).data.find(m=>m.id==='cable').qty,97);
 const input={kind:'people',email:'sp@test.local',from:'2026-10-01',to:'2026-10-31'};
 const result=await request('/finance/work-settlements',{method:'POST',body:input});assert.equal(result.status,201,JSON.stringify(result.data));assert.equal(result.data.totals.total,135);
 const excel=await request('/finance/work-settlements/'+result.data.id+'/excel');assert.equal(excel.status,200);assert.equal(excel.data.subarray(0,2).toString(),'PK');
 fs.writeFileSync(path.join(output,'people.xlsx'),excel.data);
 // Snapshot remains unchanged after another journal edit.
 await request('/jobs/'+job.id,{email:'sp@test.local',method:'PUT',body:{...newJob,hours:6,timeTo:'14:00'}});
 assert.equal((await request('/finance/work-settlements/'+result.data.id)).data.totals.total,135);
 const projectInput={kind:'projects',projectId:'p',objectIds:['b'],from:'2026-10-01',to:'2026-10-31',workQuantities:{['work:'+job.id+':b']:1},workPrices:{['work:'+job.id+':b']:80}};
 const projectResult=await request('/finance/work-settlements',{method:'POST',body:projectInput});assert.equal(projectResult.status,201,JSON.stringify(projectResult.data));assert.equal(projectResult.data.totals.total,110);
 const v5Input={kind:'MATERIAL',description:'Vtičnica',qty:8,uom:'kos',price:5,taxCategory:'goods'};
 const v5Pzi=await request('/finance/v5/pzi',{method:'POST',body:{projectId:'p',objectId:'a',name:'PZI test',items:[v5Input]}});assert.equal(v5Pzi.status,201,JSON.stringify(v5Pzi.data));
 const pziId=v5Pzi.data.id,line=v5Pzi.data.items[0].id;
 assert.equal((await request('/finance/v5/pzi/'+pziId+'/document',{method:'POST',body:{type:'invoice',customerId:'customer'}})).status,400);
 assert.equal((await request('/finance/v5/pzi/'+pziId,{method:'PATCH',body:{items:[{id:line,qty:8,executedQty:6,price:5,confirmed:true}]}})).status,200);
 const taxProfile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
 const inv=await request('/finance/v5/pzi/'+pziId+'/document',{method:'POST',body:{type:'invoice',customerId:'customer',taxProfile}});assert.equal(inv.status,200,JSON.stringify(inv.data));assert.equal(inv.data.items[0].qty,6);assert.equal(inv.data.totals.gross,36.6);
 assert.equal((await request('/finance/v5/pzi/'+pziId+'/document',{method:'POST',body:{type:'invoice',customerId:'customer',taxProfile}})).status,400);
 const oldDocs=(await request('/finance/docs')).data;const issue=oldDocs.map(d=>d.id===inv.data.id?{...d,no:'TEST/2026',status:'Izdano'}:d);
 const issued=await request('/finance/docs',{method:'PUT',body:issue});assert.equal(issued.status,200,JSON.stringify(issued.data));
 const paidAdvance={id:'advance-test',type:'advance',status:'Plačano',no:'ADV-TEST/2026',date:'2026-10-25',customer:{id:'customer',name:'Testna stranka'},projectId:'p',taxProfile,items:[{id:'advance-line',desc:'Avans',qty:1,uom:'kpl',price:5,vat:22,taxCategory:'goods'}]};
 const advanceSaved=await request('/finance/docs',{method:'PUT',body:[...issued.data,paidAdvance]});assert.equal(advanceSaved.status,200,JSON.stringify(advanceSaved.data));
 const finalDraft=await request('/finance/v5/quote-document',{method:'POST',body:{confirmed:true,requestId:'advance-flow-test',type:'invoice',customerId:'customer',projectId:'p',taxProfile,items:[{description:'Material',kind:'MATERIAL',qty:1,uom:'kos',price:10,taxCategory:'goods'}]}});assert.equal(finalDraft.status,200);assert.equal(finalDraft.data.totals.gross,12.2);
 const finalDocs=(await request('/finance/docs')).data.map(d=>d.id===finalDraft.data.id?{...d,no:'FINAL-TEST/2026',status:'Izdano',advanceDocIds:['advance-test']}:d);
 const finalSaved=await request('/finance/docs',{method:'PUT',body:finalDocs});assert.equal(finalSaved.status,200,JSON.stringify(finalSaved.data));assert.equal(finalSaved.data.find(d=>d.id===finalDraft.data.id).totals.gross,6.1);
 assert.equal((await request('/finance/next-number?type=invoice&year=2026')).data.no,'001/2026');assert.equal((await request('/finance/next-number?type=invoice&year=2027')).data.no,'001/2027');assert.equal((await request('/finance/next-number?type=invoice&year=2026')).data.no,'002/2026');assert.equal((await request('/finance/next-number?type=invoice&year=2027')).data.no,'002/2027');assert.equal((await request('/finance/next-number?type=invoice&year=bad')).status,400);
 const bankToken=jwt.sign({sub:'owner@test.local',roles:['Owner'],ver:0,scope:'access'},secret,{expiresIn:'10m'}),bankForm=new FormData();bankForm.append('statement',new Blob(['Datum;Znesek;Lastni IBAN;Banka;IBAN partnerja;Končno stanje\n01.11.2026;-10;SI56191000000123456;DH;SI56031000000987654;990\n01.11.2026;-20;SI56031000000123456;OTP;SI56191000000987654;1980']), 'banke.csv');const bankResponse=await fetch(base+'/finance/bank/import',{method:'POST',headers:{Authorization:'Bearer '+bankToken},body:bankForm}),bankPreview=await bankResponse.json();assert.equal(bankResponse.status,200,JSON.stringify(bankPreview));assert.equal(bankPreview.transactions.length,2);assert.equal((await request('/finance/bank/commit',{method:'POST',body:bankPreview})).status,200);assert.equal((await request('/finance/accounts')).data.totals.EUR.total,2970);assert.equal((await request('/finance/accounts',{method:'POST',body:{name:'Gotovina',kind:'cash',closingBalance:20,balanceDate:'2026-11-01'}})).data.totals.EUR.total,2990);assert.equal((await request('/finance/bank/commit',{method:'POST',body:bankPreview})).data.added,0);
 const storedPdf=await request('/finance/docs/'+inv.data.id+'/pdf');assert.equal(storedPdf.status,200);assert.equal(storedPdf.data.subarray(0,4).toString(),'%PDF');fs.writeFileSync(path.join(output,'server-document.pdf'),storedPdf.data);
 const resources={workers:{'employee@test.local':{skills:['elektro']},'student@test.local':{skills:['elektro']}},locations:{p:{lat:46.2,lng:14.6}}};
 assert.equal((await request('/finance/v5/resources',{method:'PUT',body:resources})).status,200);
 const planResult=await request('/finance/v5/plan',{method:'POST',body:{days:['2026-11-02'],taskDetails:{todo:{hours:2,requiredSkill:'elektro',easyQuick:false}}}});assert.equal(planResult.status,200,JSON.stringify(planResult.data));assert.equal(planResult.data.assignments[0].people.length,2);
 assert.equal((await request('/finance/v5/plan/'+planResult.data.id+'/confirm',{method:'POST',body:{confirmed:true}})).status,200);
 assert.ok(JSON.parse(fs.readFileSync(path.join(dir,'workplans/plan-2026-11.json'))).days['2026-11-02'].length);
 assert.equal((await request('/finance/v5/workspace',{email:'sp@test.local'})).status,403);

 const todoA=await request('/projects/p/todos',{method:'POST',body:{text:'Naloga samo hiša',objectId:'a',priority:'Visoka'}}),todoB=await request('/projects/p/todos',{method:'POST',body:{text:'Naloga samo garaža',objectId:'b',priority:'Srednja'}});assert.equal(todoA.status,201);assert.equal(todoB.status,201);
 const scoped=await request('/workplan/todos?planId=not-saved&projectId=p&objectId=a');assert.equal(scoped.status,200);assert.ok(scoped.data.some(t=>t.id===todoA.data.id));assert.ok(!scoped.data.some(t=>t.id===todoB.data.id));
 const privateTasks=await request('/workplan/todos?planId=not-saved&projectId=p&objectId=a',{email:'employee@test.local'});assert.ok(!privateTasks.data.some(t=>t.id===todoA.data.id));
 const automatic=await request('/finance/v5/plan',{method:'POST',body:{days:[],useAI:false,taskDetails:{[todoA.data.id]:{hours:1},[todoB.data.id]:{hours:1}}}});assert.equal(automatic.status,200,JSON.stringify(automatic.data));assert.equal(automatic.data.automaticDays,true);assert.equal(automatic.data.days.length,10);assert.ok(automatic.data.assignments.some(a=>a.objectId==='a'));assert.ok(!automatic.data.assignments.some(a=>a.taskId==='todo'));
 assert.ok(automatic.data.assignments.every(a=>!a.people.includes('owner@test.local')));
 const leave=await request('/leaves',{email:'employee@test.local',method:'POST',body:{type:'leave',from:'2026-11-03',to:'2026-11-03'}});assert.equal(leave.status,201);assert.equal((await request('/leaves/'+leave.data.id,{method:'PATCH',body:{status:'approved'}})).status,200);
 const leavePlan=await request('/finance/v5/plan',{method:'POST',body:{days:['2026-11-03'],taskDetails:{[todoA.data.id]:{hours:1,requiredSkill:'elektro'},[todoB.data.id]:{hours:1,requiredSkill:'elektro'}}}});assert.equal(leavePlan.status,200);assert.equal(leavePlan.data.assignments.length,0);
 assert.equal((await request('/finance/v5/imports/workspace',{email:'sp@test.local'})).status,403);
 browser=await chromium.launch({headless:true,channel:'msedge'});
 const context=await browser.newContext({viewport:{width:1440,height:1100},locale:'sl-SI',timezoneId:'Europe/Ljubljana'});
 const token=jwt.sign({sub:'owner@test.local',roles:['Owner'],ver:0,scope:'access'},secret,{expiresIn:'10m'});
 await context.addInitScript(({token})=>{localStorage.setItem('jwt',token);localStorage.setItem('me',JSON.stringify({email:'owner@test.local',name:'Lastnik',roles:['Owner']}));},{token});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/Finance.html');await page.locator('#appShell:not(.hidden)').waitFor();
 await page.locator('[data-view="settlements"]').click();
 await page.locator('#settleHistory [data-settlement]').first().waitFor();
 await page.locator('#settleHistory [data-settlement]').filter({hasText:'Obračun ljudi'}).click();
 await page.locator('#settlePreview').getByText('SHRANJENO',{exact:true}).waitFor();
 assert.match(await page.locator('#settlePreview').innerText(),/Žiga s\.p\./);
 await page.screenshot({path:path.join(output,'finance-desktop.png'),fullPage:true});
 const pdfDownload=page.waitForEvent('download');await page.locator('#settlePdf').click();const download=await pdfDownload;await download.saveAs(path.join(output,'people.pdf'));
 // Build and price a project subset through the actual UI.
 await page.locator('#settleProject').selectOption('p');await page.locator('#settleAllObjects').uncheck();
  await page.locator('#settleFrom').fill('2026-10-01');await page.locator('#settleTo').fill('2026-10-31');
 await page.locator('#settleObjects input[value="a"]').uncheck();
 await page.locator('#settleBuild').click();await page.locator('[data-settle-price="work"]').waitFor();const previewDownload=page.waitForEvent('download');assert.equal(await page.locator('#settlePdf').isDisabled(),false);await page.locator('#settlePdf').click();await(await previewDownload).saveAs(path.join(output,'settlement-preview.pdf'));
 const qtyUpdated=page.waitForResponse(r=>r.url().endsWith('/work-settlements/preview'));await page.locator('[data-settle-price="quantity"]').fill('1');await page.locator('[data-settle-price="quantity"]').press('Tab');await qtyUpdated;
 await page.locator('[data-settle-price="work"]').fill('80');await page.locator('[data-settle-price="work"]').press('Tab');
 await page.locator('#settleSave:not([disabled])').waitFor();await page.locator('#settleSave').click();await page.locator('#settlePreview').getByText('SHRANJENO',{exact:true}).waitFor();
 assert.match(await page.locator('#settlePreview').innerText(),/110/);
 const projectPdf=page.waitForEvent('download');await page.locator('#settlePdf').click();await(await projectPdf).saveAs(path.join(output,'project.pdf'));
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(output,'finance-mobile.png'),fullPage:true});
 assert.deepEqual(errors,[]);
 await page.setViewportSize({width:1440,height:1100});await page.locator('[data-view="v5"]').click();
 await page.locator('#v5Status').filter({hasText:'5.0.0'}).waitFor({state:'attached'});
 await page.locator('#v5Customer').selectOption('customer');await page.locator('#v5Project').selectOption('p');
 await page.locator('#v5Labour').selectOption('yes');await page.locator('#v5Notes').fill('12 kos montaža doz fi60\n8 kos montaža in vezava vtičnice');
 await page.locator('#v5Interpret').click();await page.locator('#v5Items tr').nth(1).waitFor();
 assert.equal(await page.locator('#v5Items tr').count(),2);
 await page.screenshot({path:path.join(output,'v5-wizard.png'),fullPage:true});
 const preview=await context.newPage();await preview.goto(base+'/docflow/document-preview.html?mode=saved&id='+inv.data.id);await preview.locator('#itemsBody tr').waitFor();
 await preview.screenshot({path:path.join(output,'v5-document.png'),fullPage:true});await preview.pdf({path:path.join(output,'v5-invoice.pdf'),format:'A4',printBackground:true});
 assert.equal(errors.length,0,errors.join('; '));

 await page.locator('[data-view="planning"]').click();await page.locator('#view-planning > details > summary').click();assert.equal(await page.locator('#v5Workers [data-worker="owner@test.local"]').count(),0);assert.ok((await page.locator('#v5Workers [data-worker="employee@test.local"]').textContent()).includes('2026-11-03'));const location=page.locator('#v5Locations [data-location="p"]');assert.equal(await location.locator('[data-address]').inputValue(),'Testna ulica 1, Ljubljana');await page.route('**/finance/v5/locations/search',route=>route.fulfill({json:[{lat:46.2,lng:14.6,label:'Potrjen testni naslov',address:'Testna ulica 1, Ljubljana',source:'test'}]}));await location.locator('[data-find-address]').click();await location.locator('[data-address-results] option[value="0"]').waitFor({state:'attached'});await location.locator('[data-address-results]').selectOption('0');const savedLocations=page.waitForResponse(r=>r.url().endsWith('/v5/resources')&&r.request().method()==='PUT');await page.locator('#v5SaveResources').click();assert.equal((await savedLocations).status(),200);assert.equal((await request('/finance/v5/workspace')).data.resources.locations.p.label,'Potrjen testni naslov');await page.screenshot({path:path.join(output,'planning-v5.png'),fullPage:true});
 await page.locator('[data-view="payroll"]').click();
 await page.locator('#payrollMonth').fill('2026-11');await page.locator('#payrollMonth').dispatchEvent('change');
 await page.waitForFunction(()=>document.querySelector('#payrollBody tr[data-email="sp@test.local"] td:nth-child(5)')?.textContent==='0');
 await page.locator('#payrollMonth').fill('2026-10');await page.locator('#payrollMonth').dispatchEvent('change');
 await page.waitForFunction(()=>document.querySelector('#payrollBody tr[data-email="sp@test.local"] td:nth-child(5)')?.textContent==='6');const payrollRow=page.locator('#payrollBody tr[data-email="sp@test.local"]');await payrollRow.locator('[data-k=mealPerDay]').fill('7,5');await payrollRow.locator('[data-k=mealMinHours]').fill('4');await payrollRow.locator('[data-k=commuteKm]').fill('20');await payrollRow.locator('[data-k=kmRate]').fill('0,21');assert.ok((await payrollRow.locator('[data-benefit-meal]').textContent()).includes('7,50'));assert.ok((await payrollRow.locator('[data-benefit-transport]').textContent()).includes('40 km'));assert.ok((await payrollRow.locator('td:last-child').textContent()).includes('135,90'));await page.screenshot({path:path.join(output,'payroll-v5.png'),fullPage:true});
 await page.locator('[data-view="catalog"]').click();await page.getByText('AI pregled materialov in povezava s cenikom',{exact:true}).click();
 await page.locator('#v5MaterialUseAI').uncheck();await page.locator('#v5ReviewMaterials').click();
 await page.locator('#v5MaterialRows input[type=checkbox]').first().waitFor();
 assert.equal(await page.locator('#v5MaterialRows input:checked').count(),0);
 // Contractor journal UI exposes own materials and hides leave controls.
 const workerContext=await browser.newContext({viewport:{width:1100,height:900}});
 const workerToken=jwt.sign({sub:'sp@test.local',roles:['sp'],ver:0,scope:'access'},secret,{expiresIn:'10m'});
 await workerContext.addInitScript(token=>{localStorage.setItem('jwt',token);localStorage.setItem('me',JSON.stringify({email:'sp@test.local',name:'Žiga s.p.',roles:['sp']}));},workerToken);
 const workerPage=await workerContext.newPage();await workerPage.goto(base+'/index.html');
 await workerPage.locator('[data-tab="jobs"]').waitFor();
 await workerPage.waitForFunction(()=>document.getElementById('btnLeave').classList.contains('hidden'));
 assert.equal(await workerPage.locator('#btnSick').isVisible(),false);
  await workerPage.locator('[data-tab="jobs"]').click();
  await workerPage.locator('#logProject').selectOption('p');
  await workerPage.locator('#logObjectPicker input[value="a"]').check();
  await workerPage.locator('#logObjectEntries textarea').fill('Delo z lastnim materialom');
  await workerPage.locator('#logObjectEntries input[type=checkbox]').check();
  await workerPage.locator('#logObjectEntries input[oninput*="name"]').fill('Lastne sponke');
  await workerPage.locator('#logObjectEntries input[oninput*="qty"]').fill('4');
  assert.equal(await workerPage.locator('#logObjectEntries input[oninput*="price"]').count(),0);
  await workerPage.screenshot({path:path.join(output,'sp-moj-material.png'),fullPage:true});
  await workerPage.locator('#logTimeFrom').fill('08:00');await workerPage.locator('#logTimeTo').fill('10:00');
  await workerPage.locator('#logDate').fill('2026-10-24');
  const journalSaved=workerPage.waitForResponse(r=>r.url().endsWith('/jobs')&&r.request().method()==='POST');
  await workerPage.locator('#addLog').click();assert.equal((await journalSaved).status(),201);
  assert.equal((await request('/materials')).data.find(m=>m.id==='cable').qty,97);

 const employeeContext=await browser.newContext({viewport:{width:1100,height:900}}),employeeToken=jwt.sign({sub:'employee@test.local',roles:['zaposlen'],ver:0,scope:'access'},secret,{expiresIn:'10m'});
 await employeeContext.addInitScript(token=>{localStorage.setItem('jwt',token);localStorage.setItem('me',JSON.stringify({email:'employee@test.local',roles:['zaposlen']}));},employeeToken);
 const employeePage=await employeeContext.newPage();await employeePage.goto(base+'/index.html');await employeePage.locator('[data-tab="jobs"]').click();await employeePage.locator('#logProject').selectOption('p');await employeePage.locator('#logObjectPicker input[value="a"]').check();
 assert.equal(await employeePage.locator('#logObjectEntries input[type=checkbox]').count(),0);

 // Fresh project selectors stay empty; NFC writes a server-generated standard URL record.
 const ownerPage=await context.newPage();await ownerPage.addInitScript(()=>{window.NDEFReader=class{async write(message){window.__nfcWritten=message;}};});
 const jobRequests=[];ownerPage.on('request',r=>{if(r.url().includes('/jobs?page='))jobRequests.push(r.url());});await ownerPage.goto(base+'/index.html');await ownerPage.locator('[data-tab="jobs"]').click();await ownerPage.locator('#pager-jobs').waitFor();assert.equal(await ownerPage.locator('#logList > div').count(),25);assert.ok(jobRequests.every(u=>/page=[12]&limit=25/.test(u)));await ownerPage.locator('#pager-jobs').getByRole('button',{name:'Naslednja →'}).click();await ownerPage.waitForFunction(()=>document.getElementById('pager-jobs').textContent.includes('2 /'));assert.equal(await ownerPage.locator('#logList > div').count(),25);
 assert.equal(await ownerPage.locator('#logProject').inputValue(),'');
 await ownerPage.evaluate(()=>qjOpen());assert.equal(await ownerPage.locator('#qjProject').inputValue(),'');await ownerPage.evaluate(()=>qjClose());
 await ownerPage.locator('[data-tab="material"]').click();await ownerPage.locator('#matTbody tr').first().waitFor();
 assert.equal(await ownerPage.locator('#matTbody').getByText('Kopiraj',{exact:true}).count(),0);
 await ownerPage.locator('#matTbody').getByRole('button',{name:'Zapiši NFC',exact:true}).first().click();await ownerPage.locator('#nfcWriteStart:not([disabled])').waitFor();await ownerPage.locator('#nfcWriteStart').click();
 await ownerPage.waitForFunction(()=>document.getElementById('nfcWriteStatus').textContent.includes('uspešno'));
 const written=await ownerPage.evaluate(()=>window.__nfcWritten);assert.equal(written.records[0].recordType,'url');assert.ok(written.records[0].data.startsWith(base+'/nfc/material/'));
 await ownerPage.evaluate(()=>closeMaterialNfc());
 await ownerPage.evaluate(()=>{delete window.NDEFReader;});await ownerPage.locator('#matTbody').getByRole('button',{name:'Zapiši NFC',exact:true}).first().click();assert.ok((await ownerPage.locator('#nfcWriteStatus').textContent()).includes('Chrome na Android'));assert.equal(await ownerPage.locator('#nfcWriteStart').isDisabled(),true);await ownerPage.evaluate(()=>closeMaterialNfc());
 await employeePage.locator('[data-tab="material"]').click();await employeePage.locator('#matTbody tr').first().waitFor();
 assert.equal(await employeePage.locator('#matTbody').getByRole('button',{name:'Zapiši NFC',exact:true}).count(),0);
 assert.equal(await employeePage.locator('#matEditBtn').isVisible(),false);assert.ok(await employeePage.locator('#matTbody').getByRole('button',{name:'+ Zaloga',exact:true}).count()>0);
 await page.locator('[data-view="settings"]').click();assert.equal(await page.locator('#aiRulesPanel').getAttribute('open'),null);assert.equal(await page.locator('#aiRulesList').isVisible(),false);
 await page.locator('#aiRulesPanel summary').click();await page.locator('#aiRulesSearch').fill('ni takega pravila xyz');assert.ok((await page.locator('#aiRulesList').textContent()).includes('Ni pravil'));
 await page.locator('[data-view="catalog"]').click();await page.locator('#catalogSearch').fill('Doza fi60');await page.waitForFunction(()=>document.querySelectorAll('#materialsBody tr').length===1&&document.getElementById('materialsBody').textContent.includes('Doza fi60'));
 await page.screenshot({path:path.join(output,'finance-catalog-clean.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.locator('#financeMenuToggle').click();await page.locator('[data-view="docs"]').click();assert.equal(await page.locator('#financeMenuToggle').getAttribute('aria-expanded'),'false');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));await page.screenshot({path:path.join(output,'finance-mobile-clean.png'),fullPage:true});
 assert.equal(errors.length,0,errors.join('; '));

 await ownerPage.evaluate(()=>openPlanModal('2026-11-03'));await ownerPage.locator('#pmProject').selectOption('p');await ownerPage.locator('#pmObject').selectOption('a');await ownerPage.waitForFunction(()=>document.getElementById('pmTodoList').textContent.includes('Naloga samo hiša'));assert.ok(!(await ownerPage.locator('#pmTodoList').textContent()).includes('Naloga samo garaža'));const picked=ownerPage.locator('#pmTodoList li').filter({hasText:'Naloga samo hiša'}).locator('input[type=checkbox]');await picked.check();assert.ok((await ownerPage.locator('#pmNotes').inputValue()).includes('To-Do: Naloga samo hiša'));assert.equal((await request('/workplan/todos?planId=not-saved&projectId=p&objectId=a')).data.find(t=>t.id===todoA.data.id).done,false);await picked.uncheck();assert.ok(!(await ownerPage.locator('#pmNotes').inputValue()).includes('To-Do: Naloga samo hiša'));await ownerPage.evaluate(()=>closePlanModal());
 // Customer import is exercised through the actual file picker and confirmed preview.
 await page.setViewportSize({width:1440,height:1100});await page.locator('[data-view="customers"]').click();
 const XLSX=require('@e965/xlsx'),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Naziv','Davčna številka','Naslov','Email'],['Nova testna stranka','SI11223344','Testna ulica 1','nova@example.si']]),'Stranke');const customerBytes=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
 await page.locator('#customerImportFile').setInputFiles({name:'stranke.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:customerBytes});await page.locator('#inboundPreview tbody tr').waitFor();await page.locator('#inboundSelect').click();await page.locator('#inboundConfirmed').check();const imported=page.waitForResponse(r=>r.url().endsWith('/imports/apply'));await page.locator('#inboundApply').click();assert.equal((await imported).status(),200);await page.waitForFunction(()=>document.getElementById('inboundProgress').textContent.includes('Uvoženih: 1'));
 const importedCustomers=(await request('/finance/customers')).data;assert.ok(importedCustomers.some(c=>c.name==='Nova testna stranka'&&c.vatStatus==='unverified'));assert.ok(importedCustomers.some(c=>c.id==='customer'));assert.equal(errors.length,0,errors.join('; '));
 await page.screenshot({path:path.join(output,'customer-import.png'),fullPage:true});
 await ownerPage.goto(base+'/nfc/material/cable');await ownerPage.locator('#nfcPendingModal:not(.hidden)').waitFor();assert.ok(ownerPage.url().endsWith('/index.html'));await ownerPage.screenshot({path:path.join(output,'nfc-deeplink.png'),fullPage:true});
 await page.locator('[data-view="bank"]').click();assert.ok((await page.locator('#bankBalances').textContent()).includes('DH'));assert.ok((await page.locator('#bankBalances').textContent()).includes('OTP'));assert.ok((await page.locator('#bankBalances').textContent()).includes('Gotovina'));await page.screenshot({path:path.join(output,'business-bank.png'),fullPage:true});
 const setup=await request('/auth/2fa/setup');assert.equal(setup.status,200);await page.route('**/auth/2fa/status',route=>route.fulfill({json:{enabled:true,verified:false,setup_required:false}}));await page.reload();await page.locator('#twofaGate:not(.hidden)').waitFor();assert.equal(await page.locator('#twofaSetup').isVisible(),false);assert.equal(await page.locator('#twofaOtpAuth').isVisible(),false);await page.locator('#twofaResetRequest').click();await page.waitForFunction(()=>document.getElementById('twofaResetRequest').disabled);assert.equal((await request('/auth/2fa/status')).data.reset_requested,true);await page.screenshot({path:path.join(output,'2fa-existing.png'),fullPage:true});
 console.log(JSON.stringify({checks:'API, own stock, leave restrictions, role access, snapshots, project subset, browser, Excel and PDF passed',output}));
})().catch(e=>{console.error(e.stack);if(e.cause)console.error(e.cause);console.error(logs.slice(-2500));process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close();if(child){const ended=new Promise(resolve=>child.once('exit',resolve));child.kill();await Promise.race([ended,new Promise(r=>setTimeout(r,3000))]);}
 fs.rmSync(dir,{recursive:true,force:true});
});
