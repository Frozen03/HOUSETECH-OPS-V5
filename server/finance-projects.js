'use strict';
const {isDeepStrictEqual}=require('node:util');
const {assertOwner}=require('./knowledge-context');
const {journalDay,validDate}=require('./journal-date');
const {resolver}=require('./journal-duplicates');
const {compare,unitKey}=require('./item-identity');
const {lineNetCents}=require('../web/finance-calc');

const text=value=>typeof value==='string'?value.trim():'';
const currency=row=>text(row.currency).toUpperCase()||'EUR';
const cancelled=row=>/^(storn|cancel|preklic)/i.test(text(row.status));
const paid=row=>/^(plačano|paid|poravnano)$/i.test(text(row.status));
const reviewed=row=>row.reviewed!==false&&/^(odprto|pregledano|delno plačano|plačano|paid|poravnano)$/i.test(text(row.status));
const euros=n=>n==null?null:n/100;
function decimal(value){
  if(typeof value==='number')return Number.isFinite(value)&&value>=0?value:null;
  return /^\d+(?:[.,]\d+)?$/.test(text(value))?Number(value.replace(',','.')):null;
}
function cents(value){
  const n=decimal(value);
  if(n==null||!/^\d+(?:[.,]\d{1,2})?$/.test(String(value).trim()))return null;
  const result=Math.round(n*100);
  return Number.isSafeInteger(result)&&result/100===n?result:null;
}
function add(a,b){
  if(!Number.isSafeInteger(a+b))throw new Error('Znesek projekta je prevelik. Preveri izvirnike.');
  return a+b;
}
function value(qty,price){
  const quantity=decimal(qty),unit=decimal(price);
  return quantity>0&&unit!=null?lineNetCents({qty:quantity,price:unit}):null;
}
function projectIndex(projects){
  const index=new Map();
  for(const p of projects){
    assertOwner(p);
    index.set(p.id,new Set((p.objects||[]).map(o=>o.id)));
  }
  return index;
}

function journalRows(jobs){
  const materials=[],labour=[];
  for(const job of jobs){
    assertOwner(job);
    const entries=job.objectEntries?.length?job.objectEntries:[job];
    const objects=new Set(entries.map(e=>e.objectId||''));
    const common={projectId:job.projectId||'',date:journalDay(job),jobId:job.id};
    labour.push({...common,id:job.id,job,objectId:objects.size===1?[...objects][0]:''});
    for(const entry of entries){
      assertOwner(entry);
      for(const [i,row] of (entry.materials||[]).entries()){
        assertOwner(row);
        if(decimal(row.qty)===0)continue;
        const objectId=entry.objectId||(!job.objectEntries?.length&&row.objectId)||'';
        materials.push({...common,id:'material:'+job.id+':'+objectId+':'+i,objectId,row});
      }
    }
  }
  return {materials,labour};
}

// Never trust a browser's remainder. Every part is checked and the final
// unassigned balance is derived from the original amount, in integer cents.
function split(row,projects,kind){
  const total=cents(row.amount);
  if(!(total>0))throw new Error('Preveri znesek in največ dve decimalni mesti.');
  const explicit=Object.hasOwn(row,'allocations');
  if(explicit&&(!Array.isArray(row.allocations)||row.allocations.length>500))throw new Error('Preveri razdelitev po projektih.');
  if(explicit&&row.materialKeys?.length)throw new Error('Porabo materiala izberi pri delu posameznega projekta.');
  if(!explicit&&!row.projectId&&(row.objectId||row.materialKeys?.length))throw new Error('Za objekt ali porabo materiala izberi projekt.');
  const parts=explicit?row.allocations:row.projectId?[row]:[];
  const result=[],seen=new Set();
  let remainder=total;
  for(const part of parts){
    assertOwner(part);
    const projectId=text(part.projectId),objectId=text(part.objectId);
    if(!projectId||!projects.has(projectId))throw new Error('Izberi obstoječ projekt za vsak del razdelitve.');
    if(part.objectId!=null&&typeof part.objectId!=='string'||objectId&&!projects.get(projectId).has(objectId)){
      throw new Error('Izberi objekt izbranega projekta.');
    }
    const key=JSON.stringify([projectId,objectId]);
    if(seen.has(key))throw new Error('Isti projekt in objekt sta v razdelitvi večkrat.');
    seen.add(key);
    const amount=cents(part.amount);
    if(!(amount>0)||amount>remainder)throw new Error('Znesek razdelitve mora biti pozitiven in ne sme preseči preostanka.');
    remainder-=amount;
    const materialKeys=part.materialKeys??[];
    if(!Array.isArray(materialKeys)||materialKeys.some(k=>!text(k))||kind!=='received'&&materialKeys.length){
      throw new Error('Porabo materiala poveži s prejetim računom.');
    }
    result.push({projectId,objectId,amount,materialKeys});
  }
  if(remainder)result.push({projectId:'',objectId:'',amount:remainder,materialKeys:[]});
  return result;
}

function validate(rows,previous,projects,{kind,jobs=[]}){
  if(!Array.isArray(rows)||!['received','transaction'].includes(kind))throw new Error('Preveri seznam prejetih računov ali transakcij.');
  const old=new Map(previous.map(row=>[row.id,row]));
  const scopes=projectIndex(projects),ids=new Set(),used=new Set();
  let inventory;
  for(const row of rows){
    assertOwner(row);
    if(!text(row.id)||ids.has(row.id))throw new Error('Manjka oznaka dokumenta ali je ista oznaka uporabljena večkrat.');
    ids.add(row.id);
    const unchanged=isDeepStrictEqual(row,old.get(row.id));
    if(kind==='received'&&!unchanged&&!cancelled(row)&&(row.reviewed!==true||!reviewed(row))){
      throw new Error('Preglej prejeti račun, potrdi podatke in spremeni stanje »Za pregled«.');
    }
    if(cancelled(row))continue;
    let parts;
    try{parts=split(row,scopes,kind);}catch(error){
      if(!unchanged)throw error;
      continue; // An unrelated edit may not rewrite an old, orphaned project reference.
    }
    for(const part of parts)for(const key of part.materialKeys){
      if(used.has(key))throw new Error('Ista poraba materiala je že povezana s prejetim računom.');
      used.add(key);
      if(unchanged)continue;
      if(!inventory){
        inventory=new Map();
        for(const m of journalRows(jobs).materials)inventory.set(m.id,inventory.has(m.id)?null:m);
      }
      const m=inventory.get(key);
      if(!m||m.projectId!==part.projectId||part.objectId&&m.objectId!==part.objectId){
        throw new Error('Izberi obstoječo porabo materiala istega projekta in objekta.');
      }
    }
  }
}

function purchase(row){return row.purchasePrice??row.costPrice??row.purchaseUnit??row.nabavnaCena;}
function labourValue(job,date,payroll){
  const rate=job.purchaseRate??job.nabavnaCena;
  if(rate!=null)return {amount:value(job.hours,rate),source:'nabavna urna postavka dnevnika'};
  const member=payroll?.members?.[job.email];
  const model=member?.contract?.payModel??member?.type;
  const start=member?.contract?.effectiveFrom;
  const hourly=member?.contract?.hourlyRate??member?.hourlyRate;
  if(model!=='hourly'||member.active===false||!(decimal(hourly)>0)||!validDate(date)||start&&(!validDate(start)||start>date))return {};
  return {amount:value(job.hours,hourly),source:'ocena po urni postavki v Plačah'};
}

function costs({projects=[],received=[],transactions=[],docs=[],jobs=[],materials=[],payroll,legacyPayments=[],director=false}){
  const scopes=projectIndex(projects),rows=[];
  const data=journalRows(jobs);
  const known=new Map(projects.map(p=>[p.id,{id:p.id,name:p.name,cost:0,unknown:0}]));
  const totals={cost:0,unknown:0,unallocated:0};
  const covered=new Map(),claimed=new Map(),documents=new Map(),byBankId=new Map(),payments=[];
  const resolve=resolver(materials),stock=new Map();
  for(const m of materials){assertOwner(m);stock.set(m.id,m);}
  function push(kind,meta,amount,cost,reason){
    const row={kind,projectId:'',objectId:'',linkedId:'',currency:'EUR',...meta,amount:euros(amount),cost:euros(cost),reason};
    rows.push(row);
    const project=known.get(row.projectId);
    if(cost==null){
      totals.unknown++;
      if(project)project.unknown++;
    }else if(project&&cost){
      project.cost=add(project.cost,cost);
      totals.cost=add(totals.cost,cost);
    }
    return row;
  }
  function partsOf(row,kind){
    try{return split(row,scopes,kind);}catch(error){
      if(error.message==='COMPANY_SCOPE_MISMATCH')throw error;
      return [{projectId:'',objectId:'',amount:cents(row.amount),materialKeys:[],issue:error.message}];
    }
  }
  function register(row,kind,amount,parts){
    const key=kind+'|'+row.id;
    const projectIds=[...new Set(parts.map(p=>p.projectId).filter(Boolean))];
    const record={row,kind,amount,parts,projectIds,paid:0};
    documents.set(key,record);
    for(const id of [row.bankTransactionId,...(row.bankPayments||[]).map(p=>p.transactionId)]){
      if(id)byBankId.set(id,record);
    }
  }
  for(const d of received){
    assertOwner(d);
    if(!cancelled(d))register(d,'received',cents(d.amount),partsOf(d,'received'));
  }
  for(const d of docs){
    assertOwner(d);
    if(cancelled(d)||/^(osnutek|draft)$/i.test(d.status)||!['invoice','credit','advance','offer','proforma'].includes(d.type))continue;
    const amount=cents(d.totals?.gross??d.amount);
    const ids=new Set((d.items||[]).map(i=>i.sourceObjectId||i.objectId||''));
    const objectId=d.objectId||d.agreement?.objectId||(ids.size===1?[...ids][0]:'');
    register(d,'issued',amount,[{projectId:d.projectId||'',objectId,amount}]);
  }

  // A transfer can be referenced by both the bank row and the document. Use
  // its transaction ID once, including payments predating bankPayments.
  const transactionIds=new Set();
  function payment(t,record,kind){
    const amount=cents(t.amount);
    const projectIds=record?.projectIds||[];
    const projectId=projectIds.length===1?projectIds[0]:'';
    const objectId=record?.parts.length===1?record.parts[0].objectId:'';
    if(record&&amount!=null&&currency(t)===currency(record.row))record.paid=add(record.paid,amount);
    payments.push({id:t.id,date:t.date||t.paidDate||'',projectId,objectId,projectIds,currency:currency(t),
      amount,linkedId:record?.row.id||t.linkedReceivedId||t.linkedDocId||t.docId||'',
      label:text(t.payerPayee)||text(t.description)||'Plačilo',legacy:kind==='legacy'});
  }
  function cover(projectId,objectId){
    if(!covered.has(projectId))covered.set(projectId,new Set());
    covered.get(projectId).add(objectId);
  }
  for(const t of transactions){
    assertOwner(t);
    if(t.id&&transactionIds.has(t.id))continue;
    if(t.id)transactionIds.add(t.id);
    const record=byBankId.get(t.id)||documents.get('received|'+t.linkedReceivedId)||documents.get('issued|'+t.linkedDocId);
    if(record||t.linkedReceivedId||t.linkedDocId){payment(t,record,'bank');continue;}
    for(const part of partsOf(t,'transaction')){
      const {amount,projectId,objectId}=part;
      const assigned=projectId&&t.type==='out'&&currency(t)==='EUR';
      if(assigned)cover(projectId,objectId);
      const reason=part.issue||(!projectId?'Nepovezana transakcija. Preveri izvirnik in namen.':
        t.type==='in'?'Priliv ni strošek projekta.':assigned?'Neposredno dodeljen odliv brez povezanega računa.':'Za odliv manjka preračun v EUR.');
      push('transaction',{id:t.id,date:t.date,projectId,objectId,currency:currency(t),type:t.type,
        label:text(t.payerPayee)||text(t.description)||text(t.purpose)||'Transakcija',originalAmount:euros(cents(t.amount))},
        amount,assigned?amount:projectId&&t.type==='out'?null:0,reason);
    }
  }
  for(const record of documents.values()){
    for(const entry of record.row.bankPayments||[]){
      assertOwner(entry);
      if(!entry.transactionId||transactionIds.has(entry.transactionId))continue;
      transactionIds.add(entry.transactionId);
      payment({...entry,id:entry.transactionId,currency:currency(record.row)},record,'bank');
    }
  }
  for(const p of legacyPayments){
    assertOwner(p);
    if(cancelled(p)||transactionIds.has(p.transactionId||p.bankTransactionId||p.id))continue;
    const record=documents.get('issued|'+p.docId);
    if(record)payment(p,record,'legacy');
  }
  for(const {row:d,kind,amount,parts,paid:linked} of documents.values()){
    const incoming=kind==='received';
    const settled=paid(d)?amount:cents(d.paidAmount)??linked;
    const remaining=amount==null?null:Math.max(0,amount-settled);
    const label=[text(d.no),text(incoming?d.supplier:d.customer?.name)].filter(Boolean).join(' · ')||(incoming?'Prejeti račun':'Izdani dokument');
    for(const part of parts){
      const {projectId,objectId}=part;
      const meta={id:d.id,date:d.date||'',label,projectId,objectId,currency:currency(d),status:d.status,
        originalAmount:euros(amount),paidAmount:euros(settled),remaining:euros(remaining)};
      if(!incoming){push(kind,{...meta,type:d.type},amount,0,'Izdani dokument ni nabavni strošek.');continue;}
      if(!reviewed(d)||currency(d)!=='EUR'||amount==null){
        push(kind,meta,part.amount,null,!reviewed(d)?'Prejeti račun čaka na pregled.':'Preveri izvirni znesek in preračun v EUR.');
        continue;
      }
      if(!projectId){
        totals.unallocated=add(totals.unallocated,part.amount);
        push(kind,meta,part.amount,0,part.issue||'Nerazporejeni del prejetega računa.');
        continue;
      }
      // Only a purchase without a reviewed set of journal links is still a
      // possible duplicate of other stock consumption on the same site.
      if(!part.materialKeys.length)cover(projectId,objectId);
      for(const key of part.materialKeys)claimed.set(key,{id:d.id,projectId,objectId});
      push(kind,meta,part.amount,part.amount,'Dodeljeni del celotnega zneska prejetega računa.');
    }
  }
  for(const {amount,...meta} of payments){
    push('payment',meta,amount,0,meta.legacy?'Prejšnje plačilo izdanega računa.':'Poravnava računa. Znesek se ne prišteva stroškom.');
  }

  for(const {row:m,...meta} of data.materials){
    const stockItem=stock.get(resolve(m));
    const compatible=stockItem&&unitKey(m.uom)===unitKey(stockItem.uom)&&!compare(m,stockItem).conflicts.length;
    const original=purchase(m);
    const amount=value(m.qty,original??(compatible?purchase(stockItem):null));
    const label=text(m.name)||'Material iz dnevnika';
    const claim=claimed.get(meta.id);
    const linkedId=claim&&claim.projectId===meta.projectId&&(!claim.objectId||claim.objectId===meta.objectId)?claim.id:'';
    const assigned=covered.get(meta.projectId);
    const check=assigned&&(assigned.has('')||!meta.objectId||assigned.has(meta.objectId));
    const source=original!=null?'Nabavna cena iz dnevnika.':'Ocena po nabavni ceni iz zaloge materiala.';
    let reason=amount==null?'Nabavna cena ali količina materiala ni znana.':source;
    if(linkedId)reason='Poraba je vključena v prejeti račun.';
    else if(check)reason+=' Preveri povezavo z nabavo pred prištevanjem stroška.';
    push('material',{...meta,label,qty:m.qty,uom:m.uom,linkedId:linkedId||''},amount,linkedId?0:check?null:amount,reason);
  }
  for(const {job,...meta} of data.labour){
    if(decimal(job.hours)===0)continue;
    const {amount,source}=director?labourValue(job,meta.date,payroll):{};
    const reason=amount==null?(director?'Strošek dela ni znan. Preveri ure in nabavno postavko.':'Strošek dela je na voljo direktorju.'):
      'Delo iz dnevnika, '+source+'.';
    push('labour',{...meta,label:'Delo iz dnevnika',qty:job.hours,uom:'h'},amount,amount,reason);
  }
  const summaries=Array.from(known.values(),p=>({...p,cost:euros(p.cost)}));
  return {projects:summaries,rows,totals:{...totals,cost:euros(totals.cost),unallocated:euros(totals.unallocated)}};
}

module.exports={validate,costs};
