'use strict';
const {isDeepStrictEqual}=require('node:util');
const {validDate}=require('./journal-date');
const {lineNetCents}=require('../web/finance-calc');

const statuses=new Set(['Izdano','Poslano','Plačano','Delno plačano','Zapadlo','Arhivirano']);
const text=value=>typeof value==='string'?value.trim():'';
const id=value=>typeof value==='number'&&Number.isSafeInteger(value)?String(value):text(value);
const customerId=doc=>id(doc.customer?.id)||id(doc.customerId);
const section=doc=>text(doc.agreement.section).normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase('sl');
const objectId=doc=>id(doc.agreement.objectId)||id(doc.objectId);
const draft=doc=>text(doc.status).toLowerCase()==='osnutek';
const localQuote=doc=>['offer','proforma'].includes(doc.type)&&!doc.external&&!doc.importedOriginal;
const issued=doc=>doc.agreement?.confirmed===true&&localQuote(doc)&&statuses.has(doc.status)&&
  id(doc.no)&&validDate(doc.date)&&id(doc.id)&&id(doc.projectId)&&customerId(doc);
const description=item=>text(item.desc)||text(item.description)||text(item.name);
// The tax engine may add optional undefined fields. JSON persistence omits them.
const sameStoredValue=(a,b)=>isDeepStrictEqual(a,b)||JSON.stringify(a)===JSON.stringify(b);

function checkMetadata(doc){
  const a=doc.agreement;
  if(!localQuote(doc))throw new Error('Dogovor je dovoljen le na domači ponudbi ali predračunu.');
  if(!id(doc.id)||!['base','revision','addition'].includes(a.kind)||typeof a.confirmed!=='boolean'||
    [a.previousId,a.objectId,a.section].some(v=>v!=null&&typeof v!=='string')){
    throw new Error('Preveri vrsto dogovora, potrditev, predhodnika, objekt in sklop.');
  }
  if(a.kind==='base'&&id(a.previousId))throw new Error('Osnovni predračun nima predhodnika. Izberi dodatek ali različico.');
  if(!draft(doc)&&!statuses.has(doc.status)&&doc.status!=='Stornirano')throw new Error('Preveri stanje izdaje dogovora.');
}

function protectHistory(old,next){
  if(!next)throw new Error('Izdanega dogovora ni dovoljeno izbrisati.');
  const fields=['type','no','date','external','importedOriginal','projectId','objectId','customerId',
    'customer','agreement','items','priceSnapshot','sourcePziId'];
  if(draft(next)||fields.some(key=>!sameStoredValue(next[key],old[key]))){
    throw new Error('Izdanega dogovora ni dovoljeno spreminjati. Pripravi novo različico ali dodatek.');
  }
  if(old.status==='Stornirano'&&next.status!==old.status)throw new Error('Storniranega dogovora ni dovoljeno znova aktivirati.');
}

function checkIssue(doc,projects,customers){
  const project=projects.get(id(doc.projectId));
  if(!project)throw new Error('Za dogovor izberi obstoječ projekt.');
  // A new project need not yet be listed among the customer's saved shortcuts.
  const customer=customerId(doc);
  if(!customer||(customers&&!customers.has(customer))||
    (id(project.customerId)&&id(project.customerId)!==customer)||(id(doc.customerId)&&id(doc.customerId)!==customer)){
    throw new Error('Za dogovor izberi obstoječo stranko, ki ustreza projektu.');
  }
  const object=objectId(doc);
  const projectObjects=new Set((project.objects||[]).map(o=>id(o.id)));
  if(object&&((id(doc.objectId)&&id(doc.objectId)!==object)||!projectObjects.has(object))){
    throw new Error('Izberi objekt izbranega projekta.');
  }
  if(!issued(doc))throw new Error('Potrjeni dogovor potrebuje številko in veljaven datum izdaje.');
  if(doc.priceSnapshot!=null&&!sameStoredValue(doc.priceSnapshot,doc.items)){
    throw new Error('Postavke dogovora se razlikujejo od posnetka ob izdaji.');
  }
  const ids=new Set();
  for(const [index,row] of (Array.isArray(doc.items)?doc.items:[]).entries()){
    if(row?.type==='section')continue;
    if(!row||!description(row)||!text(row.uom))throw new Error('Vsaka postavka dogovora potrebuje opis in enoto.');
    const rowObject=id(row.objectId);
    if(row.objectId!=null&&row.objectId!==''&&(!rowObject||!projectObjects.has(rowObject)||(object&&object!==rowObject))){
      throw new Error('Preveri objekt v vrstici '+(index+1)+'. Pripadati mora projektu in ustrezati izbranemu objektu dogovora.');
    }
    const lineId=id(row.id)||String(index+1);
    if(ids.has(lineId))throw new Error('Dve postavki dogovora imata isto oznako vrstice.');
    ids.add(lineId);
    if(!['number','string'].includes(typeof row.qty)||!['number','string'].includes(typeof row.price)||
      !(Number(row.qty)>0)||Number(row.price)<0||Number(row.discount||0)<0||Number(row.discount||0)>100||
      lineNetCents(row)==null){
      throw new Error('Preveri količino, ceno in popust v vrstici '+(index+1)+' dogovora.');
    }
  }
  if(!ids.size)throw new Error('Potrjeni dogovor potrebuje vsaj eno postavko.');
}

function checkLink(doc,previous){
  if(!previous||doc===previous)throw new Error('Izberi veljavnega izdanega predhodnika dogovora.');
  if(id(doc.projectId)!==id(previous.projectId)||customerId(doc)!==customerId(previous)){
    throw new Error('Predhodnik mora pripadati istemu projektu in stranki.');
  }
  if(doc.date<previous.date)throw new Error('Datum izdaje ne sme biti pred datumom predhodnika.');
  if(doc.agreement.kind==='revision'&&(objectId(doc)!==objectId(previous)||section(doc)!==section(previous))){
    throw new Error('Nova različica mora pripadati istemu objektu in sklopu. Za razširitev izberi dodatek.');
  }
}

// Only replacement edges remove a document from the active set. Each addition
// starts an independent chain even if it cites a particular version of a base.
function chains(docs){
  const byId=new Map(),replaced=new Set(),bases=new Set(),versions=new Map();
  for(const doc of docs){
    if(!issued(doc))continue;
    const key=id(doc.id);
    if(byId.has(key))throw new Error('Podvojena oznaka izdanega dogovora.');
    byId.set(key,doc);
    if(doc.agreement.kind==='base'){
      const scope=JSON.stringify([id(doc.projectId),customerId(doc),objectId(doc),section(doc)]);
      if(bases.has(scope))throw new Error('Osnova za ta objekt že obstaja. Izberi drug sklop, dodatek ali novo različico, ki nadomesti prejšnji predračun.');
      bases.add(scope);
    }
    if(doc.agreement.kind!=='revision')versions.set(key,{rootId:key,version:1});
  }
  for(const doc of byId.values()){
    if(doc.agreement.kind!=='revision')continue;
    const previous=id(doc.agreement.previousId);
    checkLink(doc,byId.get(previous));
    if(replaced.has(previous))throw new Error('Predhodnik je že nadomeščen. Izberi njegovo aktivno različico.');
    replaced.add(previous);
  }
  // Resolve a chain once, independent of document order and without recursion.
  for(const key of byId.keys()){
    let cursor=key;
    const path=new Set();
    while(!versions.has(cursor)){
      if(path.has(cursor))throw new Error('Krožna povezava med različicami dogovora.');
      path.add(cursor);
      cursor=id(byId.get(cursor).agreement.previousId);
    }
    const root=versions.get(cursor);
    let version=root.version+path.size;
    for(const child of path)versions.set(child,{rootId:root.rootId,version:version--});
  }
  return {byId,replaced,versions};
}

function validate(nextDocs,oldDocs=[],projects=[],customers){
  const old=new Map(oldDocs.map(doc=>[id(doc.id),doc]));
  const next=new Map(nextDocs.map(doc=>[id(doc.id),doc]));
  for(const doc of oldDocs){
    if(doc.agreement!=null&&!draft(doc))protectHistory(doc,next.get(id(doc.id)));
  }
  const fresh=[];
  for(const doc of nextDocs){
    if(doc.agreement==null)continue;
    const previous=old.get(id(doc.id));
    if(previous&&!draft(previous)&&previous.agreement==null)throw new Error('Že izdanemu dokumentu ni dovoljeno naknadno dodati dogovora.');
    checkMetadata(doc);
    if(doc.agreement.confirmed&&!draft(doc)&&(!previous||draft(previous)))fresh.push(doc);
  }
  if(fresh.length){
    const projectsById=new Map(projects.map(p=>[id(p.id),p]));
    const customerIds=customers&&new Set(customers.map(c=>id(c.id)));
    for(const doc of fresh)checkIssue(doc,projectsById,customerIds);
  }
  const {byId,versions}=chains(nextDocs);
  if(!fresh.length)return;
  const prior=chains(oldDocs);
  for(const doc of fresh){
    const previous=id(doc.agreement.previousId);
    if(!previous)continue;
    if(prior.replaced.has(previous))throw new Error('Predhodnik je že nadomeščen. Izberi aktivno različico.');
    if(doc.agreement.kind==='addition'){
      checkLink(doc,byId.get(previous));
      const root=byId.get(versions.get(previous).rootId);
      if(root.agreement.kind!=='base')throw new Error('Dodatek se lahko sklicuje le na osnovni dogovor ali njegovo različico.');
    }
  }
}

function active(docs,projectId){
  const {byId,replaced,versions}=chains(docs.filter(doc=>id(doc.projectId)===id(projectId)));
  const rows=[];
  for(const [docId,doc] of byId){
    if(replaced.has(docId))continue;
    const a=doc.agreement;
    const items=doc.priceSnapshot??doc.items;
    let heading='';
    for(const [index,row] of items.entries()){
      if(row.type==='section'){heading=description(row);continue;}
      rows.push({
        docId,number:doc.no,type:doc.type,date:doc.date,projectId:id(doc.projectId),customerId:customerId(doc),
        objectId:objectId(doc)||id(row.objectId),section:text(a.section)||text(row.section)||heading,
        kind:a.kind,previousId:id(a.previousId),...versions.get(docId),
        lineId:id(row.id)||String(index+1),description:description(row),uom:text(row.uom),qty:Number(row.qty),
        price:row.price==null||String(row.price).trim()===''?null:Number(row.price),discount:Number(row.discount||0),
        catalogId:id(row.catalogId)||id(row.refId),source:row.source,sourceText:row.sourceText,sourceLine:row.sourceLine,
        sourcePziId:row.sourcePziId||(row.sourcePziLineId?doc.sourcePziId:undefined),sourcePziLineId:row.sourcePziLineId,
        agreementDecision:structuredClone(row.agreementDecision),agreementDecisions:structuredClone(row.agreementDecisions),
        includesInstallation:row.includesInstallation
      });
    }
  }
  return rows;
}

module.exports={validate,active};
