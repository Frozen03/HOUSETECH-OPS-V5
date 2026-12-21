'use strict';
const {nameKey,unitKey,compare}=require('./item-identity');
const {quantity}=require('./field-notes');
const {amount}=require('./v5-core');
const {validDate}=require('./journal-date');
const {lineNetCents}=require('../web/finance-calc');
const knowledge=require('./knowledge-context');
const {price:listedPrice}=require('./knowledge-matching');

const text=value=>String(value??'').trim();
function round(value){
  const cents=Math.round((value+Number.EPSILON)*100);
  if(!Number.isSafeInteger(cents))throw new Error('Znesek obračuna je prevelik. Preveri količine in cene.');
  return cents/100;
}
const group=row=>JSON.stringify([row.jobId,row.objectId]);
const hourly=row=>unitKey(row.uom)==='h';
const own=(record,key)=>record!=null&&Object.hasOwn(record,key);
const money=value=>{
  const n=amount(value);
  return Number.isFinite(n)&&n>=0?n:null;
};

function anniversary(day){
  const next=String(Number(day.slice(0,4))+1)+day.slice(4);
  return validDate(next)?next:next.slice(0,8)+'28';
}
function selectedPlan(input,context,project){
  if(!input.pziId)return null;
  const plan=context.pzi?.find(p=>p.id===input.pziId);
  if(!plan||!input.projectId||plan.projectId!==input.projectId)throw new Error('Izberi PZI tega projekta.');
  knowledge.assertOwner(plan);
  if(plan.customerId&&project?.customerId&&plan.customerId!==project.customerId)throw new Error('PZI pripada drugi stranki.');
  if(plan.objectId&&input.objectIds&&!input.objectIds.includes(plan.objectId))throw new Error('PZI ne pripada izbranemu objektu.');
  return plan;
}

// Keep each line separately, including equally priced lines from different documents.
function index(rows){
  const byName=new Map();
  for(const item of rows){
    knowledge.assertOwner(item);
    const name=nameKey(item.description||item.desc||item.name);
    if(!name)continue;
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(item);
  }
  return (row,section,unit,material)=>{
    const matches=(byName.get(nameKey(row.content))||[]).filter(item=>
      (!item.projectId||item.projectId===row.projectId)&&(!item.objectId||item.objectId===row.objectId)&&
      (!section||!item.section||nameKey(section)===nameKey(item.section))&&
      (!unit||unitKey(item.uom)===unitKey(unit))&&
      (!material||((!item.catalogId||!material.catalogId||item.catalogId===material.catalogId)&&
        !compare(material,item).conflicts.length)));
    return matches;
  };
}
function planIndex(plan){
  const lines=[];
  let heading='';
  for(const row of plan?.items||[]){
    if(row.type==='section'){
      heading=text(row.name||row.description||row.desc);
      continue;
    }
    lines.push({...row,section:row.section||heading,objectId:row.objectId||plan.objectId,projectId:plan.projectId});
  }
  return index(lines);
}
function details(source,row,plan){
  const pzi=source==='pzi';
  return {source,number:pzi?plan.number||plan.name||plan.id:row?.number||'',
    date:pzi?plan.date||'':row?.date||'',lineId:pzi?row.id||row.sourceLine:row?.lineId||'',
    sourceQty:money(row?.qty),sourcePrice:source==='catalog'?listedPrice(row):money(row?.price),
    discount:money(row?.discount)??0,version:pzi?plan.version:row?.version,
    catalogId:source==='catalog'?row?.id:row?.catalogId||'',pziId:pzi?plan.id:''};
}
function installation(line){
  if(!line)return false;
  if(typeof line.includesInstallation==='boolean')return line.includesInstallation;
  return /\bdobava\s+in\s+monta[žz]a\b/i.test(line.description||line.desc||'');
}

function create(input,context){
  const {pricingMode:mode}=input,{asOf}=context;
  if(!['units','hours','all'].includes(mode))throw new Error('Izberi način obračuna po enotah ali po urah.');
  if(!validDate(asOf))throw new Error('Preveri datum priprave obračuna.');
  const project=context.projects.find(p=>p.id===input.projectId);
  const plan=selectedPlan(input,context,project);
  const knownDate=plan&&validDate(plan.date)&&plan.date<=asOf;
  const current=knownDate&&asOf<anniversary(plan.date);
  const pziMatches=planIndex(plan);
  const agreedMatches=index((context.agreements||[]).filter(line=>line.projectId===input.projectId&&
    (!project?.customerId||!line.customerId||project.customerId===line.customerId)));
  const catalog=knowledge.create({catalog:context.catalog||[],confirmedRules:context.confirmedRules});
  const materials=new Map(),limits=new Map(),notes=new Set();

  function forJournal(job,operations,all,selected){
    const from=money(job.fromMin),to=money(job.toMin);
    const hours=money(job.hours??job.durationHours??(from!=null&&to!=null?(to-from)/60:null));
    limits.set(job.id,hours);
    // Daily hours belong to the entire journal, even when only one site is selected.
    if(all.length===1&&hours>0){
      if(!operations.length&&!input.workOverrides){
        operations.push({description:job.serviceName||'Delo',objectId:job.objectId||all[0].objectId||''});
      }
      const op=operations[0];
      if(operations.length===1&&op.qty==null){
        const row={...op,content:op.description,projectId:job.projectId};
        const planned=pziMatches(row,op.section);
        const agreed=agreedMatches(row,op.section);
        if(planned.length===1&&planned[0].uom)op.uom=planned[0].uom;
        else if(agreed.length===1&&agreed[0].uom)op.uom=agreed[0].uom;
        if(!op.uom||hourly(op)){
          op.qty=hours;op.uom='h';op.source='ure iz dnevnika';
        }
      }
    }
    const selectedIds=new Set(selected.map(e=>e.objectId||''));
    return operations.filter(op=>selectedIds.has(op.objectId||''));
  }

  function price(row,kind){
    const work=kind==='work',warnings=[];
    const field=work?input.workPrices:input.materialPrices;
    const manual=own(field,row.key);
    const material=materials.get(row.key);
    const measure=work?quantity(row.description,{inside:true}):null;
    row.content=measure?.name||text(row.description);
    const matches=pziMatches(row,row.section,row.uom||measure?.uom,material);
    const item=matches.length===1?matches[0]:null;
    if(plan){
      if(!knownDate)warnings.push('Datum različice PZI je neznan ali v prihodnosti.');
      if(!matches.length)warnings.push('V PZI ni ustrezne postavke za ta objekt in enoto.');
      if(matches.length>1)warnings.push('V PZI je več ustreznih postavk.');
      if(item&&money(item.price)==null)warnings.push('V PZI manjka cena.');
      if(item&&!item.uom)warnings.push('V PZI manjka enota.');
    }
    if(item?.section)row.section=item.section;
    if(item?.uom)row.uom=item.uom;
    const offers=agreedMatches(row,row.section,row.uom,material);
    const agreed=offers.length===1?offers[0]:null;
    row.agreementId=agreed?.docId||'';
    row.section ||= agreed?.section||'';
    row.uom ||= agreed?.uom||null;
    row.includesInstallation=installation(agreed)||installation(item);
    if(offers.length>1)warnings.push('Ustreza več dogovorov ('+offers.map(o=>o.number||o.docId).join(', ')+').');
    let source='missing',chosen=null;
    if(current&&item?.uom&&money(item.price)!=null){
      source='pzi';chosen=item;
    }else if(agreed&&money(agreed.price)!=null){
      source='agreement';chosen=agreed;
    }else{
      if(agreed)warnings.push('V dogovoru manjka cena.');
      const lookup=catalog.lookup({...material,name:row.content,kind:work?'STORITVE':'MATERIAL',uom:row.uom}).item;
      if(lookup&&(!material?.catalogId||material.catalogId===lookup.id)&&listedPrice(lookup)!=null){
        source='catalog';chosen=lookup;
        row.uom ||= lookup.uom;
      }
    }
    const info=details(source,chosen,plan);
    row.priceDetails=info;
    row.price=info.sourcePrice;
    if(row.price!=null&&info.discount>0)row.price=Number((row.price*(100-info.discount)/100).toFixed(8));
    row.priceSource={pzi:'PZI · '+info.number,agreement:'Dogovor · '+info.number,catalog:'Cenik',missing:'Cena manjka'}[source];
    if(manual){
      row.price=money(field[row.key]);
      if(row.price==null&&field[row.key]!=null&&field[row.key]!=='')throw new Error('Neveljavna ročna cena za '+row.content+'.');
      info.suggestedSource=source;
      info.source='manual';
      row.priceSource='Ročni pregled';
    }
    row.priceIssue=manual?'':warnings.join(' ');
    if(row.price==null)row.priceIssue=(row.priceIssue+' Vnesi ceno.').trim();
    // Round exactly once per source line, just like the partial invoice and its attachment.
    const cents=lineNetCents(row);
    if(row.price!=null&&row.qty!=null&&cents==null)throw new Error('Znesek obračuna je prevelik. Preveri količine in cene.');
    row.value=cents==null?null:cents/100;
  }

  function apply(report){
    const bundled=new Set(),bundledWork=new Set(),byUnits=new Set(),byHours=new Set();
    for(const row of report.work){
      price(row,'work');
      const key=group(row);
      (hourly(row)?byHours:byUnits).add(key);
      if(row.includesInstallation){bundledWork.add(key);bundled.add(key);}
    }
    for(const row of report.material){
      price(row,'material');
      if(row.includesInstallation)bundled.add(group(row));
    }
    const selected=hours=>mode==='all'||mode===(hours?'hours':'units');
    const included=row=>{
      notes.add('Dobava in montaža že vključujeta interno porabo in ure ('+row.date+', '+row.object+').');
      return false;
    };
    report.work=report.work.filter(row=>hourly(row)&&!row.includesInstallation&&bundled.has(group(row))?included(row):selected(hourly(row)));
    report.material=report.material.filter(row=>{
      const key=group(row);
      if(bundledWork.has(key)||bundled.has(key)&&!row.includesInstallation)return included(row);
      return selected(!row.includesInstallation&&!byUnits.has(key)&&byHours.has(key));
    });
    const hours=new Map(),issues=new Set(report.issues);
    for(const row of [...report.work,...report.material]){
      const label=row.description+' / '+row.date+' / '+row.object;
      if(!(row.qty>0))issues.add('Dopolni količino za '+label+'.');
      if(!row.uom)issues.add('Dopolni enoto za '+label+'.');
      if(row.quantitySource==='predlog iz porabe materiala'&&!(money(input.workQuantities?.[row.key])>0))issues.add('Potrdi predlagano količino iz materiala za '+label+'.');
      if(row.priceIssue)issues.add(row.priceIssue+' Preveri ceno za '+label+'.');
      if(hourly(row)&&row.key.startsWith('work:')){
        const total=(hours.get(row.jobId)||0)+(row.qty||0);
        hours.set(row.jobId,total);
        if(limits.get(row.jobId)!=null&&total>limits.get(row.jobId)+1e-8)issues.add('Vsota ur presega ure iz dnevnika za '+row.date+'.');
      }
    }
    const sum=rows=>round(rows.reduce((total,row)=>total+(row.value??0),0));
    const labour=sum(report.work),companyMaterial=sum(report.material);
    Object.assign(report.totals,{labour,companyMaterial,ownMaterial:0,total:round(labour+companyMaterial)});
    Object.assign(report,{pricingMode:mode,asOf,pziId:plan?.id||'',pricingNotes:[...notes],issues:[...issues]});
  }
  return {catalog,materials,forJournal,apply};
}

module.exports={create};
