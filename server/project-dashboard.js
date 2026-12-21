'use strict';
const {assertOwner}=require('./knowledge-context');
const {journalDay}=require('./journal-date');
const {active}=require('./quote-agreements');
const {validForBilling}=require('./work-flow');
const {lineNetCents,dedupeAdvanceLines,issuedDocumentTotals}=require('../web/finance-calc');

const definitions={
  agreed:['Dogovorjeno','Brez DDV. Veljavni potrjeni predračuni in ponudbe z vsemi aktivnimi dodatki.'],
  performed:['Izvedeno','Dejanske ure dnevnikov, enkrat na dnevnik ne glede na število objektov.'],
  confirmed:['Potrjeno','Brez DDV. Potrjene različice projektnih in objektnih obračunov.'],
  unbilled:['Še nezaračunano','Brez DDV. Preostale količine potrjenih izvedb po ceni obračuna. Osnutki še niso izdani.'],
  issued:['Izdano','Brez DDV. Osnove izdanih računov pred odbitkom avansov, zmanjšane za dobropise.'],
  paid:['Plačano','Z DDV. Evidentirane poravnave izdanih računov in plačani avansi, vsak enkrat.'],
  open:['Odprto','Z DDV. Preostanek izdanih računov po avansih, delnih plačilih in dobropisih.'],
  cost:['Stroški','Dodeljeni stroški iz pregleda projekta. Plačilo nakupa in vključena poraba ne povečata stroška.'],
  result:['Ocena rezultata','Izdana osnova brez DDV minus dodeljeni stroški. Prejeti računi so upoštevani po dodeljenem skupnem znesku.'],
  drafts:['Osnutki računov','Brez DDV. Samo osnutki računov, ločeno od izdanih zneskov.']
};

const text=value=>typeof value==='string'?value.trim():'';
const label=value=>text(value).replace(/\S+@\S+/g,'').trim().slice(0,200);
const draft=d=>/^(osnutek|draft)$/i.test(text(d.status));
const cancelled=d=>/^(storn|cancel|preklic)/i.test(text(d.status));
const paid=d=>/^(plačano|paid|poravnano)$/i.test(text(d.status));
const eur=d=>!d.currency||text(d.currency).toUpperCase()==='EUR';
const number=value=>['string','number'].includes(typeof value)&&String(value).trim()!==''&&Number.isFinite(Number(value));
const cents=value=>number(value)?lineNetCents({qty:1,price:value}):null;
const amount=value=>value==null?null:value/100;
function net(row){
  if(!(Number(row.qty)>0)||!number(row.price)||Number(row.price)<0||Number(row.discount||0)<0||Number(row.discount||0)>100)return null;
  return lineNetCents(row);
}
function sum(values){
  let total=0;
  for(const n of values){
    if(n==null||!Number.isSafeInteger(total+n))return null;
    total+=n;
  }
  return total;
}
function scope(id,name){
  const metrics={};
  for(const [key,[title,description]] of Object.entries(definitions))
    metrics[key]={label:title,description,unit:key==='performed'?'h':'EUR',rows:[]};
  return {id,name,metrics,reasons:new Set(),warnings:[]};
}
function finish(group){
  const {metrics}=group;
  // The result has its own signed evidence, including the negative cost side.
  metrics.result.rows=[...metrics.issued.rows,...metrics.cost.rows.map(row=>({...row,
    amount:row.amount==null?null:-row.amount||0,reason:'Odšteti strošek. '+row.reason}))];
  for(const [key,m] of Object.entries(metrics)){
    const known=m.rows.filter(r=>r.amount!=null);
    m.known=amount(sum(known.map(row=>cents(row.amount))));
    m.partial=known.length!==m.rows.length||m.known==null;
    m.value=m.partial&&(!known.length||key==='result')?null:m.known;
  }
  if(metrics.result.partial)group.reasons.add('Ocena rezultata ni na voljo, dokler manjkajo stroški ali izdane osnove.');
  group.reasons=[...group.reasons];
  return group;
}

function sourceIndex(invoices){
  const keys=new Map(),settlements=new Map(),unclear=new Set();
  for(const doc of invoices){
    const precise=new Set();
    for(const item of doc.items||[]){
      if(item.type==='section'||item.advanceDeduction)continue;
      const key=item.sourceLineKey,id=item.sourceSettlementRowId;
      if(key||id){
        const record={qty:number(item.qty)&&Number(item.qty)>0?Number(item.qty):null};
        if(key)append(keys,key,record);
        if(id)append(settlements,JSON.stringify([item.sourceSettlementId||doc.sourceSettlementId,id]),record);
      }
      for(const job of [item.sourceJobId,item.jobId,...(item.sourceJobIds||[])]){
        if(!job)continue;
        if(key||id)precise.add(job);
        else unclear.add(job);
      }
    }
    for(const job of doc.sourceJobIds||[])if(!precise.has(job))unclear.add(job);
  }
  return (doc,row,id)=>{
    if(!number(row.qty)||Number(row.qty)<=0||row.jobId&&unclear.has(row.jobId))return null;
    const billed=new Set([...(keys.get(row.sourceLineKey||row.key)||[]),
      ...(settlements.get(JSON.stringify([doc.id,id]))||[])]);
    let remaining=Number(row.qty);
    for(const item of billed){
      if(item.qty==null)return null;
      remaining-=item.qty;
    }
    return remaining < -1e-8?null:Math.max(0,Number(remaining.toFixed(8)));
  };
}
function append(map,key,value){
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
}

function settlements(work,invoices,emit,reason){
  const remaining=sourceIndex(invoices),versions=new Map(),sources=new Map();
  for(const doc of work){
    if(doc.kind!=='projects'||!validForBilling(doc)||!['Potrjeno','Poslano','Sprejeto'].includes(doc.status))continue;
    const root=doc.rootId||doc.id,old=versions.get(root);
    if(!old||Number(doc.version||1)>Number(old.version||1))versions.set(root,doc);
  }
  for(const doc of versions.values()){
    const rows=[...(doc.work||[]),...(doc.material||[])];
    for(const [index,row] of rows.entries()){
      assertOwner(row);
      if(row.ownership==='own'||row.internalOnly||row.billable===false)continue;
      const id=row.id||row.key||'line-'+index;
      const projectId=row.projectId||doc.filters?.projectId||doc.projectId||'';
      const source=row.sourceLineKey||row.key||JSON.stringify([doc.id,id]);
      const key=JSON.stringify([projectId,source]);
      const before=sources.get(key);
      if(before){
        reason(projectId,'Več potrjenih obračunov navaja isto izvedbo. Preveri izvirnike.');
        if(row.price!==before.row.price||row.qty!==before.row.qty||row.uom!==before.row.uom)before.ambiguous=true;
      }else sources.set(key,{doc,row,id,projectId});
    }
  }
  for(const {doc,row,id,projectId,ambiguous} of sources.values()){
    const meta={kind:'settlement',id:doc.id,projectId,objectId:row.objectId||'',date:row.date||doc.to,
      label:[doc.number,'v'+(doc.version||1),row.content||row.description].filter(Boolean).join(' · ')};
    const price=ambiguous||!eur(doc)?null:net(row);
    emit('confirmed',meta,price,price==null?'Preveri količino, ceno in izvor potrjene izvedbe.':'Potrjena postavka obračuna.');
    const qty=remaining(doc,row,id);
    if(qty===0)continue;
    const left=qty==null||price==null?null:net({...row,qty});
    emit('unbilled',meta,left,left==null?'Preveri povezavo računa z izvedbo in njeno ceno.':
      'Na potrjenem obračunu ostane '+qty+' '+(row.uom||'')+'.');
  }
}

function issuedAmounts(d){
  const items=dedupeAdvanceLines(d.items||[]).filter(i=>i.type!=='section');
  const services=items.filter(i=>!i.advanceDeduction);
  const base=services.length?sum(services.map(net)):cents(d.totals?.net);
  let gross=cents(d.totals?.gross??d.amount);
  if(gross==null&&items.length&&items.every(i=>number(i.vat))){
    try{gross=cents(issuedDocumentTotals(items).gross);}catch{gross=null;}
  }
  return eur(d)?{base,gross}:{base:null,gross:null};
}
function payments(costs,legacy,docs){
  const seen=new Set(),byDoc=new Map();
  function add(row){
    if(!row.linkedId)return;
    const ids=[row.transactionId,row.bankTransactionId,row.id].filter(Boolean);
    if(ids.some(id=>seen.has(id)))return;
    for(const id of ids)seen.add(id);
    append(byDoc,row.linkedId,row);
  }
  for(const row of costs)if(row.kind==='payment')add(row);
  for(const d of docs)for(const p of d.bankPayments||[]){
    assertOwner(p);
    add({...p,id:p.transactionId,linkedId:d.id,currency:d.currency});
  }
  for(const p of legacy)if(!cancelled(p)&&p.id)add({...p,linkedId:p.docId,legacy:true});
  return byDoc;
}

function sales(docs,costRows,legacy,emit,reason){
  const byId=new Map(docs.map(d=>[d.id,d])),credits=new Map();
  const linked=payments(costRows,legacy,docs);
  const metadata=doc=>{
    const ref=doc.type==='credit'?byId.get(doc.referenceDocId):null;
    const objects=new Set((doc.items||[]).filter(i=>i.type!=='section'&&!i.advanceDeduction).map(i=>i.sourceObjectId||i.objectId||''));
    return {kind:'issued',id:doc.id,projectId:doc.projectId||ref?.projectId||'',
      objectId:doc.objectId||ref?.objectId||(objects.size===1?[...objects][0]:''),
      label:doc.no||doc.title||'Račun brez številke',date:doc.date};
  };
  for(const doc of docs){
    if(doc.type!=='credit'||draft(doc))continue;
    const meta=metadata(doc),{base,gross}=issuedAmounts(doc);
    emit('issued',meta,base==null?null:-Math.abs(base),'Dobropis zmanjšuje izdano osnovo.');
    if(byId.get(doc.referenceDocId)?.type==='invoice')append(credits,doc.referenceDocId,gross==null?null:Math.abs(gross));
    else reason(meta.projectId,'Preveri povezavo dobropisa z izvirnim računom.');
  }
  for(const doc of docs){
    if(!['invoice','advance'].includes(doc.type))continue;
    const meta=metadata(doc),{base,gross}=issuedAmounts(doc),invoice=doc.type==='invoice';
    if(draft(doc)){
      if(invoice)emit('drafts',{...meta,kind:'draft',label:doc.title||'Osnutek računa'},base,
        base==null?'Osnutku manjka zanesljiva osnova v EUR.':'Neizdan osnutek računa.');
      continue;
    }
    if(invoice)emit('issued',meta,base,base==null?'Preveri izdano osnovo in valuto računa.':'Izdana osnova pred odštetim avansom.');
    const entries=linked.get(doc.id)||[];
    const recorded=sum(entries.map(p=>eur(p)&&eur(doc)?cents(p.amount):null));
    for(const p of entries){
      const value=eur(p)&&eur(doc)?cents(p.amount):null;
      emit('paid',{...meta,kind:'payment',id:p.id||doc.id,linkedId:doc.id,legacy:p.legacy,date:p.date||doc.paidDate,
        label:[doc.no,p.label||'Plačilo'].filter(Boolean).join(' · ')},value,
        value==null?'Preveri valuto in znesek plačila.':invoice?'Povezano plačilo računa.':'Povezano plačilo avansa.');
    }
    const explicit=eur(doc)?cents(doc.paidAmount):null;
    const settled=paid(doc)?gross:explicit??recorded;
    if((paid(doc)||doc.paidAmount!=null)&&settled==null&&!entries.length)
      emit('paid',meta,null,'Preveri znesek in valuto poravnave.');
    if(settled!=null&&recorded!=null&&settled>recorded)
      emit('paid',{...meta,date:doc.paidDate||doc.date},settled-recorded,
        invoice?'Poravnava, označena na računu.':'Plačani avans se upošteva samo enkrat.');
    if(!invoice)continue;
    const reduction=sum(credits.get(doc.id)||[]);
    const conflict=recorded==null||settled==null||recorded>settled||gross==null||reduction==null;
    const open=conflict?null:Math.max(0,gross-settled-reduction);
    if(open!==0)emit('open',meta,open,open==null?'Preveri znesek računa, valuto in poravnave.':'Znesek za plačilo po poravnavah in dobropisih.');
    if(!conflict&&gross<settled+reduction)reason(meta.projectId,'Preveri preplačilo oziroma vračilo po dobropisu.');
  }
}

function build({projects=[],jobs=[],docs=[],work=[],costs,legacyPayments=[]}){
  const company=scope('','Podjetje'),groups=new Map(),objects=new Map();
  for(const project of projects){
    assertOwner(project);
    groups.set(project.id,scope(project.id,project.name));
    objects.set(project.id,new Map((project.objects||[]).map(o=>[o.id,o.name])));
  }
  for(const doc of docs)for(const list of [doc.items,doc.priceSnapshot]){
    if(Array.isArray(list))for(const item of list)assertOwner(item);
  }
  for(const list of [jobs,docs,work,costs?.rows||[],legacyPayments])for(const entry of list)assertOwner(entry);
  function reason(projectId,message){
    company.reasons.add(message);
    groups.get(projectId)?.reasons.add(message);
  }
  function emit(metric,source,value,why){
    const projectId=source.projectId||'';
    const row={kind:source.kind,id:source.id||'',projectId,objectId:source.objectId||'',label:label(source.label),
      amount:amount(value),date:source.date||'',reason:label(why)};
    row.objectName=objects.get(projectId)?.get(row.objectId)||'';
    for(const key of ['linkedId','jobId','legacy'])if(source[key])row[key]=source[key];
    company.metrics[metric].rows.push(row);
    const project=groups.get(projectId);
    if(project)project.metrics[metric].rows.push(row);
    else company.reasons.add('Nekatera dokazila niso povezana z obstoječim projektom.');
    if(value==null)reason(projectId,row.reason||'Manjka podatek za izračun.');
  }
  const current=docs.filter(d=>!cancelled(d));
  const quotes=new Map();
  for(const doc of current)if(doc.agreement?.confirmed&&doc.projectId)append(quotes,doc.projectId,doc);
  for(const [projectId,list] of quotes){
    try{
      const foreign=new Set(list.filter(d=>!eur(d)).map(d=>d.id));
      for(const row of active(list,projectId)){
        const value=foreign.has(row.docId)?null:net(row);
        emit('agreed',{...row,kind:'agreement',id:row.docId,label:[row.number,row.description].join(' · ')},
          value,value==null?'Preveri dogovorjeno količino, ceno in valuto.':row.kind==='addition'?'Veljavni dodatek.':'Veljavni potrjeni dogovor.');
      }
    }catch{
      emit('agreed',{kind:'agreement',id:list[0].id,projectId,label:list[0].no,date:list[0].date},
        null,'Preveri zaporedje različic potrjenih dogovorov.');
    }
  }
  for(const job of jobs){
    const ids=new Set((job.objectEntries?.length?job.objectEntries:[job]).map(e=>e.objectId||''));
    const hours=job.hours??job.durationHours;
    const value=number(hours)&&Number(hours)>=0?cents(hours):null;
    emit('performed',{kind:'job',id:job.id,projectId:job.projectId,objectId:ids.size===1?[...ids][0]:'',
      date:journalDay(job),label:job.activity||job.serviceName||'Dnevnik'},value,
      value==null?'Preveri ure v dnevniku.':'Dejanske ure brez pretvorbe dela po kosu v urno postavko.');
  }
  settlements(work,current.filter(d=>d.type==='invoice'&&!draft(d)),emit,reason);
  sales(current,costs?.rows||[],legacyPayments,emit,reason);
  for(const row of costs?.rows||[]){
    if(!['received','transaction','material','labour'].includes(row.kind))continue;
    if(!row.projectId&&row.kind==='received'&&row.amount>0){
      emit('cost',row,null,'Del prejetih računov še ni dodeljen projektom.');
      continue;
    }
    if(row.cost===0&&row.kind==='transaction')continue;
    emit('cost',row,eur(row)?cents(row.cost):null,row.reason||'Preveri strošek projekta.');
  }
  for(const group of groups.values()){
    if(group.metrics.performed.rows.length&&!group.metrics.agreed.rows.length)reason(group.id,'Za izvedeno delo ni potrjenega dogovora.');
    if(group.metrics.performed.rows.length&&!group.metrics.confirmed.rows.length)reason(group.id,'Izvedeno delo še nima potrjenega obračuna.');
  }
  return {company:finish(company),projects:Array.from(groups.values(),finish)};
}
module.exports={build};
