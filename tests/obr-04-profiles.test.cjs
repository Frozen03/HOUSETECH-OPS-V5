const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const {compile}=require('../server/settlement-editor');
const profiles=require('../server/settlement-profiles');
const pdf=require('../server/settlement-pdf');
const excel=require('../server/settlement-excel');
const ExcelJS=require('exceljs');
const {PDFParse}=require('pdf-parse');
const root=path.resolve(__dirname,'..');
const company={name:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana'};
const NOTE='NOTRANJA-OPOMBA-XY';
const HIDDEN='SKRITI-DODATEK';
const FIXED='FIKSNO-A-64';

function sample(){
  return compile({
    mode:'people', periodFrom:'2026-05-01', periodTo:'2026-05-31', title:'Obračun ljudi', notes:NOTE,
    people:[{name:'Delavec A'},{name:'Delavec B'}],
    hours:[
      {id:'a1', person:'Delavec A', personEmail:'delavec.a@example.invalid', hours:4, purchaseUnit:7.13, saleUnit:25, description:'Montaža A', project:'Projekt Test 1', site:'Objekt Test 1', date:'2026-05-04', billable:true, selected:true},
      {id:'b1', person:'Delavec B', personEmail:'delavec.b@example.invalid', hours:3, purchaseUnit:8.17, saleUnit:30, description:'Montaža B', project:'Projekt Test 1', site:'Objekt Test 1', date:'2026-05-04', billable:false}
    ],
    materials:[{id:'m1', description:'Kabel test', person:'Delavec A', personEmail:'delavec.a@example.invalid', qty:2, uom:'m', purchaseUnit:1.5, saleUnit:6, project:'Projekt Test 1', site:'Objekt Test 1', date:'2026-05-04', billable:true, selected:true}],
    additions:[{person:'Delavec B', personEmail:'delavec.b@example.invalid', description:HIDDEN, amount:4.41, kind:'dodatek'}],
    fixedPayments:[{person:'Delavec A', personEmail:'delavec.a@example.invalid', description:FIXED, amount:64.25}]
  });
}
function absent(text, needles){for(const needle of needles) assert.equal(text.includes(needle), false, needle);}
function cellsOf(workbook){
  const values=[];
  workbook.eachSheet(sheet=>sheet.eachRow(row=>row.eachCell(cell=>{
    const value=cell.value&&typeof cell.value==='object'&&'result' in cell.value?cell.value.result:cell.value;
    values.push(String(value??''));
  })));
  return values.join('\n');
}
async function rendered(view){
  const doc=pdf.create({...view, number:'OBR-2026-9901'}, company);
  const bytes=Buffer.from(doc.output('arraybuffer'));
  const parser=new PDFParse({data:bytes});
  try{const text=await parser.getText(); return {pdf:text.text, bytes};}finally{await parser.destroy();}
}

test('OBR-04 profiles redact excluded data and groups reconcile', async()=>{
  const doc={...sample(), number:'OBR-2026-9901'};
  assert.equal(doc.hours[0].billable, true);
  assert.equal(doc.hours[1].billable, false);
  const ceo=profiles.project(doc,{profile:'ceo', groupBy:'person'});
  assert.equal(round(ceo.groups.reduce((sum,row)=>sum+row.total,0)), pdf.figures(ceo).grand);
  for(const groupBy of ['person','project','site','date']){
    const view=profiles.project(doc,{profile:'ceo', groupBy});
    assert.equal(round(view.groups.reduce((sum,row)=>sum+row.total,0)), pdf.figures(view).grand);
  }
  assert.throws(()=>profiles.project(doc,{profile:'unknown'}), /Neznan profil/);
  assert.throws(()=>profiles.project(doc,{profile:'ceo', groupBy:'team'}), /Neznano grupiranje/);
  const accounting=profiles.project(doc,{profile:'racunovodstvo'});
  assert.equal(accounting.notes,'');
  assert.equal(JSON.stringify(accounting).includes(NOTE), false);
  assert.equal(JSON.stringify(accounting).includes('Delavec B'), true);
  assert.equal(accounting.totals.purchaseTotal, doc.totals.purchaseTotal);
  const individual=profiles.project(doc,{profile:'posameznik', person:{email:'delavec.a@example.invalid'}});
  const individualText=JSON.stringify(individual);
  absent(individualText, ['Delavec B', HIDDEN, '8.17', '7.13', NOTE, 'margin', 'purchaseTotal', 'purchaseUnit']);
  assert.equal(individual.hours.length, 1);
  assert.equal(individual.hours[0].saleUnit, 25);
  const external=profiles.project(doc,{profile:'zunanji', external:{showHours:true, showMaterials:true, showPrices:true, showNotes:true, showPeopleNames:true}});
  const externalText=JSON.stringify(external);
  absent(externalText, ['7.13', '8.17', HIDDEN, FIXED, 'margin', 'purchaseTotal', 'purchaseUnit']);
  assert.equal(external.notes, NOTE);
  assert.equal(externalText.includes('Delavec B'), true);
  const shared=compile({mode:'people',periodFrom:'2026-05-01',periodTo:'2026-05-31',hours:[
    {person:'Delavec A',personEmail:'a1@example.invalid',hours:1,purchaseUnit:1,saleUnit:2,description:'VRSTICA-A1'},
    {person:'Delavec A',personEmail:'a2@example.invalid',hours:1,purchaseUnit:1,saleUnit:3,description:'VRSTICA-A2'}
  ]});
  const onlyA1=profiles.project(shared,{profile:'individual',person:{email:'a1@example.invalid',name:'Delavec A'}});
  assert.equal(onlyA1.hours.length,1);
  assert.equal(onlyA1.hours[0].personEmail,'a1@example.invalid');
  absent(JSON.stringify(onlyA1), ['VRSTICA-A2','a2@example.invalid']);
  const hidden=profiles.project({...doc,createdBy:'owner@example.invalid',updatedBy:'racun@example.invalid',lockedBy:'owner@example.invalid'},{profile:'external'});
  const hiddenText=JSON.stringify(hidden);
  absent(hiddenText, ['Delavec A', 'Delavec B', NOTE, HIDDEN, FIXED, '7.13', '8.17', 'margin', 'purchase', 'createdBy', 'updatedBy', 'lockedBy', 'owner@example.invalid', 'racun@example.invalid']);
  const ceoFile=await rendered(ceo);
  assert.equal(ceoFile.pdf.includes(NOTE), true);
  assert.equal(ceoFile.pdf.includes('Delavec B'), true);
  const narrow=await rendered(individual);
  absent(narrow.pdf, ['Delavec B', HIDDEN, '7,13', '8,17', NOTE, 'Marža', 'Nabavni']);
  absent(narrow.bytes.toString('latin1'), ['Delavec B', NOTE, '7.13', '8.17']);
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(await excel.workbook(individual, company).xlsx.writeBuffer());
  absent(cellsOf(book), ['Delavec B', HIDDEN, '7.13', '8.17', NOTE, 'Marža', 'Nabavni']);
  const hiddenBook=Buffer.from(await excel.workbook(hidden, company).xlsx.writeBuffer());
  absent(hiddenBook.toString('utf8'), ['Delavec A', 'Delavec B', NOTE, HIDDEN, '7.13']);
  assert.equal(excel.plain('  =SUM(A1:A2)'), "'  =SUM(A1:A2)");
  assert.equal(excel.plain('\t=1+1'), "'\t=1+1");
  const invoice=profiles.invoiceFrom(doc, ['a1','m1']);
  assert.deepEqual(invoice.items.map(item=>item.price), [25, 6]);
  assert.equal(invoice.totals.net, 112);
  assert.equal(JSON.stringify(invoice).includes('7.13'), false);
  assert.throws(()=>profiles.invoiceFrom(doc, ['b1']), /ni zaračunljiva/);
  assert.throws(()=>profiles.invoiceFrom(doc, []), /vsaj eno/);
  assert.throws(()=>profiles.invoiceFrom(doc, ['missing']), /ne obstaja/);
});

test('OBR-04 profile routes keep excluded data out of files and leave the source untouched', {timeout:90000}, async()=>{
  const ui=fs.readFileSync(path.join(root,'web/obracun-editor.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const server=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
  assert.equal(ui.includes('innerHTML'), false);
  assert.match(ui, /CEO/);
  assert.match(html, /Ustvari račun iz izbranih/);
  assert.match(html, /id="authGate"/);
  assert.match(html, /id="twofaGate"/);
  assert.match(server, /app\.put\("\/finance\/docs"/);
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'obr04-'));
  const secret='synthetic-obr04-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const assigned=listener.address().port;listener.close(()=>resolve(assigned));});});
  const jobsFile=path.join(data,'jobs.json');
  const jobs=JSON.stringify([{id:'job-test-1', projectId:'proj-test-1', email:'delavec.a@example.invalid', employee:'Delavec A', hours:4, ts:Date.parse('2026-05-04T08:00:00Z'), dateISO:'2026-05-04'}]);
  fs.writeFileSync(jobsFile, jobs);
  fs.writeFileSync(path.join(data,'users.json'), JSON.stringify({
    'owner@example.invalid':{roles:['Owner'], name:'Owner'},
    'racun@example.invalid':{roles:['racunovodja'], name:'Racun'},
    'delavec.a@example.invalid':{roles:['zaposlen'], name:'Delavec A'},
    'tv@example.invalid':{roles:['TV zaslon'], name:'TV'}
  }));
  fs.writeFileSync(path.join(data,'projects.json'), '[]');
  fs.writeFileSync(path.join(data,'finance_settings.json'), JSON.stringify({companyName:'Testno podjetje d.o.o.', address:'Testna 1', post:'1000 Ljubljana'}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk;});
  child.stderr.on('data',chunk=>{logs+=chunk;});
  try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
    const token=email=>jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    async function call(email,url,body,method){
      const headers={};
      if(body!==undefined) headers['Content-Type']='application/json';
      if(email) headers.Authorization='Bearer '+token(email);
      const response=await fetch('http://127.0.0.1:'+port+url,{method:method||'GET',headers,body:body===undefined?undefined:JSON.stringify(body)});
      const buffer=Buffer.from(await response.arrayBuffer());
      let payload=buffer; try{payload=JSON.parse(buffer.toString());}catch{}
      return {status:response.status,data:payload,buffer};
    }
    const body={mode:'people',periodFrom:'2026-05-01',periodTo:'2026-05-31',notes:NOTE,hours:[
      {id:'a1',person:'Delavec A',personEmail:'delavec.a@example.invalid',hours:4,purchaseUnit:7.13,saleUnit:25,description:'Montaža A',project:'Projekt Test 1',site:'Objekt Test 1',date:'2026-05-04',billable:true},
      {id:'b1',person:'Delavec B',personEmail:'delavec.b@example.invalid',hours:3,purchaseUnit:8.17,saleUnit:30,description:'Montaža B',project:'Projekt Test 1',site:'Objekt Test 1',date:'2026-05-04',billable:false}
    ],materials:[{id:'m1',description:'Kabel test',person:'Delavec A',personEmail:'delavec.a@example.invalid',qty:2,uom:'m',purchaseUnit:1.5,saleUnit:6,project:'Projekt Test 1',site:'Objekt Test 1',date:'2026-05-04',billable:true}],additions:[{person:'Delavec B',personEmail:'delavec.b@example.invalid',description:HIDDEN,amount:4.41}],fixedPayments:[{person:'Delavec A',personEmail:'delavec.a@example.invalid',description:FIXED,amount:64.25}]};
    assert.equal((await call('','/finance/settlement-editor/missing/view?profile=ceo')).status,401);
    const created=await call('owner@example.invalid','/finance/settlement-editor',body,'POST');
    assert.equal(created.status,201,JSON.stringify(created.data));
    const id=created.data.id;
    const beforeSettlement=fs.readFileSync(path.join(data,'finance_settlement_editor.json'));
    const beforeJobs=fs.readFileSync(jobsFile);
    assert.equal((await call('racun@example.invalid','/finance/settlement-editor/'+id+'/view?profile=ceo')).status,403);
    assert.equal((await call('delavec.a@example.invalid','/finance/settlement-editor/'+id+'/view?profile=ceo')).status,403);
    assert.equal((await call('delavec.a@example.invalid','/finance/settlement-editor/'+id+'/view?profile=accounting')).status,403);
    assert.equal((await call('delavec.a@example.invalid','/finance/settlement-editor/'+id+'/excel?profile=external')).status,403);
    assert.equal((await call('tv@example.invalid','/finance/settlement-editor/'+id+'/view?profile=individual')).status,403);
    assert.equal((await call('owner@example.invalid','/finance/settlement-editor/'+id+'/view?profile=secret')).status,400);
    assert.equal((await call('owner@example.invalid','/finance/settlement-editor/'+id+'/view?profile=ceo&groupBy=nope')).status,400);
    const own=await call('delavec.a@example.invalid','/finance/settlement-editor/'+id+'/view?profile=individual&personEmail=delavec.b@example.invalid');
    assert.equal(own.status,200,JSON.stringify(own.data));
    absent(JSON.stringify(own.data), ['Delavec B', HIDDEN, '7.13', '8.17', NOTE]);
    const account=await call('racun@example.invalid','/finance/settlement-editor/'+id+'/view?profile=accounting&groupBy=project');
    assert.equal(account.status,200);
    assert.equal(account.data.notes,'');
    assert.equal(round(account.data.groups.reduce((sum,row)=>sum+row.total,0)), round(account.data.totals.saleTotal+account.data.totals.additions+account.data.totals.fixedPayments));
    const sheet=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/excel?profile=individual&personEmail=delavec.a@example.invalid');
    assert.equal(sheet.status,200);
    absent(sheet.buffer.toString('utf8'), ['Delavec B', HIDDEN, NOTE, '7.13']);
    const externalView=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/view?profile=external');
    assert.equal(externalView.status,200);
    absent(JSON.stringify(externalView.data), ['createdBy','updatedBy','lockedBy','owner@example.invalid']);
    const preview=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/pdf?profile=external');
    assert.equal(preview.status,200);
    const parser=new PDFParse({data:preview.buffer});
    try{const text=await parser.getText(); absent(text.text, ['Delavec A','Delavec B',NOTE,HIDDEN,'Nabavni','Marža']);}finally{await parser.destroy();}
    const rejected=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/create-invoice',{itemIds:['b1']},'POST');
    assert.equal(rejected.status,400);
    const empty=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/create-invoice',{itemIds:[]},'POST');
    assert.equal(empty.status,400);
    const invoice=await call('owner@example.invalid','/finance/settlement-editor/'+id+'/create-invoice',{itemIds:['a1','m1']},'POST');
    assert.equal(invoice.status,201,JSON.stringify(invoice.data));
    assert.equal(invoice.data.type,'invoice');
    assert.equal(invoice.data.status,'Osnutek');
    assert.equal(invoice.data.sourceSettlementId,id);
    assert.deepEqual(invoice.data.items.map(item=>item.price),[25,6]);
    absent(JSON.stringify(invoice.data), ['7.13','8.17','Delavec B',NOTE,HIDDEN]);
    const full=await call('owner@example.invalid','/finance/settlement-editor/'+id);
    assert.equal(full.data.hours.length,2);
    assert.equal(full.data.notes,NOTE);
    assert.deepEqual(fs.readFileSync(path.join(data,'finance_settlement_editor.json')), beforeSettlement);
    assert.deepEqual(fs.readFileSync(jobsFile), beforeJobs);
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(data,{recursive:true,force:true});
  }
});
test('OBR-04 finance profiles keep the 2FA gate when a profile is requested', {timeout:90000}, async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'obr04-2fa-'));
  const secret='synthetic-obr04-2fa-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const assigned=listener.address().port;listener.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'), JSON.stringify({'owner@example.invalid':{roles:['Owner'], name:'Owner'}}));
  fs.writeFileSync(path.join(data,'projects.json'), '[]');
  fs.writeFileSync(path.join(data,'jobs.json'), '[]');
  fs.writeFileSync(path.join(data,'finance_settings.json'), JSON.stringify({companyName:'Testno podjetje d.o.o.'}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'true',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk;});
  child.stderr.on('data',chunk=>{logs+=chunk;});
  try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
    const access=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    const finance=jwt.sign({sub:'owner@example.invalid',scope:'finance',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    async function call(url, withFinance){
      const headers={Authorization:'Bearer '+access};
      if(withFinance) headers['X-Finance-Token']=finance;
      const response=await fetch('http://127.0.0.1:'+port+url,{headers});
      return response.status;
    }
    const body={mode:'custom',periodFrom:'2026-05-01',periodTo:'2026-05-31',hours:[{person:'Delavec A',personEmail:'delavec.a@example.invalid',hours:1,purchaseUnit:1,saleUnit:2}]};
    const created=await fetch('http://127.0.0.1:'+port+'/finance/settlement-editor',{method:'POST',headers:{Authorization:'Bearer '+access,'X-Finance-Token':finance,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const saved=await created.json();
    assert.equal(created.status,201,JSON.stringify(saved));
    const id=saved.id;
    for(const profile of ['ceo','accounting','external']) assert.equal(await call('/finance/settlement-editor/'+id+'/view?profile='+profile, false),401);
    assert.equal(await call('/finance/settlement-editor/'+id+'/pdf?profile=external', false),401);
    assert.equal(await call('/finance/settlement-editor/'+id+'/view?profile=individual&personEmail=delavec.a@example.invalid', false),401);
    assert.equal(await call('/finance/settlement-editor/'+id+'/view?profile=ceo', true),200);
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(data,{recursive:true,force:true});
  }
});
function round(value){return Math.round((Number(value)+Number.EPSILON)*100)/100;}
