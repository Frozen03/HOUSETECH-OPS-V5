const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
const calc=require('../web/finance-calc');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const issuer={companyName:'HOUSETECH',address:'Fužine 134',post:'1241 Kamnik',companyVat:'SI31875327',iban:'SI56000000000000000'};
const profile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
const line={id:'line',desc:'Delo',qty:1,price:100,discount:0,vat:22,taxCategory:'service'};
function invoice(extra={}){
  return {id:'inv',type:'invoice',status:'Izdano',no:'',date:'2026-11-01',dueDate:calc.dueDateFrom('2026-11-01',14),serviceDate:'2026-11-01',customer:{id:'c1',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'},items:[line],settingsSnapshot:{...issuer},taxProfile:{...profile},totals:{net:0,vat:0,gross:0},...extra};
}
function offer(){
  return {id:'off',type:'offer',status:'Izdano',no:'O001/2026',date:'2026-11-01',dueDate:'2026-12-01',customer:{id:'c1',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'},items:[line],taxProfile:{...profile},totals:{net:100,vat:22,gross:122}};
}
function advance(amount, percent, id){
  return {id,type:'advance',status:'Izdano',no:'',date:today(),paidDate:today(),customer:{id:'c1',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'},items:[line],referenceDocId:'off',projectId:'',advanceAmount:amount,advanceAmountMode:'gross',advancePercent:percent,settingsSnapshot:{...issuer},taxProfile:{...profile}};
}

test('FIN-F2 payment term and advance share accept 30 percent, 50 percent and a custom euro amount',()=>{
  assert.equal(calc.dueDateFrom('2026-11-01',8),'2026-11-09');
  assert.equal(calc.dueDateFrom('2026-11-01',14),'2026-11-15');
  assert.equal(calc.advanceShare(122,30),36.6);
  assert.equal(calc.advanceShare(122,50),61);
  assert.equal(calc.advanceShare(122,40),48.8);
  const source=offer();
  for(const amount of [36.6,61,40]){
    const items=calc.advanceItems(source,amount,'gross',[]);
    assert.equal(calc.issuedDocumentTotals(items).gross,amount);
  }
  assert.throws(()=>calc.validAdvancePercent(0),/večji od 0/);
  assert.throws(()=>calc.validAdvancePercent(-10),/večji od 0/);
  assert.throws(()=>calc.validAdvancePercent(105),/največ 100/);
  assert.throws(()=>calc.validAdvancePercent(NaN),/največ 100/);
  assert.throws(()=>calc.advanceItems(offer(),200,'gross',[]),/presega/);
});

test('FIN-F2 client helper blocks an incomplete issue and lets a draft through',()=>{
  const complete=invoice();
  assert.deepEqual(calc.issueFieldErrors(complete,{strict:true}),[]);
  const cases=[
    [{customer:{name:'',address:'Cesta 1'}},'Manjka naziv stranke.'],
    [{customer:{name:'Kupec',address:''}},'Manjka naslov stranke.'],
    [{customer:{name:'Kupec',address:'Cesta 1',vatId:''},taxProfile:{...profile,recipientStatus:'regular-si'}},'davčna številka stranke'],
    [{dueDate:'2026-10-01'},'pred datumom izdaje'],
    [{dueDate:''},'Manjka rok plačila.'],
    [{serviceDate:''},'datum opravljene storitve'],
    [{items:[]},'vsaj eno postavko'],
    [{items:[{desc:'',qty:1,price:10}]},{strict:true},'opis'],
    [{items:[{desc:'Delo',qty:0,price:10}]},{strict:true},'Količina'],
    [{items:[{desc:'Delo',qty:1,price:NaN}]},{strict:true},'ceno'],
    [{settingsSnapshot:{...issuer,iban:''}},'Manjka TRR'],
    [{advancePercent:0},'Odstotek avansa'],
    [{advancePercent:-10},'Odstotek avansa'],
    [{advancePercent:105},'Odstotek avansa'],
    [{advancePercent:NaN},'Odstotek avansa']
  ];
  for(const [extra,maybeOptions,maybeText] of cases){
    const options=typeof maybeOptions==='string'?{strict:true}:maybeOptions;
    const text=typeof maybeOptions==='string'?maybeOptions:maybeText;
    const errors=calc.issueFieldErrors({...complete,...extra,customer:extra.customer||complete.customer,settingsSnapshot:extra.settingsSnapshot||complete.settingsSnapshot,items:extra.items||complete.items},{...options,strict:true});
    assert.ok(errors.some(message=>message.includes(text)),text+' :: '+errors.join(' | '));
  }
  const advanceDoc=advance(36.6,30,'adv');
  advanceDoc.paidDate='';
  assert.ok(calc.issueFieldErrors(advanceDoc,{strict:true}).some(message=>message.includes('datum prejetega plačila')));
  assert.deepEqual(calc.issueFieldErrors({...complete,status:'Osnutek',customer:{},items:[],dueDate:'',serviceDate:'',advancePercent:105}),[]);
  assert.deepEqual(calc.issueFieldErrors({...complete,status:'Arhivirano',external:true,customer:{},items:[]}),[]);
});

test('FIN-F2 new UI feedback stays on textContent and a saved advance date is not rewritten by the default',()=>{
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const workflow=fs.readFileSync(path.join(root,'web/document-workflow.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const tips=fs.readFileSync(path.join(root,'web/finance-tips.js'),'utf8');
  assert.match(finance,/dueDateManual/);
  assert.match(finance,/function ensureNewAdvancePaidDate/);
  assert.match(finance,/if\(String\(doc\.paidDate\|\|""\)\.trim\(\)\) return doc;/);
  assert.match(finance,/validationBox\.replaceChildren/);
  assert.match(finance,/row\.textContent=message/);
  assert.equal(fs.readFileSync(path.join(root,'web/finance-calc.js'),'utf8').includes('innerHTML'),false);
  const added=workflow.slice(workflow.indexOf('function defaultAdvancePercent'),workflow.indexOf('function options'));
  assert.equal(added.includes('innerHTML'),false);
  const advanceUse=workflow.slice(workflow.indexOf("else if(type==='advance')"),workflow.indexOf('else throw new Error'));
  assert.equal(advanceUse.includes('innerHTML'),false);
  assert.match(added,/builderAdvanceTax'\)\.textContent/);
  assert.match(html,/id="builderAdvancePercent"/);
  assert.match(html,/id="setAdvancePercent"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.match(tips,/advancePercent:/);
  assert.equal(tips.includes('innerHTML'),false);
  const server=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
  assert.match(server,/issueFieldErrors\(d\)/);
  assert.match(server,/app\.put\("\/finance\/docs"/);
  assert.match(server,/d\.type!=='advance'&&require\('\.\/journal-date'\)\.validDate\(paidDate\)/);
});

test('FIN-F2 the server issues a complete document and returns 400 until required fields, the due date and the advance are valid',{timeout:90000},async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-f2-'));
  const secret='synthetic-fin-f2-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function put(body){const res=await fetch('http://127.0.0.1:'+port+'/finance/docs',{method:'PUT',headers,body:JSON.stringify(body)});return {status:res.status,data:await res.json()};}
  function putKeeping(extra){const current=fs.existsSync(path.join(data,'finance_docs.json'))?stored():[];const incoming=current.filter(doc=>!extra.some(row=>row.id===doc.id));return put([...incoming,...extra]);}
  function stored(){return JSON.parse(fs.readFileSync(path.join(data,'finance_docs.json'),'utf8'));}
  const draft=invoice({id:'draft',status:'Osnutek',customer:{},items:[],dueDate:'',serviceDate:'',date:'',advancePercent:105,settingsSnapshot:{...issuer,iban:''}});
  const saved=await put([draft]);
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.equal(stored().find(doc=>doc.id==='draft').status,'Osnutek');
  assert.equal(stored().find(doc=>doc.id==='draft').no,'');
  const negatives=[
    [invoice({customer:{id:'c1',name:'',address:'Cesta 1'}}),'Manjka naziv stranke.'],
    [invoice({customer:{id:'c1',name:'Kupec',address:''}}),'Manjka naslov stranke.'],
    [invoice({customer:{id:'c1',name:'Kupec',address:'Cesta 1',vatId:''},taxProfile:{...profile,recipientStatus:'regular-si'}}),'davčna številka stranke'],
    [invoice({dueDate:'2026-02-31'}),'Manjka rok plačila'],
    [invoice({paymentDays:1.5}),'celo število dni'],
    [invoice({paymentDays:-1}),'celo število dni'],
    [invoice({serviceRangeOn:true,serviceRange:{to:'2026-10-31'}}),'končni datum'],
    [invoice({dueDate:'2026-10-01'}),'pred datumom izdaje'],
    [invoice({dueDate:''}),'Manjka rok plačila.'],
    [invoice({serviceDate:''}),'datum opravljene storitve'],
    [invoice({items:[]}),'vsaj eno postavko'],
    [invoice({settingsSnapshot:{...issuer,iban:''}}),'Manjka TRR'],
    [advance(36.6,0,'bad-pct'),'Odstotek avansa'],
    [advance(36.6,-10,'bad-pct'),'Odstotek avansa'],
    [advance(36.6,105,'bad-pct'),'Odstotek avansa'],
    [advance(36.6,'NaN','bad-pct'),'Odstotek avansa'],
    [{...advance(36.6,30,'bad-paid'),paidDate:''},'datum prejetega plačila']
  ];
  for(const [doc,text] of negatives){
    const rejected=await putKeeping([offer(),doc]);
    assert.equal(rejected.status,400,text+' :: '+JSON.stringify(rejected.data));
    assert.match(rejected.data.error,new RegExp(text));
    assert.equal(stored().some(row=>row.id===doc.id),false);
  }
  const over=await putKeeping([offer(),advance(200,30,'too-much')]);
  assert.equal(over.status,400,JSON.stringify(over.data));
  assert.match(over.data.error,/presega/);
  const issued=await putKeeping([invoice()]);
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  const issuedDoc=issued.data.find(doc=>doc.id==='inv');
  assert.equal(issuedDoc.no,'001/2026');
  assert.equal(issuedDoc.dueDate,'2026-11-15');
  assert.equal(issuedDoc.serviceDate,'2026-11-01');
  const frozen=await putKeeping([{...stored().find(doc=>doc.id==='inv'),status:'Arhivirano',customer:{name:''},items:[],dueDate:'2020-01-01',settingsSnapshot:{...issuer,iban:''}}]);
  assert.equal(frozen.status,200,JSON.stringify(frozen.data));
  const kept=stored().find(doc=>doc.id==='inv');
  assert.equal(kept.customer.name,'Kupec');
  assert.equal(kept.items[0].desc,'Delo');
  assert.equal(kept.dueDate,'2026-11-15');
  assert.equal(kept.settingsSnapshot.iban,issuer.iban);
  for(const [amount,percent,id] of [[36.6,30,'adv30'],[61,50,'adv50'],[40,'','adv-eur']]){
    const base={...offer(),id:'off-'+id};
    const row=advance(amount,percent,id);
    row.referenceDocId=base.id;
    if(percent==='') delete row.advancePercent;
    const created=await putKeeping([base,row]);
    assert.equal(created.status,200,JSON.stringify(created.data));
    const savedAdvance=created.data.find(doc=>doc.id===id);
    assert.equal(savedAdvance.status,'Plačano');
    assert.equal(savedAdvance.paidDate,today());
    assert.equal(calc.issuedDocumentTotals(savedAdvance.items).gross,amount);
    savedAdvance.paidDate='2026-11-01';
    const again=await putKeeping([savedAdvance]);
    assert.equal(again.status,200,JSON.stringify(again.data));
    assert.equal(again.data.find(doc=>doc.id===id).paidDate,today(),'issued tax point stays immutable');
  }
});

test('FIN-F2 real calendar dates, zero days, crossed year and exact half cents',()=>{
  assert.equal(calc.dueDateFrom('2026-02-29',0),'');
  assert.equal(calc.dueDateFrom('2028-02-28',1),'2028-02-29');
  assert.equal(calc.dueDateFrom('2026-12-31','0'),'2026-12-31');
  assert.equal(calc.dueDateFrom('2026-12-31','1'),'2027-01-01');
  for(const days of [-1,1.2,'',null,1e15,true])assert.equal(calc.dueDateFrom('2026-01-01',days),'');
  assert.equal(calc.advanceShare(2.01,50),1.01);
  assert.throws(()=>calc.validAdvancePercent(true));
  assert.ok(calc.issueFieldErrors(invoice({items:[{...line,price:'  '}]})).some(e=>e.includes('ceno')));
});
