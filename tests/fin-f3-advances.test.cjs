const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const root=path.resolve(__dirname,'..');
const calc=require('../web/finance-calc');
const core=require('../server/v5-core');
const {documentPdf}=require('../server/finance-pdf');
const {PDFParse}=require('pdf-parse');
const {buildUpnQr}=require('../server/upn-qr');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const issuer={companyName:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana',companyVat:'SI12345678',iban:'SI59191000000000000'};
const profile={issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'};
const customer={id:'c1',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'};
const line={id:'line',desc:'Delo',qty:1,price:100,discount:0,vat:22,taxCategory:'service'};

test('FIN-F3 an advance keeps the offer link and the original VAT rate',()=>{
  const offer22={no:'O001/2026',type:'offer',vatMode:'standard',taxProfile:profile,items:[line]};
  const advance22=calc.advanceItems(offer22,36.6,'gross');
  assert.equal(advance22.length,1);
  assert.equal(advance22[0].vat,22);
  assert.equal(calc.issuedDocumentTotals(advance22).gross,36.6);
  const advance95=calc.advanceItems({no:'O9',vatMode:'standard',items:[{desc:'Obnova',qty:1,price:100,vat:9.5,discount:0}]},10,'net');
  assert.equal(advance95[0].vat,9.5);
  assert.equal(advance95[0].price,10);
  const advance76=calc.advanceItems({no:'O76',vatMode:'reverse',items:[{desc:'Montaža',qty:1,price:100,vat:0,discount:0,reverseCharge:true,tax:{vat:0,underlyingRate:22,mode:'reverse'}}]},10,'net');
  assert.equal(advance76[0].vat,0);
  assert.equal(advance76[0].reverseCharge,true);
  assert.equal(advance76[0].tax.underlyingRate,22);
  assert.equal(advance76[0].tax.mode,'reverse');
});

test('FIN-F3 a paid advance is deducted once in the invoice footer and the UPN amount is the remainder',async()=>{
  const advance={id:'a',type:'advance',status:'Plačano',no:'A001/2026',paidDate:'2026-11-01',customer,projectId:'p',sourceOfferId:'off',sourceOfferNo:'O001/2026',items:[{qty:1,price:30,vat:22}]};
  const invoice={id:'i',type:'invoice',customer,projectId:'p',items:[{qty:1,price:100,vat:22,desc:'Delo'}],advanceDocIds:['a']};
  const once=core.applyAdvances(invoice,[advance]);
  const deductions=once.items.filter(item=>item.advanceDeduction);
  assert.equal(deductions.length,1);
  assert.equal(deductions[0].sourceAdvanceDocNo,'A001/2026');
  assert.equal(deductions[0].sourceAdvancePaidDate,'2026-11-01');
  assert.equal(deductions[0].sourceOfferNo,'O001/2026');
  const doubled=[...once.items,{...deductions[0],id:'again'}];
  assert.equal(calc.invoicePayable(doubled,true).gross,85.4);
  assert.equal(calc.issuedDocumentTotals(doubled).gross,48.8);
  const pdf=await documentPdf({
    type:'invoice',status:'Izdano',no:'001/2026',date:'2026-11-01',dueDate:'2026-11-15',serviceDate:'2026-11-01',
    customer,settingsSnapshot:issuer,totals:{net:122,vat:0,gross:122},
    items:doubled
  });
  const parser=new PDFParse({data:Buffer.from(pdf.output('arraybuffer'))});
  const parsed=await parser.getText();
  if(parser.destroy) await parser.destroy();
  const text=parsed.text||'';
  assert.match(text,/85,40/);
  assert.match(text,/A001\/2026/);
  assert.match(text,/1\. 11\. 2026|01\.11\.2026|1\.11\.2026/);
  assert.equal(text.includes('48,80'),false);
  const qr=await buildUpnQr({
    amount:calc.invoicePayable(doubled,true).gross,
    payerName:customer.name,payerAddress:customer.address,payerCity:customer.post,
    payeeIban:issuer.iban,payeeName:issuer.companyName,payeeAddress:issuer.address,payeeCity:issuer.post,
    reference:'SI00 1-2026',purposeCode:'OTHR',purpose:'Placilo racuna',dueDate:'2026-11-15'
  });
  assert.equal(qr.payload.split('\n')[8],'00000008540');
  assert.throws(()=>core.applyAdvances({...invoice,advanceDocIds:['a','a']},[advance]),/dvakrat/);
  assert.throws(()=>core.applyAdvances({...invoice,type:'offer'},[advance]),/končnem računu/);
  assert.throws(()=>core.applyAdvances({...invoice,type:'advance'},[advance]),/končnem računu/);
  assert.throws(()=>core.applyAdvances({...invoice,type:'credit'},[advance]),/končnem računu/);
  assert.throws(()=>core.applyAdvances({...invoice,type:'credit_note'},[advance]),/končnem računu/);
  assert.throws(()=>core.applyAdvances(invoice,[advance,{id:'other',type:'invoice',status:'Izdano',customer,projectId:'p',advanceDocIds:['a']}]),/že vključen/);
  assert.throws(()=>core.applyAdvances(invoice,[{...advance,status:'Osnutek'}]),/ni plačan/);
  assert.throws(()=>core.applyAdvances({...invoice,customer:{...customer,id:'c2'}},[advance]),/ne pripada/);
  assert.throws(()=>core.applyAdvances({...invoice,items:[{qty:1,price:10,vat:22,desc:'Malo'}]},[advance]),/presega/);
});

test('FIN-F3 a mixed-VAT advance keeps every rate in the payable, the PDF and the UPN amount',async()=>{
  const advance={id:'mix',type:'advance',status:'Plačano',no:'A002/2026',paidDate:'2026-11-03',customer,projectId:'p',items:[{qty:1,price:40,vat:22,discount:0},{qty:1,price:20,vat:9.5,discount:0}]};
  const invoice={id:'inv-mix',type:'invoice',customer,projectId:'p',items:[{qty:1,price:100,vat:22,desc:'Delo 22',discount:0},{qty:1,price:100,vat:9.5,desc:'Delo 9,5',discount:0}],advanceDocIds:['mix']};
  const applied=core.applyAdvances(invoice,[advance]);
  const deductions=applied.items.filter(item=>item.advanceDeduction);
  assert.deepEqual(deductions.map(item=>item.vat).sort((a,b)=>b-a),[22,9.5]);
  assert.equal(new Set(deductions.map(item=>item.sourceAdvanceDocId)).size,1);
  const withSameRateCopy=[...applied.items,{...deductions[0],id:'same-rate-copy'}];
  const totals=calc.issuedDocumentTotals(applied.items);
  assert.equal(totals.gross,160.8);
  assert.equal(calc.invoicePayable(withSameRateCopy,true).gross,totals.gross);
  assert.equal(calc.invoicePayable(withSameRateCopy).gross,totals.gross);
  assert.equal(calc.dedupeAdvanceLines(withSameRateCopy).filter(item=>item.advanceDeduction).length,2);
  const pdf=await documentPdf({
    type:'invoice',status:'Izdano',no:'002/2026',date:'2026-11-03',dueDate:'2026-11-17',serviceDate:'2026-11-03',
    customer,settingsSnapshot:issuer,totals,items:withSameRateCopy
  });
  const parser=new PDFParse({data:Buffer.from(pdf.output('arraybuffer'))});
  const parsed=await parser.getText();
  if(parser.destroy) await parser.destroy();
  const text=parsed.text||'';
  assert.match(text,/160,80/);
  assert.equal(text.includes('182,70'),false);
  const qr=await buildUpnQr({
    amount:totals.gross,
    payerName:customer.name,payerAddress:customer.address,payerCity:customer.post,
    payeeIban:issuer.iban,payeeName:issuer.companyName,payeeAddress:issuer.address,payeeCity:issuer.post,
    reference:'SI00 2-2026',purposeCode:'OTHR',purpose:'Placilo racuna',dueDate:'2026-11-17'
  });
  assert.equal(qr.payload.split('\n')[8],String(Math.round(totals.gross*100)).padStart(11,'0'));
  assert.equal(qr.payload.split('\n')[8],'00000016080');
});

test('FIN-F3 new advance UI keeps the offer link in text and does not add innerHTML',()=>{
  const workflow=fs.readFileSync(path.join(root,'web/document-workflow.js'),'utf8');
  const finance=fs.readFileSync(path.join(root,'web/finance.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const link=workflow.slice(workflow.indexOf('function offerLink'),workflow.indexOf('function updateAdvance'));
  assert.match(link,/sourceOfferId/);
  assert.match(link,/sourceOfferNo/);
  assert.match(link,/sourceKey/);
  assert.equal(link.includes('innerHTML'),false);
  assert.match(finance,/advanceSourceLink/);
  assert.match(finance,/sourceLink\.textContent/);
  assert.match(finance,/Plačani avans/);
  assert.match(finance,/if\(String\(doc\.paidDate\|\|""\)\.trim\(\)\) return doc;/);
  assert.match(html,/id="advanceSourceLink"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  const server=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
  assert.match(server,/app\.put\("\/finance\/docs"/);
  assert.match(server,/sourceOfferId/);
  assert.match(server,/credit_note/);
});

test('FIN-F3 the server links the advance to the offer and rejects a second deduction',{timeout:90000},async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'fin-f3-'));
  const secret='synthetic-fin-f3-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',chunk=>logs+=chunk);child.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
  const token=jwt.sign({sub:'owner@example.invalid',scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function put(body){const res=await fetch('http://127.0.0.1:'+port+'/finance/docs',{method:'PUT',headers,body:JSON.stringify(body)});return {status:res.status,data:await res.json()};}
  function stored(){return JSON.parse(fs.readFileSync(path.join(data,'finance_docs.json'),'utf8'));}
  function putKeeping(extra){const current=fs.existsSync(path.join(data,'finance_docs.json'))?stored():[];return put([...current.filter(doc=>!extra.some(row=>row.id===doc.id)),...extra]);}
  const offer={id:'off',type:'offer',status:'Izdano',date:'2026-11-01',dueDate:'2026-12-01',customer,items:[line],taxProfile:profile,totals:{net:100,vat:22,gross:122}};
  const advance={id:'adv',type:'advance',status:'Izdano',date:today(),paidDate:today(),customer,projectId:'',referenceDocId:'off',advanceAmount:36.6,advanceAmountMode:'gross',items:[line],settingsSnapshot:issuer,taxProfile:profile};
  const created=await put([offer,advance]);
  assert.equal(created.status,200,JSON.stringify(created.data));
  const savedAdvance=created.data.find(doc=>doc.id==='adv');
  const savedOffer=created.data.find(doc=>doc.id==='off');
  assert.equal(savedAdvance.sourceOfferId,'off');
  assert.equal(savedAdvance.sourceOfferNo,savedOffer.no);
  assert.equal(savedAdvance.sourceKey,'offer:off');
  assert.equal(savedAdvance.paidDate,today());
  assert.equal(savedAdvance.items[0].vat,22);
  assert.equal(calc.issuedDocumentTotals(savedAdvance.items).gross,36.6);
  const invoice={id:'inv',type:'invoice',status:'Izdano',date:today(),dueDate:calc.dueDateFrom(today(),14),serviceDate:today(),customer,projectId:'',items:[line],advanceDocIds:[savedAdvance.id],settingsSnapshot:issuer,taxProfile:profile};
  const issued=await putKeeping([invoice]);
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  const savedInvoice=issued.data.find(doc=>doc.id==='inv');
  const deductions=savedInvoice.items.filter(item=>item.advanceDeduction);
  assert.equal(deductions.length,1);
  assert.equal(deductions[0].sourceAdvanceDocNo,savedAdvance.no);
  assert.equal(deductions[0].sourceAdvancePaidDate,today());
  assert.equal(savedInvoice.totals.gross,85.4);
  assert.equal(calc.invoicePayable(savedInvoice.items,true).gross,savedInvoice.totals.gross);
  savedAdvance.paidDate='2026-11-01';
  delete savedAdvance.sourceOfferId;
  const kept=await putKeeping([savedAdvance]);
  assert.equal(kept.status,200,JSON.stringify(kept.data));
  const still=kept.data.find(doc=>doc.id==='adv');
  assert.equal(still.paidDate,today(),'issued tax point stays immutable');
  assert.equal(still.sourceOfferId,'off');
  const again={...invoice,id:'inv2',no:''};
  const reused=await putKeeping([again]);
  assert.equal(reused.status,400,JSON.stringify(reused.data));
  assert.match(reused.data.error,/že vključen/);
  const duplicated=await putKeeping([{...invoice,id:'inv3',advanceDocIds:[savedAdvance.id,savedAdvance.id]}]);
  assert.equal(duplicated.status,400);
  assert.match(duplicated.data.error,/dvakrat/);
  const unpaid={...savedAdvance,id:'draft-adv',status:'Osnutek',no:'',paidDate:''};
  const draftDeduction=await putKeeping([{...invoice,id:'inv4',advanceDocIds:['draft-adv']},unpaid]);
  assert.equal(draftDeduction.status,400);
  assert.match(draftDeduction.data.error,/ni plačan/);
  const foreign=await putKeeping([{...invoice,id:'inv5',customer:{...customer,id:'c2'}}]);
  assert.equal(foreign.status,400);
  assert.match(foreign.data.error,/ne pripada/);
  const onOffer=await putKeeping([{...offer,id:'off2',advanceDocIds:[savedAdvance.id]}]);
  assert.equal(onOffer.status,400);
  assert.match(onOffer.data.error,/končnem računu/);
  const onAdvance=await putKeeping([{...advance,id:'adv2',paidDate:today(),advanceDocIds:[savedAdvance.id]}]);
  assert.equal(onAdvance.status,400);
  assert.match(onAdvance.data.error,/končnem računu/);
  const onCredit=await putKeeping([{...invoice,id:'cr',type:'credit_note',advanceDocIds:[savedAdvance.id]}]);
  assert.equal(onCredit.status,400);
  assert.match(onCredit.data.error,/končnem računu/);
  const big={id:'big',type:'advance',status:'Izdano',date:today(),paidDate:today(),customer,projectId:'',items:[{...line,price:80}],settingsSnapshot:issuer,taxProfile:profile};
  const tooMuch=await putKeeping([big,{...invoice,id:'inv6',items:[{...line,price:10}],advanceDocIds:['big']}]);
  assert.equal(tooMuch.status,400);
  assert.match(tooMuch.data.error,/presega/);
  const frozen=await putKeeping([{...stored().find(doc=>doc.id==='inv'),status:'Arhivirano',items:[],advanceDocIds:[],customer:{name:''}}]);
  assert.equal(frozen.status,200,JSON.stringify(frozen.data));
  const archived=stored().find(doc=>doc.id==='inv');
  assert.equal(archived.customer.name,'Kupec');
  assert.equal(archived.items.filter(item=>item.advanceDeduction).length,1);
  assert.equal(archived.totals.gross,85.4);
});

test('FIN-F3 two paid advances on a single proforma keep their own dates, cannot be reused or reassigned',()=>{
 const source={id:'p',no:'P001/2026',type:'proforma',items:[line]};
 const first={id:'a',referenceDocId:'p',no:'A001/2026',type:'advance',status:'Plačano',customer,paidDate:'2026-05-01',items:calc.advanceItems(source,36.6,'gross')};
 const second={...first,id:'b',no:'A002/2026',paidDate:'2026-05-08',items:calc.advanceItems(source,24.4,'gross',[first])};
 const invoice={id:'i',type:'invoice',customer,date:'2026-05-09',projectId:'',referenceDocId:'p',items:[line],advanceDocIds:['a','b']};
 const docs=[source,first,second],result=core.applyAdvances(invoice,docs);
 assert.deepEqual(result.items.filter(i=>i.advanceDeduction).map(i=>i.sourceAdvancePaidDate),[first.paidDate,second.paidDate]);
 assert.equal(calc.invoicePayable(result.items,true).gross,61);
 assert.equal(core.applyAdvances(result,docs).items.length,3);
 assert.throws(()=>core.applyAdvances({...invoice,referenceDocId:'other'},docs),/drugi podlagi/);
 assert.throws(()=>core.applyAdvances({...invoice,date:'2026-05-06'},docs),/poznejši/);
 assert.throws(()=>core.applyAdvances({...invoice,id:'other'},[...docs,result]),/že vključen/);
});
