'use strict';
const crypto=require('node:crypto');
const {validDate}=require('./journal-date');
const {fingerprint,bankCents}=require('./import-core');
const text=value=>String(value??'').trim();
const iban=value=>text(value).replace(/\s/g,'').toUpperCase();
const present=value=>value!=null&&text(value)!=='';
const later=(x,y)=>x>y?x:y;
const latest=(list,to)=>list.reduce((best,row)=>validDate(row.date)&&(!to||row.date<=to)&&
  (!best||row.date>best.date)?row:best,null);
function identity(a){
  const own=iban(a.accountIban),card=text(a.cardLast4).replace(/\D/g,'').slice(-4),bank=text(a.bankName).toLowerCase();
  return own?'iban:'+own:card&&bank?'card:'+bank+':'+card:null;
}
function normalize(a){
  const currency=text(a.currency||'EUR').toUpperCase(),key=identity(a);
  if(!/^[A-Z]{3}$/.test(currency))throw new Error('Neveljavna valuta računa.');
  if(a.accountIban&&!/^[A-Z]{2}[A-Z0-9]{13,32}$/.test(iban(a.accountIban)))throw new Error('Neveljaven IBAN lastnega računa.');
  return {
    id:key?'bank-'+crypto.createHash('sha256').update(key+'|'+currency).digest('hex').slice(0,24):text(a.id)||crypto.randomUUID(),
    name:text(a.name||a.bankName||(a.kind==='cash'?'Gotovina':'Račun')),bankName:text(a.bankName),
    accountIban:iban(a.accountIban),cardLast4:text(a.cardLast4).replace(/\D/g,'').slice(-4),currency,
    kind:a.accountIban?'bank':['bank','card','cash'].includes(a.kind)?a.kind:a.cardLast4?'card':'bank',
    linkedAccountId:text(a.linkedAccountId),snapshots:Array.isArray(a.snapshots)?a.snapshots:[]
  };
}
function entry(date,value,source){
  const cents=bankCents(value);
  if(!validDate(date)||cents==null)throw new Error('Za stanje računa vpiši veljaven znesek in datum.');
  return {date,amount:cents/100,source};
}
function store(list,row,manual){
  const existing=list.findIndex(x=>x.date===row.date);
  if(existing<0){list.push(row);return row;}
  const old=list[existing];
  if(bankCents(old.amount)===bankCents(row.amount))return old;
  if(manual&&old.source==='ročno'){list[existing]=row;return row;}
  throw new Error('Različni stanji istega računa na '+row.date+'. Preveri izvirnik in datum.');
}
function balances(account,raw,manual,transactions){
  const source=manual?'ročno':text(raw.sourceFile)||'izpisek';
  if(present(raw.closingBalance)){
    const row=entry(raw.balanceDate,raw.closingBalance,source);
    store(account.snapshots??=[],row,manual);
  }
  let opening;
  if(present(raw.openingBalance)){
    opening=store(account.openings??=[],entry(raw.openingDate,raw.openingBalance,source),manual);
  }
  if(present(raw.completeThrough)){
    opening??=latest(account.openings||[],raw.completeThrough);
    if(!opening||!validDate(raw.completeThrough)||raw.completeThrough<opening.date)
      throw new Error('Popoln promet potrdi od znanega začetnega stanja do veljavnega končnega datuma.');
    if(!manual&&opening.completeThrough>=raw.completeThrough)return;
    opening.completeThrough=raw.completeThrough;
    opening.confirmedBy=source;
    if(manual&&Array.isArray(transactions)){
      const {rows,invalid}=collect(transactions.filter(t=>t.accountId===account.id&&
        text(t.currency||'EUR').toUpperCase()===account.currency));
      if(invalid)throw new Error('Najprej razreši sporne datume in zneske na računu.');
      opening.statementTotals=movements(rows,opening.date,opening.completeThrough);
    }else if(!manual&&raw.statementTotals)opening.statementTotals=structuredClone(raw.statementTotals);
    else delete opening.statementTotals;
  }
}
function merge(accounts,incoming){
  const copy=structuredClone(accounts),byId=new Map(copy.map(a=>[a.id,a]));
  for(const raw of incoming){
    const row=normalize(raw);
    let account=byId.get(row.id);
    if(!account){
      account={...row,snapshots:[]};
      byId.set(row.id,account);copy.push(account);
    }else if(account.currency!==row.currency)throw new Error('Izpisek ne ustreza valuti računa.');
    if(!account.bankName)account.bankName=row.bankName;
    balances(account,raw,false);
  }
  return copy;
}

function save(accounts,raw={},transactions){
  const next=structuredClone(accounts);
  const old=raw.id?next.find(a=>a.id===raw.id):null;
  if(raw.id&&!old)throw new Error('Račun ne obstaja.');
  const row=normalize({...old,...raw});
  if(!row.name)throw new Error('Vpiši naziv računa.');
  if(old&&(identity(old)!==identity(row)||old.currency!==row.currency))
    throw new Error('Za drug račun ali valuto dodaj ločen račun. Obstoječa zgodovina ostane pri izvirniku.');
  if(old)row.id=old.id;
  const index=next.findIndex(a=>a.id===row.id);
  if(row.linkedAccountId){
    const parent=next.find(a=>a.id===row.linkedAccountId);
    if(!parent||parent.archivedAt||parent.id===row.id||parent.linkedAccountId||parent.currency!==row.currency||
       row.kind!=='card'||next.some(a=>a.linkedAccountId===row.id))
      throw new Error('Kartico poveži z veljavnim glavnim računom iste valute.');
  }
  // Never accept client-provided history or an archive marker on this route.
  const stored=next[index];
  const updated={...stored,...row,snapshots:stored?.snapshots||[]};
  balances(updated,raw,true,transactions);
  if(index<0)next.push(updated);else next[index]=updated;
  return next;
}

function period(options){
  const query={from:text(options.from),to:text(options.to),accountId:text(options.accountId),
    currency:text(options.currency).toUpperCase(),archived:text(options.archived)||'all'};
  if(query.from&&!validDate(query.from)||query.to&&!validDate(query.to)||query.from&&query.to&&query.from>query.to)
    throw new Error('Izberi veljavno obdobje prometa od in do.');
  if(query.currency&&!/^[A-Z]{3}$/.test(query.currency))throw new Error('Izberi veljavno valuto.');
  if(!['all','active','archived'].includes(query.archived))throw new Error('Preveri filter arhiviranih računov.');
  return query;
}
function movements(rows,from,to){
  let inflow=0,outflow=0,transactionCount=0;
  for(const row of rows){
    if(from&&row.date<from||to&&row.date>to)continue;
    if(row.type==='out')outflow+=row.cents;
    else inflow+=row.cents;
    transactionCount++;
  }
  if(!Number.isSafeInteger(inflow)||!Number.isSafeInteger(outflow))throw new Error('Promet je prevelik za natančen izračun.');
  return {inflow:inflow/100,outflow:outflow/100,movement:(inflow-outflow)/100,transactionCount};
}
function matchesControls(opening,rows){
  const control=opening.statementTotals;
  if(!control)return true;
  const actual=movements(rows,opening.date,opening.completeThrough);
  return actual.transactionCount===control.transactionCount&&actual.inflow===control.inflow&&actual.outflow===control.outflow;
}
function collect(rows){
  const seen=new Map(),result=[];
  let invalid=false,duplicates=0;
  for(const row of rows){
    const cents=bankCents(row.amount);
    if(!validDate(row.date)||!(cents>0)||!['in','out'].includes(row.type)){invalid=true;continue;}
    const source=row.transactionId||row.importFingerprint||row.source==='bank-import';
    const id=source?fingerprint(row):row.id;
    if(id&&seen.has(id)){
      const other=seen.get(id);
      if(other.cents!==cents||row.type!==other.type||row.date!==other.date)invalid=true;
      duplicates++;
      continue;
    }
    const tx={date:row.date,type:row.type,cents};
    if(id)seen.set(id,tx);
    result.push(tx);
  }
  return {rows:result,invalid,duplicates};
}
function accountView(account,transactions,query,legacy){
  const {rows,invalid,duplicates}=collect(transactions);
  const opening=latest(account.openings||[],query.to),statement=latest(account.snapshots||[],query.to);
  const through=opening?.completeThrough;
  const last=rows.reduce((date,row)=>later(date,row.date),query.from);
  const to=query.to||[opening?.date,through,statement?.date].filter(Boolean).reduce(later,last);
  const periodTotals=movements(rows,query.from,to);
  // Opening means start of that booking day. A closing statement already
  // includes that day's entries. A date filter narrows turnover, not the base.
  const complete=!!opening&&validDate(through)&&through>=to&&!invalid&&matchesControls(opening,rows);
  const calculated=complete?{
    amount:(bankCents(opening.amount)+bankCents(movements(rows,opening.date,to).movement))/100,
    date:to,source:'Začetno stanje in potrjen promet · '+(opening.confirmedBy||opening.source||'ročno')
  }:null;
  const difference=calculated&&statement&&statement.date===calculated.date?
    (bankCents(statement.amount)-bankCents(calculated.amount))/100:null;
  const warnings=[];
  if(!opening)warnings.push('Za izračun manjka začetno stanje z datumom.');
  else if(!complete)warnings.push('Popolnost prometa od začetnega stanja do izbranega datuma ni potrjena.');
  if(invalid)warnings.push('Preveri datume in zneske spornih transakcij.');
  if(duplicates)warnings.push('Podvojene knjižbe so upoštevane le enkrat.');
  if(difference)warnings.push('Stanje izpiska in izračun za isti datum se razlikujeta. Preveri otvoritev in knjižbe. Do uskladitve je račun izločen iz skupnega stanja.');
  if(statement&&statement.date!==to)warnings.push('Zaključno stanje je z drugega datuma. Dodatni promet ni prištet izpisku.');
  const known=difference?null:(calculated||statement);
  let balance=known?.amount??null,balanceDate=known?.date||null;
  if(legacy&&!opening&&statement){
    const extra=rows.filter(t=>t.date>statement.date);
    balance=(bankCents(statement.amount)+bankCents(movements(extra).movement))/100;
    balanceDate=extra.reduce((date,row)=>later(date,row.date),statement.date);
  }
  return {...account,...periodTotals,from:query.from,to,opening,statement,calculated,complete,difference,
    balance,balanceDate,baseDate:opening?.date||statement?.date||null,warning:warnings.join(' '),
    duplicates,included:!account.linkedAccountId&&!account.archivedAt};
}

function summary(accounts,transactions,options){
  // The old two-argument API historically rolled a snapshot forward without a
  // completeness check. Do not use it for the UI. Pass {} even without filters.
  const legacy=options===undefined,query=period(options||{});
  const groups=new Map(accounts.map(a=>[a.id+'|'+a.currency,[]]));
  let unassigned=0;
  for(const tx of transactions){
    const currency=text(tx.currency||'EUR').toUpperCase();
    const group=groups.get(tx.accountId+'|'+currency);
    if(group)group.push(tx);
    else if(!query.accountId&&(!query.currency||query.currency===currency)&&(!query.from||tx.date>=query.from)&&(!query.to||tx.date<=query.to))unassigned++;
  }
  const rows=accounts.filter(a=>(!query.accountId||a.id===query.accountId)&&(!query.currency||query.currency===a.currency)&&
    (query.archived==='all'||(query.archived==='archived')===!!a.archivedAt))
    .map(a=>accountView(a,groups.get(a.id+'|'+a.currency),query,legacy));
  const totals={};
  for(const a of rows.filter(a=>a.included)){
    const t=totals[a.currency]??={bank:0,cash:0,total:0,unknown:0,inflow:0,outflow:0,movement:0};
    for(const key of ['inflow','outflow','movement'])t[key]=(bankCents(t[key])+bankCents(a[key]))/100;
    if(a.balance==null)t.unknown++;
    else for(const key of [a.kind==='cash'?'cash':'bank','total'])t[key]=(bankCents(t[key])+bankCents(a.balance))/100;
  }
  return {accounts:rows,totals,unassigned,filters:query};
}
function setArchived(accounts,id,archive,at=Date.now()){
 const rows=structuredClone(accounts),row=rows.find(a=>a.id===id);if(!row)throw new Error('Račun ne obstaja.');
 if(archive&&rows.some(a=>a.linkedAccountId===id&&!a.archivedAt))throw new Error('Najprej arhiviraj ali preveži aktivne povezane kartice.');
 if(!archive&&row.linkedAccountId&&rows.some(a=>a.id===row.linkedAccountId&&a.archivedAt))throw new Error('Najprej ponovno aktiviraj glavni račun.');
 if(archive)row.archivedAt=at;else delete row.archivedAt;return rows;
}
module.exports={identity,normalize,merge,save,summary,setArchived};
