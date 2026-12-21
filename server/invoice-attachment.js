'use strict';

const profile=require('./work-profile');
const {canonicalJson,sha256Hex}=require('./legal/canonical');
const {unitKey}=require('./item-identity');
const {lineNetCents,issuedDocumentTotals,dedupeAdvanceLines}=require('../web/finance-calc');
const {validForBilling}=require('./work-flow');
const {assertOwner}=require('./knowledge-context');

const text=value=>typeof value==='string'?value.trim():'';
function fail(message){throw Object.assign(new Error(message),{status:409});}
const mismatch='Priloga se ne ujema z obračunom. Ponovno odpri obračun in preveri izbrane postavke.';
function selected(doc){
  if(doc?.billingMode!=='summary'||doc.type!=='invoice'||!text(doc.sourceSettlementId)||!text(doc.sourceSettlementNo))
    fail('Za skupno postavko izberi oštevilčen obračun.');
  const rows=[],ids=new Set();
  let total=0;
  for(const item of doc.items||[]){
    if(item.type==='section'||item.advanceDeduction){
      if(item.sourceSettlementRowId||item.sourceSettlementId)fail(mismatch);
      continue;
    }
    const id=text(item.sourceSettlementRowId);
    if(!id||ids.has(id)||item.sourceSettlementId!==doc.sourceSettlementId||!text(item.sourceLineKey))
      fail('Za skupno postavko mora vsaka vrstica izvirati iz istega obračuna in biti vključena le enkrat.');
    if(!Number.isFinite(item.qty)||item.qty<=0||!Number.isFinite(item.price)||item.price<0||!text(item.uom))
      fail('Preveri količino, mersko enoto in prodajno ceno obračuna.');
    if(Number(item.discount||0)!==0)fail('Pri skupni postavki mora cena brez dodatnega popusta ustrezati obračunu.');
    const cents=lineNetCents(item);
    if(cents==null||!Number.isSafeInteger(total+cents))fail('Preveri znesek postavke obračuna.');
    rows.push({id,item,cents});
    total+=cents;
    ids.add(id);
  }
  if(!rows.length)fail('Za prilogo izberi vsaj eno postavko obračuna.');
  if(doc.sourceSettlementRowIds!=null){
    const saved=doc.sourceSettlementRowIds;
    if(!Array.isArray(saved)||saved.length!==ids.size||new Set(saved).size!==ids.size||saved.some(id=>!ids.has(id)))fail(mismatch);
  }
  return {rows,total};
}

// Mirror the three original row orders of billing-ledger.adapt, including
// the fallback identifiers of older documents without explicit IDs.
function originals(report){
  if(!report||report.kind==='people'||report.mode==='people'||report.personEmail||report.payroll)
    fail('Osebnega obračuna ni dovoljeno priložiti računu.');
  if(!validForBilling(report)||/^(storn|preklic|zavrnj|nadomešč)/i.test(report.status||''))
    fail('Za prilogo izberi potrjeno in veljavno različico obračuna.');
  assertOwner(report);
  const editor=Array.isArray(report.hours)||Array.isArray(report.materials);
  const rows=new Map();
  function add(row,part){
    assertOwner(row);
    const id=String(row.id||row.key||'line-'+rows.size);
    if(rows.has(id))fail('Izvorna oznaka postavke ni enolična.');
    const qty=editor&&part==='work'?row.hours:row.qty;
    const price=editor?row.saleUnit:row.price;
    const internal=row.billable===false||row.internalOnly||row.ownership==='own'||(editor&&!row.billable);
    rows.set(id,{row,part,qty,price,internal});
  }
  if(report.kind==='projects'&&Array.isArray(report.work)){
    for(const row of report.work)add(row,'work');
    for(const row of report.material||[])add(row,'material');
  }else if(editor){
    for(const row of report.hours||[])add(row,'work');
    for(const row of report.materials||[])add(row,'material');
  }else if(report.type==='internal'){
    for(const row of report.items||[])if(row.type!=='section')add(row,row.refKind==='material'?'material':'work');
  }else fail('Izvornega obračuna za prilogo ni mogoče prepoznati.');
  return rows;
}

// The server always constructs the snapshot from trusted records before it is
// saved. The checksum binds a reopened snapshot to its source rows and amounts
// without writing private journal keys or internal fields into the attachment.
function checksum(doc,selection,view){
  const lines=selection.rows.map(({id,item})=>[id,item.sourceLineKey,item.sourceJobId||'',
    item.sourceObjectId||'',item.qty,item.uom,item.price]);
  return sha256Hex(canonicalJson([doc.sourceSettlementId,doc.sourceSettlementNo,doc.sourceSettlementVersion??1,lines,view]));
}

function build(doc,report,people=[]){
  const selection=selected(doc);
  if(!report||report.id!==doc.sourceSettlementId||(report.number||report.no)!==doc.sourceSettlementNo||
    (report.version??1)!==(doc.sourceSettlementVersion??1))fail('Preveri številko in različico izvornega obračuna.');
  const source=originals(report);
  const work=[],material=[],labels=[];
  for(const {id,item,cents} of selection.rows){
    const match=source.get(id);
    if(!match||match.internal)fail('Postavka je interna ali ne obstaja na izbranem obračunu.');
    const {row,part,qty,price}=match;
    if(price!==item.price)fail('Cena pri skupni postavki mora ostati enaka ceni na obračunu. Za spremembo cene izberi razčlenjen račun.');
    if(!Number.isFinite(qty)||item.qty>qty||row.uom&&unitKey(row.uom)!==unitKey(item.uom))fail(mismatch);
    const job=row.jobId||row.sourceJobId;
    if(job&&job!==item.sourceJobId)fail(mismatch);
    const lineKey=row.sourceLineKey||(/^(work|material):/.test(row.key)&&job?row.key:'');
    if(lineKey&&lineKey!==item.sourceLineKey)fail(mismatch);
    if(row.objectId&&item.sourceObjectId&&row.objectId!==item.sourceObjectId)fail(mismatch);
    if(part==='material'&&report.kind==='projects'&&!['pzi','catalog','agreement','manual'].includes(row.priceDetails?.source)&&row.salePrice!==price&&row.saleUnit!==price)
      fail('V starem obračunu manjka preverjena prodajna cena materiala. Preveri izvorno postavko.');
    const description=text(row.content||row.description||row.desc||row.name);
    if(!description)fail('Za prilogo manjka izvorni opis postavke.');
    const line={...row,price,qty:item.qty,uom:item.uom,description,value:cents/100,
      section:row.section||row.group||'',object:row.object||row.site||'',project:row.project||report.projectName||'',
      // Keep a one-to-one relationship for tax fallback and cent rounding even
      // when two selected journal lines have the same description and rate.
      agreementId:id};
    if(part==='material')line.salePrice=price;
    const list=part==='material'?material:work;
    labels.push([part,list.length]);
    list.push(line);
  }
  const picked={...report,kind:'projects',work,material,adjustments:report.adjustments||[],
    number:doc.sourceSettlementNo,version:doc.sourceSettlementVersion??1,
    title:report.scopeMode==='sites'?'Obračun objekta':'Obračun projekta',
    from:report.from||report.periodFrom||report.serviceRange?.from||report.date||'',
    to:report.to||report.periodTo||report.serviceRange?.to||report.date||'',
    recipient:doc.customer?.name||report.recipient||'',company:report.company||{name:doc.settingsSnapshot?.companyName}};
  const users=[...people,...Array.from(source.values(),({row})=>({name:row.person}))];
  const view=profile.project(picked,{profile:'external',external:{showMaterials:true,showPrices:true},people:users});
  if(view.number!==doc.sourceSettlementNo||view.version!==picked.version||view.totals.total!==selection.total/100||
    view.work.length!==work.length||view.material.length!==material.length)fail(mismatch);
  // Only indexes into the public projection, never internal row identifiers.
  const snapshot={...view,count:selection.rows.length,order:labels};
  return {...snapshot,digest:checksum(doc,selection,snapshot)};
}

function verify(doc){
  const selection=selected(doc);
  const {digest,...view}=doc.settlementAttachment||{};
  if(doc.totals&&doc.status!=='Osnutek'){
    const actual=issuedDocumentTotals(dedupeAdvanceLines(doc.items));
    for(const key of ['net','vat','gross'])if(doc.totals[key]!=null&&doc.totals[key]!==actual[key])fail(mismatch);
  }
  if(!digest||view.profile!=='external'||view.number!==doc.sourceSettlementNo||
    view.version!==(doc.sourceSettlementVersion??1)||view.count!==selection.rows.length||
    view.totals?.total!==selection.total/100||view.visibility?.peopleNames!==false||
    view.visibility?.notes!==false||view.visibility?.prices!==true||view.notes||
    view.adjustments?.length||view.byPerson||view.groups?.length||!Array.isArray(view.order)||
    view.order.length!==view.count||digest!==checksum(doc,selection,view))fail(mismatch);
  for(const [index,[part,line]] of view.order.entries()){
    if(!['work','material'].includes(part))fail(mismatch);
    const row=view[part]?.[line],{item,cents}=selection.rows[index];
    if(!row||row.person||row.email||row.qty!==item.qty||row.price!==item.price||row.value!==cents/100)fail(mismatch);
  }
  return view;
}

async function pdf(doc){return profile.pdf(verify(doc));}

async function combined(invoicePdfBuffer,doc){
  const {PDFDocument}=require('pdf-lib');
  const bytes=await pdf(doc);
  const invoice=await PDFDocument.load(invoicePdfBuffer,{updateMetadata:false});
  const pages=await PDFDocument.load(bytes,{updateMetadata:false});
  for(const page of await invoice.copyPages(pages,pages.getPageIndices()))invoice.addPage(page);
  return {bytes:Buffer.from(await invoice.save()),pages:invoice.getPageCount()};
}

async function merge(invoicePdfBuffer,doc){return (await combined(invoicePdfBuffer,doc)).bytes;}

module.exports={build,verify,pdf,merge,combined};
