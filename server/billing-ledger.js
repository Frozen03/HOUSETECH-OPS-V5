'use strict';

// A draft is its own reservation. Recompute from the current documents inside
// withFinanceWrite, so delete, partial quantity changes and issue need no second store.
const crypto = require('node:crypto');
const {linesForJob,resolveLine,approvedByJob} = require('./billing-sources');
const {assertOwner} = require('./knowledge-context');
const {unitKey} = require('./item-identity');
const company = require('./legal/company');
const calc = require('../web/finance-calc');
const draft = doc => /^osnutek$/i.test(doc.status);
const active = doc => doc.type==='invoice' && !/^storn/i.test(doc.status);
const unique = values => [...new Set(values.filter(Boolean).map(String))];
const idsOf = row => unique([row.sourceJobId,row.jobId,...(Array.isArray(row.sourceJobIds)?row.sourceJobIds:[])]);
const round = value => Math.round(value*1e8)/1e8;
const fail = (message,status=409) => { throw Object.assign(new Error(message),{status}); };
const ambiguous='Povezava z izvorno izvedbo ni jasna. Pred prenosom ročno preveri dnevnik in obračun.';
const positive = n => typeof n==='number' && Number.isFinite(n) && n>0;
const text = value => String(value??'').trim();
const modes=new Set(['all','selected','summary','sections']);
function mode(value){
  if(!modes.has(value))fail('Izberi način prenosa iz obračuna.',400);
  return value;
}
const name = value => text(value?.name??value);
const rowsOf = doc => Array.isArray(doc.items)?doc.items:[];
function total(rows){
  let cents=0;
  for(const row of rows){
    if(!row.remaining)continue;
    const value=calc.lineNetCents({qty:row.remaining,price:row.price});
    if(value==null||!Number.isSafeInteger(cents+value))fail('Preveri količino in ceno postavke obračuna.');
    cents+=value;
  }
  return cents/100;
}

function ledger({jobs,catalog,docs,work,editors,projects,customers,settings}){
  const jobMap = new Map(jobs.map(j=>[String(j.id),j]));
  const approved=approvedByJob(work);
  const cache = new Map(), used=new Map(), blocked=new Set();
  function lines(jobId){
    const job=jobMap.get(String(jobId));
    if(!job)return [];
    assertOwner(job);
    if(!cache.has(job))cache.set(job,linesForJob(job,catalog,approved.get(String(job.id))));
    return cache.get(job);
  }
  function source(row){
    const ids=idsOf(row);
    if(ids.length!==1)return null;
    const job=jobMap.get(ids[0]);
    if(!job||job.financeDocId)return null;
    return resolveLine(lines(ids[0]),row);
  }
  function add(key,qty){
    if(key)used.set(key,positive(qty)?round((used.get(key)||0)+qty):Infinity);
  }
  function consume(doc){
    if(!active(doc))return;
    const detailed=new Set();
    for(const row of rowsOf(doc)){
      const key=row.sourceLineKey||source(row)?.key;
      if(key)add(key,Number(row.qty));
      for(const id of idsOf(row)){
        detailed.add(id);
        if(!key)blocked.add(id);
      }
    }
    for(const id of idsOf(doc))if(!detailed.has(id))blocked.add(id);
    for(const id of doc.sourceSettlementRowIds||[]){
      if(!rowsOf(doc).some(i=>i.sourceSettlementRowId===id))add('old:'+doc.sourceSettlementId+':'+id,Infinity);
    }
  }
  docs.forEach(consume);
  function available(line){
    if(line.review || line.jobId && blocked.has(String(line.jobId)))return 0;
    return positive(line.qty)?Math.max(0,round(line.qty-(used.get(line.key)||0))):null;
  }
  function unbilled(job){
    return lines(job.id).map(r=>({...r,remaining:available(r)})).filter(r=>r.remaining!==0);
  }
  function preview(report){
    if(report.kind!=='projects')return report;
    for(const row of [...report.work,...report.material]){
      const original=source(row);
      const left=original?available(original):null;
      row.remaining=left==null?null:Math.min(row.qty??left,left);
      if(!original&&approved.get(String(row.jobId))?.rows.has(row.key))row.remaining=0;
    }
    return report;
  }

  function records(includePeople=false){
    return [
      ...work.filter(r=>r.kind==='projects').map(record=>({kind:'work',record})),
      ...editors.filter(r=>includePeople||r.mode!=='people').map(record=>({kind:'editor',record})),
      ...docs.filter(r=>r.type==='internal'&&!r.personEmail&&r.kind!=='people'&&!r.payroll).map(record=>({kind:'internal',record}))
    ];
  }
  function adapt({kind,record:r}){
    assertOwner(r);
    const pairs = kind==='work'?[...(r.work||[]).map(x=>[x,'work']),...(r.material||[]).map(x=>[x,'material'])]:
      kind==='editor'?[...(r.hours||[]).map(x=>[x,'work']),...(r.materials||[]).map(x=>[x,'material'])]:
      rowsOf(r).filter(x=>x.type!=='section').map(x=>[x,x.refKind]);
    const projectIds=unique([r.projectId,r.filters?.projectId,...(r.projects||[]).map(x=>x.id),...pairs.map(([x])=>x.projectId)]);
    const projectId=projectIds[0]||'';
    const project=projects.find(p=>p.id===projectId);
    const projectName=project?.name||r.projectName||name(r.project)||r.projects?.[0]?.name||name(pairs[0]?.[0].project);
    const object=unique([r.objectName,...(r.sites||[]).map(x=>x.name),...pairs.map(([x])=>x.object||x.site)]).join(', ');
    const customerId=r.customer?.id||r.customerId||project?.customerId||'';
    const rows=pairs.map(([x,type],i)=>{
      assertOwner(x);
      const id=String(x.id||x.key||'line-'+i);
      const qty=kind==='editor'&&type==='work'?x.hours:x.qty;
      const price=kind==='editor'?x.saleUnit:x.price;
      const desc=text(x.description||x.desc||x.name);
      const jobIds=idsOf(x);
      const original=jobIds.length?source({...x,refKind:type}):null;
      const uom=text(x.uom||original?.uom);
      let reason='';
      if(kind==='editor'&&x.billable!==true||x.billable===false||x.internalOnly||x.ownership==='own')reason='Interna postavka ni zaračunljiva.';
      else if(!desc||!positive(qty)||!Number.isFinite(price)||price<0)reason='Dopolni opis, količino in prodajno ceno.';
      else if(original?.review)reason=original.review;
      else if(jobIds.length&&!original||!jobIds.length&&idsOf(r).length)reason=ambiguous;
      else if(kind==='internal'&&!jobIds.length&&x.billable!==true&&!projectId)reason=ambiguous;
      else if(original&&projectId&&jobMap.get(jobIds[0])?.projectId!==projectId)reason=ambiguous;
      // Preserve the row identity on copies. Never use the editable display title.
      const manuallyAssigned=x.id&&!/^(ure|mat)-\d+$/.test(x.id);
      const key=original?.key||'manual:'+JSON.stringify([projectId,manuallyAssigned?'':r.sourceSettlementId||r.id,type,id]);
      const capacity=original?.qty??qty;
      const left=available({key,jobId:original?.jobId,qty:capacity});
      const remaining=reason||used.has('old:'+r.id+':'+id)?0:Math.min(qty,left??0);
      return {id,desc,qty,remaining,price,uom,reason,key,capacity,jobId:original?.jobId,kind:type,
        taxCategory:x.taxCategory||(type==='material'?'goods':'service'),vat:x.vat??null,
        section:x.section||x.group||'',objectId:original?.objectId||x.objectId||x.siteId||''};
    });
    let reason='';
    if(kind==='work'&&!require('./work-flow').validForBilling(r))reason='Izberi potrjeno in veljavno različico obračuna.';
    else if(projectIds.length>1)reason='Za račun izberi obračun enega projekta.';
    else if(/^storn|^preklic/i.test(r.status))reason='Obračun je preklican.';
    else if(new Set(rows.map(x=>x.id)).size!==rows.length)reason='Oznake postavk niso enolične. Preveri izvor.';
    else if(!rows.some(x=>x.remaining>0))reason=rows.find(x=>x.reason)?.reason||'Vse postavke so že na računu ali osnutku.';
    const current=docs.find(d=>active(d)&&draft(d)&&d.sourceSettlementId===r.id);
    return {id:r.id,kind,version:r.version||1,number:r.number||r.no||'',title:r.title||[object?'Obračun objekta':'Obračun projekta',projectName,object].filter(Boolean).join(' · '),
      customer:customers.find(c=>c.id===customerId)?.name||r.customer?.name||project?.customerName||'',
      customerId,project:projectName,projectId,object,from:r.periodFrom||r.from||r.serviceRange?.from||r.date||'',
      to:r.periodTo||r.to||r.serviceRange?.to||r.date||'',status:r.status||'Shranjen',reason,remaining:total(rows),
      revision:r.updatedAt??r.createdAt??r.ts??null,draftId:current?.id||'',rows};
  }
  function list(){
    return records().map(adapt).map(r=>({...r,rows:r.rows.map(({id,desc,qty,remaining,price,uom,reason,section,vat,taxCategory})=>({id,desc,qty,remaining,price,uom,reason,section,vat,taxCategory}))}));
  }

  function transfer(id,body,actor,adapter){
    const legacyEditor=adapter==='editor';
    const matches=records(legacyEditor).filter(r=>r.record.id===id&&(!adapter||adapter===r.kind));
    if(matches.length!==1)fail('Izberi en veljaven obračun.',404);
    const record=adapt(matches[0]);
    if(matches[0].kind==='work'&&!require('./work-flow').validForBilling(matches[0].record))fail(record.reason);
    if(!legacyEditor&&body.confirmed!==true)fail('Potrdi prenos v osnutek računa.',400);
    if(body.revision!=null&&body.revision!==record.revision)fail('Obračun se je spremenil. Ponovno ga odpri.');
    const customerId=body.customerId||record.customerId;
    if(record.customerId&&customerId!==record.customerId)fail('Stranka se ne ujema z obračunom.',400);
    const customer=customers.find(c=>c.id===customerId);
    if(customerId&&!customer)fail('Izberi veljavno stranko.',400);
    if(customer)assertOwner(customer);
    const requestId=text(body.requestId);
    const billingMode=mode(body.billingMode??'selected');
    const billingIntent=crypto.createHash('sha256').update(JSON.stringify([billingMode,customerId,
      body.itemIds,body.quantities,body.units])).digest('hex');
    const previous=docs.find(d=>active(d)&&d.sourceSettlementId===id&&requestId&&d.billingRequest===requestId);
    if(previous){
      if(previous.billingIntent&&previous.billingIntent!==billingIntent)fail('Ponovljena zahteva ima drugačne postavke ali način prikaza. Odpri shranjeni osnutek.');
      return {doc:previous,created:false};
    }
    const ids=body.itemIds??(adapter==='work'||billingMode!=='selected'?record.rows.filter(r=>r.remaining>0).map(r=>r.id):null);
    if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length){
      if(adapter==='work'&&record.draftId)return {doc:docs.find(d=>d.id===record.draftId),created:false};
      fail('Izberi zaračunljive postavke.',400);
    }
    const selected=ids.map(id=>{
      const row=record.rows.find(x=>x.id===id);
      if(!row||row.reason)fail(row?.reason||'Izbrana vrstica ne obstaja.',400);
      return row;
    });
    const retry=docs.find(d=>active(d)&&draft(d)&&d.sourceSettlementId===id&&selected.length===d.items.length&&
      selected.every(row=>d.items.some(i=>i.sourceSettlementRowId===row.id&&
        (body.quantities?.[row.id]==null||Number(body.quantities[row.id])===i.qty))));
    if(retry){
      if(body.billingMode&&retry.billingMode!==billingMode)fail('Izbor je že v osnutku. Za drug prikaz odpri ta osnutek.');
      if(legacyEditor&&!requestId)fail('Izbrana postavka je že vključena v osnutek.',409);
      return {doc:retry,created:false};
    }
    if(record.reason)fail(record.reason);
    if(billingMode==='all'&&record.rows.some(row=>!row.reason&&row.remaining>0&&
      (!ids.includes(row.id)||body.quantities?.[row.id]!=null&&body.quantities[row.id]!==row.remaining)))
      fail('Za delno količino ali izbor postavk uporabi izbrane vrstice.',400);
    const pending=new Map();
    const items=selected.map(row=>{
      const qty=body.quantities?.[row.id]??row.remaining;
      if(!positive(qty)||qty>row.remaining)fail('Izbrana količina presega preostanek. Osveži obračun.');
      const uom=row.uom||text(body.units?.[row.id]);
      if(!uom||uom.length>24)fail('Dopolni mersko enoto pred prenosom.',400);
      const item={id:row.id,desc:row.desc,qty,price:row.price,uom,vat:row.vat,discount:0,billable:true,
        sourceLineKey:row.key,sourceSettlementRowId:row.id,sourceSettlementId:id,
        sourceObjectId:row.objectId,taxCategory:row.taxCategory,section:row.section,
        ...(row.jobId?{sourceJobId:row.jobId,sourceJobIds:[row.jobId]}:{})};
      const left=available({key:row.key,jobId:row.jobId,qty:row.capacity});
      const selectedQty=round((pending.get(row.key)||0)+qty);
      if(selectedQty>left)fail('Ista izvedba je izbrana večkrat.');
      pending.set(row.key,selectedQty);
      return item;
    });
    const doc=company.applyScope({id:crypto.randomUUID(),type:'invoice',status:'Osnutek',no:'',items,customer:customer||{},
      date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'}).format(new Date()),
      projectId:record.projectId,project:record.project,sourceSettlementId:id,sourceSettlementNo:record.number,
      billingMode,billingIntent,sourceSettlementVersion:record.version,
      sourceSettlementRowIds:ids,sourceJobIds:unique(items.map(i=>i.sourceJobId)),billingRequest:requestId,billingVersion:1,
      sourceKey:'settlement:'+id,vatConfirmed:false,notes:'',settingsSnapshot:settings,
      ts:Date.now(),createdBy:actor,totals:calc.documentTotals(items)});
    return {doc,created:true};
  }
  return {list,transfer,preview,unbilled,source,available,add,adapt,records};
}

// Validate the full PUT as a single replacement. Count unchanged reservations
// first so that changing a draft reserves only the new quantity, never both.
function validate(input,incoming){
  const stored=new Map(input.docs.map(d=>[d.id,d]));
  const changes=[],fixed=[];
  for(const doc of incoming){
    const old=stored.get(doc.id);
    if(old?.billingVersion && doc.type!=='invoice')fail('Vrste rezerviranega računa ni mogoče spremeniti.');
    if(!active(doc))continue;
    if(old&&!draft(old)&&active(old)){fixed.push(doc);continue;}
    if(old?.billingVersion && old.billingVersion!==doc.billingVersion)fail('Osnutek se je spremenil. Ponovno ga odpri.');
    if(old?.billingVersion && JSON.stringify(old)===JSON.stringify(doc)){fixed.push(doc);continue;}
    if(!old?.billingVersion){
      delete doc.billingRequest;
      delete doc.billingVersion;
    }
    if(!old?.billingVersion&&!rowsOf(doc).some(i=>i.sourceLineKey||idsOf(i).length||i.sourceSettlementRowId)){
      if(idsOf(doc).length)doc.billingReview=ambiguous;
      fixed.push(doc);
      continue;
    }
    changes.push({old,doc});
  }
  if(!changes.length)return;
  const book=ledger({...input,docs:[...fixed,...input.docs.filter(d=>d.type==='internal')]});
  for(const {old,doc} of changes){
    if(old?.billingRequest)doc.billingRequest=old.billingRequest;
    if(old?.billingIntent)doc.billingIntent=old.billingIntent;
    const previous=new Map(rowsOf(old||{}).map(r=>[r.id,r]));
    const seen=new Set(),linked=[];
    const record=old?.sourceSettlementId&&book.records(true).find(s=>s.record.id===old.sourceSettlementId);
    const report=record&&book.adapt(record);
    if(report){
      doc.billingMode=mode(doc.billingMode??old.billingMode??'selected');
      doc.sourceSettlementId=report.id;
      doc.sourceSettlementNo=report.number;
      doc.sourceSettlementVersion=report.version;
      if(record.kind==='work'&&!require('./work-flow').validForBilling(record.record))fail('Obračun ni več potrjen.');
    }
    if(report?.projectId&&doc.projectId!==report.projectId)fail('Projekt se ne ujema z obračunom.');
    if(report?.customerId&&doc.customer?.id!==report.customerId)fail('Stranka se ne ujema z obračunom.');
    for(const row of rowsOf(doc)){
      const saved=previous.get(row.id);
      if(saved?.sourceLineKey){
        if(row.sourceLineKey&&row.sourceLineKey!==saved.sourceLineKey)fail('Izvora shranjene postavke ni dovoljeno zamenjati.');
        for(const k of ['sourceLineKey','sourceJobId','sourceJobIds','sourceSettlementRowId','sourceSettlementId','sourceObjectId']){
          if(saved[k]!==undefined)row[k]=saved[k];
          else delete row[k];
        }
      }
      if(!row.sourceLineKey&&!idsOf(row).length&&!row.sourceSettlementRowId)continue;
      if(!row.id||seen.has(row.id))fail('Vrstica računa mora imeti enolično oznako.');
      seen.add(row.id);
      const settlementRow=report?.rows.find(x=>x.id===row.sourceSettlementRowId);
      if(row.sourceSettlementRowId&&(!saved||!settlementRow||settlementRow.reason||settlementRow.key!==row.sourceLineKey))fail(ambiguous);
      if(settlementRow)row.section=settlementRow.section;
      const original=idsOf(row).length?book.source(row):settlementRow;
      const line=original&&{...original,qty:original.qty??settlementRow?.capacity,
        uom:original.uom||settlementRow?.uom||saved?.uom};
      if(!line||!positive(row.qty)||!positive(line.qty))fail(ambiguous);
      if(line.jobId&&doc.projectId&&input.jobs.find(j=>j.id===line.jobId)?.projectId!==doc.projectId)fail('Dnevnik pripada drugemu projektu.');
      if(line.uom&&unitKey(line.uom)!==unitKey(row.uom))fail('Merska enota se ne ujema z izvorom.');
      const left=book.available(line);
      if(row.qty>left||settlementRow&&row.qty>settlementRow.remaining)fail('Izvedba je že obračunana ali rezervirana. Preostanek je '+left+' '+(line.uom||'')+'.');
      book.add(line.key,row.qty);
      row.sourceLineKey=line.key;
      if(line.jobId){row.sourceJobId=line.jobId;row.sourceJobIds=[line.jobId];}
      linked.push(row);
    }
    if(old?.billingVersion&&!linked.length&&rowsOf(doc).length)fail('Manjka povezava z izvorom. Preveri postavke ali zavrzi osnutek.');
    doc.sourceJobIds=unique(linked.map(i=>i.sourceJobId));
    if(old?.sourceSettlementId)doc.sourceSettlementRowIds=linked.map(r=>r.sourceSettlementRowId).filter(Boolean);
    doc.billingVersion=(old?.billingVersion||0)+1;
    if(draft(doc))doc.no='';
  }
}
module.exports={ledger,validate};
