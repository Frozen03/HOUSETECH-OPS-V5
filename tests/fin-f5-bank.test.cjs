const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
const imports=require('../server/import-core');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const ownIban='SI59191000000000000';
const partnerIban='SI00000000000000000';

test('FIN-F5 distinct bank entry ids stay separate and a repeated statement does not',()=>{
  const base={date:'2026-11-01',amount:15,currency:'EUR',type:'in',iban:partnerIban,reference:'',payerPayee:'Testna stranka d.o.o.',purpose:'Placilo',accountIban:ownIban};
  const first=imports.normalizeTx({...base,transactionId:'TX-A'});
  const second=imports.normalizeTx({...base,transactionId:'TX-B'});
  assert.notEqual(first.importFingerprint,second.importFingerprint);
  const twin=imports.normalizeTx(base);
  const twinAgain=imports.normalizeTx({...base,statementIndex:1});
  assert.notEqual(twin.importFingerprint,twinAgain.importFingerprint);
  assert.equal(imports.fingerprint(twin),imports.fingerprint({...twin,sourceFile:'drugi.csv',statementIndex:0}));
});

test('FIN-F5 importing a statement twice adds nothing and only evidenced payments are linked',{timeout:90000},async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-f5-'));
  const secret='synthetic-fin-f5-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const base='http://127.0.0.1:'+port;
  async function put(body){const res=await fetch(base+'/finance/docs',{method:'PUT',headers,body:JSON.stringify(body)});return {status:res.status,data:await res.json()};}
  function stored(name){return JSON.parse(fs.readFileSync(path.join(data,name),'utf8'));}
  const issuer={companyName:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana',companyVat:'SI12345678',iban:ownIban};
  const customer={id:'c-test',name:'Testna stranka d.o.o.',address:'Testna 1',post:'1000 Ljubljana',vatId:'SI12345678'};
  const profile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
  const line=(price)=>({id:'l-'+price,desc:'Delo',qty:1,price,discount:0,vat:22,taxCategory:'service'});
  const doc=(id,extra)=>({id,type:'invoice',status:'Izdano',date:'2026-11-01',dueDate:'2026-11-15',serviceDate:'2026-11-01',customer,items:[line(extra.price)],taxProfile:profile,settingsSnapshot:issuer,...extra});
  const issued=await put([
    doc('exact',{price:100,paymentReference:'SI00 1-2026'}),
    doc('open-a',{price:10}),
    doc('open-b',{price:10}),
    {id:'adv',type:'advance',status:'Izdano',date:today(),paidDate:today(),customer,projectId:'',items:[line(30)],taxProfile:profile,settingsSnapshot:issuer}
  ]);
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  const exact=issued.data.find(d=>d.id==='exact');
  const openA=issued.data.find(d=>d.id==='open-a');
  const advance=issued.data.find(d=>d.id==='adv');
  assert.equal(exact.totals.gross,122);
  assert.equal(openA.totals.gross,12.2);
  const csv=[
    'Datum;Znesek;Lastni IBAN;Banka;IBAN partnerja;Sklic;Namen;ID transakcije',
    `01.11.2026;122.00;${ownIban};Testna banka;${partnerIban};SI00 1-2026;Placilo racuna;TX-EXACT`,
    `01.11.2026;12.20;${ownIban};Testna banka;${partnerIban};;Placilo brez sklica;TX-OPEN-1`,
    `01.11.2026;12.20;${ownIban};Testna banka;${partnerIban};;Placilo brez sklica;TX-OPEN-2`,
    `01.11.2026;${advance.totals.gross.toFixed(2)};${ownIban};Testna banka;${partnerIban};;Placilo ${advance.no};TX-ADV`,
    `02.11.2026;18.30;${ownIban};Testna banka;${partnerIban};;Nakazilo;TX-PART`,
    `02.11.2026;-5.00;${ownIban};Testna banka;${partnerIban};;Odliv;TX-OUT`,
    `03.11.2026;7.00;${ownIban};Testna banka;${partnerIban};;Enak znesek;`,
    `03.11.2026;7.00;${ownIban};Testna banka;${partnerIban};;Enak znesek;`,
    `01.11.2026;122.00;${ownIban};Testna banka;${partnerIban};SI00 1-2026;Placilo racuna;TX-EXACT`
  ].join('\n');
  async function upload(name,body){
    const fd=new FormData();
    fd.append('statement',new Blob([body],{type:'text/csv'}),name);
    const res=await fetch(base+'/finance/bank/import',{method:'POST',headers:{Authorization:'Bearer '+token},body:fd});
    const payload=await res.json();
    return {status:res.status,data:payload};
  }
  const preview=await upload('izpisek.csv',csv);
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.equal(preview.data.summary.totalParsed,9);
  assert.equal(preview.data.summary.duplicatesSkipped,1);
  assert.equal(preview.data.summary.imported,8);
  const fresh=preview.data.transactions.filter(row=>!row.duplicate);
  const ids=fresh.map(row=>row.transactionId).filter(Boolean);
  assert.equal(new Set(ids).size,ids.length);
  assert.equal(fresh.filter(row=>!row.transactionId).length,2);
  const exactRow=fresh.find(row=>row.transactionId==='TX-EXACT');
  const openRow=fresh.find(row=>row.transactionId==='TX-OPEN-1');
  const advRow=fresh.find(row=>row.transactionId==='TX-ADV');
  assert.equal(exactRow.matchStatus,'auto');
  assert.ok(exactRow.match.signals.includes('sklic')&&exactRow.match.signals.includes('znesek'));
  assert.equal(openRow.matchStatus,'review');
  assert.equal(advRow.matchStatus,'auto');
  assert.ok(advRow.match.signals.includes('stevilka'));
  const unconfirmed=await fetch(base+'/finance/bank/commit',{method:'POST',headers,body:JSON.stringify({transactions:preview.data.transactions,accounts:preview.data.accounts})});
  assert.equal(unconfirmed.status,400);
  assert.equal(preview.data.analysis.kind,'bank');
  const changed=structuredClone(preview.data.transactions);changed[0].reference='Changed';
  const altered=await fetch(base+'/finance/bank/commit',{method:'POST',headers,body:JSON.stringify({confirmed:true,transactions:changed,accounts:preview.data.accounts})});
  assert.equal(altered.status,400);
  const commit=await fetch(base+'/finance/bank/commit',{method:'POST',headers,body:JSON.stringify({confirmed:true,transactions:preview.data.transactions,accounts:preview.data.accounts})});
  const committed=await commit.json();
  assert.equal(commit.status,200,JSON.stringify(committed));
  assert.equal(committed.imported,8);
  assert.equal(committed.duplicatesSkipped,0);
  const docs=stored('finance_docs.json');
  assert.equal(docs.find(d=>d.id==='exact').status,'Plačano');
  assert.deepEqual(docs.find(d=>d.id==='exact').paymentMatch.signals.slice().sort(),['sklic','znesek']);
  assert.equal(docs.find(d=>d.id==='exact').items[0].price,100);
  assert.equal(docs.find(d=>d.id==='open-a').status,'Izdano');
  assert.equal(docs.find(d=>d.id==='open-b').status,'Izdano');
  assert.equal(docs.find(d=>d.id==='adv').status,'Plačano');
  const again=await upload('izpisek-ponovno.csv',csv);
  assert.equal(again.status,200,JSON.stringify(again.data));
  assert.equal(again.data.summary.imported,0);
  assert.equal(again.data.summary.duplicatesSkipped,again.data.summary.totalParsed);
  const commitAgain=await fetch(base+'/finance/bank/commit',{method:'POST',headers,body:JSON.stringify({confirmed:true,transactions:again.data.transactions,accounts:again.data.accounts})});
  const committedAgain=await commitAgain.json();
  assert.equal(commitAgain.status,200,JSON.stringify(committedAgain));
  assert.equal(committedAgain.imported,0);
  assert.equal(committedAgain.duplicatesSkipped,committedAgain.totalParsed);
  assert.equal(stored('finance_transactions.json').length,8);
  const uploads=path.join(data,'uploads');
  const leftover=[];
  const walk=dir=>{if(!fs.existsSync(dir))return;for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isDirectory())walk(file);else leftover.push(fs.readFileSync(file,'utf8'));}};
  walk(uploads);
  assert.equal(leftover.some(text=>text.includes('TX-EXACT')),false);
  const txs=stored('finance_transactions.json');
  const part=txs.find(row=>row.transactionId==='TX-PART');
  const outflow=txs.find(row=>row.transactionId==='TX-OUT');
  const linked=txs.find(row=>row.transactionId==='TX-EXACT');
  async function link(id,documentId){const res=await fetch(base+'/finance/transactions/'+id+'/link',{method:'POST',headers,body:JSON.stringify({documentId})});return {status:res.status,data:await res.json()};}
  const mismatch=await link(part.id,'open-a');
  assert.equal(mismatch.status,400);
  assert.match(mismatch.data.error,/Znesek/);
  const direction=await link(outflow.id,'open-b');
  assert.equal(direction.status,400);
  assert.match(direction.data.error,/Smer/);
  const twice=await link(linked.id,'exact');
  assert.equal(twice.status,400);
  assert.match(twice.data.error,/že povezana/);
  assert.equal(docs.find(d=>d.id==='open-a').status,'Izdano');
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const added=finance.slice(finance.indexOf('bankImportStatus'),finance.indexOf('host.innerHTML=warnings'));
  assert.match(added,/textContent/);
  assert.equal(added.includes('innerHTML'),false);
  assert.match(fs.readFileSync(path.join(root,'web/Finance.html'),'utf8'),/id="bankImportStatus"/);
  assert.match(fs.readFileSync(path.join(root,'web/Finance.html'),'utf8'),/id="authGate"/);
});

test('FIN-F5 independent entry IDs, partner, currency and own account delimit duplicate review',()=>{
  const base={transactionId:'ID-A',date:'2026-11-01',amount:122,type:'in',currency:'EUR',iban:partnerIban,reference:'SI00 2-2026',accountIban:ownIban};
  const seen=require('../server/bank-duplicates').index([imports.normalizeTx(base)]);
  const check=patch=>seen.check(imports.normalizeTx({...base,transactionId:'',...patch}));
  assert.equal(check({transactionId:'ID-A'}),'exact');
  assert.equal(check({transactionId:'ID-B'}),'');
  assert.equal(check({purpose:'Invoice',reference:'SI002-2026'}),'possible');
  for(const patch of [{iban:'OTHER'},{accountIban:partnerIban},{currency:'USD'},{type:'out'},{statementIndex:1},{amount:100},{reference:''}])assert.equal(check(patch),'');
  const doc={id:'a',type:'invoice',no:'002/2026',amount:122,status:'Izdano'};
  const match=docs=>require('../server/bank-match').match(base,docs).status;
  assert.equal(match([doc]),'auto');
  assert.equal(match([{...doc,importedOriginal:true}]),'review');
  assert.equal(match([doc,{...doc,id:'b'}]),'review');
  assert.equal(match([{...doc,paymentReference:'SI00 9-2026'}]),'review');
});
