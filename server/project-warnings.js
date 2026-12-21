'use strict';
const {active}=require('./quote-agreements');
const {workFromJournal,amount}=require('./v5-core');
const {quantity}=require('./field-notes');
const {noteQuantity}=require('./quote-sources');
const {unitKey,nameKey}=require('./item-identity');
const {journalDay}=require('./journal-date');
const knowledge=require('./knowledge-context');

const text=value=>typeof value==='string'?value.trim():'';
const total=rows=>Number(rows.reduce((sum,row)=>sum+(row.amount??0),0).toFixed(8));
const group=(map,key,value)=>{
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
};
function byObject(rows){
  const map=new Map();
  for(const row of rows)group(map,row.objectId,row);
  return map;
}

// A confirmed work record can supply an omitted quantity, never a second
// performance of the original journal entry.
function confirmedRows(work){
  const result=new Map();
  for(const record of work){
    knowledge.assertOwner(record);
    if(record.kind!=='projects'||!['Potrjeno','Poslano','Sprejeto'].includes(record.status)||record.supersededBy)continue;
    for(const row of record.work||[]){
      knowledge.assertOwner(row);
      if(!row.key||!row.jobId)continue;
      group(result,row.key,{record,row});
    }
  }
  return result;
}

function projectWarnings(project,jobs,docs,confirmed,context){
  const result=[],projectId=project.id;
  const objects=new Map((project.objects||[]).map(o=>[o.id,o.name]));
  const sites=new Map(),performed=[],planned=[],services=[],hours=[];
  function site(objectId=''){return {projectId,objectId,objectName:objects.get(objectId)||''};}
  function warn(kind,objectId,label,unit,reason,actual,plan=[]){
    result.push({kind,...site(objectId),label,unit,reason,
      actual:actual.some(r=>r.amount!=null)?total(actual):null,
      planned:kind==='unknown'?null:total(plan),rows:[...actual,...plan]});
  }
  for(const j of jobs){
    const entries=j.objectEntries?.length?j.objectEntries:[j];
    const refs=new Set();
    for(const e of entries){
      const id=e.objectId||'';
      if(id&&e.objectName&&!objects.has(id))objects.set(id,e.objectName);
      refs.add(id);
    }
    sites.set(j,refs.size===1?[...refs][0]:'');
  }

  let rows;
  try{rows=active(docs,projectId);}
  catch{
    const reason='Preveri povezave med osnovnimi dogovori, različicami in dodatki.';
    const refs=docs.filter(d=>d.agreement?.confirmed).map(d=>({
      ...site(d.agreement.objectId),kind:'agreement',id:d.id,date:d.date,label:d.no,amount:null,reason
    }));
    warn('unknown','','Nejasen dogovor','',reason,refs);
    return result;
  }
  for(const line of rows){
    if(project.customerId&&line.customerId!==project.customerId)continue;
    const unit=unitKey(line.uom);
    const label=[line.number,line.section,line.description].filter(Boolean).join(' · ');
    const row={...site(line.objectId),kind:'agreement',id:line.docId,label,date:line.date,
      amount:line.qty,reason:line.kind==='addition'?'Veljavni dodatek':'Veljavni dogovor, različica '+line.version};
    if(!unit||!Number.isFinite(line.qty)||line.qty<=0){
      warn('unknown',line.objectId,label,unit,'Preveri količino in enoto dogovora.',[],[{...row,amount:null}]);
    }else if(unit==='h')planned.push(row);
    else services.push({row,unit,name:nameKey(line.description),catalogId:line.catalogId,section:nameKey(line.section)});
  }

  for(const job of jobs){
    const objectId=sites.get(job),date=journalDay(job);
    const base={...site(objectId),id:job.id,kind:'job',date};
    const duration=amount(job.hours??job.durationHours);
    if(Number.isFinite(duration)&&duration>=0){
      hours.push({...base,amount:duration,label:'Dnevnik dela',reason:'Dejanske ure dnevnika'});
    }else if(planned.length){
      warn('unknown',objectId,'Manjkajoče ure','h','Trajanje dela v dnevniku ni znano.',
        [{...base,label:'Dnevnik dela',amount:null,reason:'Preveri trajanje dela.'}]);
    }

    const counts=new Map();
    for(const op of workFromJournal(job,[],context)){
      const oid=op.objectId||'';
      const index=counts.get(oid)||0;
      counts.set(oid,index+1);
      const key='work:'+job.id+':'+oid+(index?':'+index:'');
      const matches=(confirmed.get(key)||[]).filter(({row,record})=>row.jobId===job.id&&
        (row.projectId||record.filters?.projectId)===projectId&&(!row.objectId||row.objectId===oid));
      const match=matches.length===1?matches[0]:null;
      const parsed=quantity(op.description,{inside:true});
      const counted=parsed.qty==null?noteQuantity(op.description):parsed;
      const ambiguous=/\d+\s*(?:ali|do|[-–—/])\s*\d+\s*(?:kos|kom|m|h|ur|svetilk|vtičnic)/iu.test(op.description);
      let qty=ambiguous?null:counted.qty,unit=unitKey(counted.uom||op.uom);
      let label=counted.name||op.description;
      let row={...base,...site(oid),amount:qty,label:op.description,reason:'Izvedba iz dnevnika'};
      if(qty==null&&match&&amount(match.row.qty)>0&&match.row.uom){
        qty=amount(match.row.qty);
        unit=unitKey(match.row.uom);
        label=match.row.content||quantity(match.row.description,{inside:true}).name||label;
        row={...site(oid),kind:'settlement',id:match.record.id,label:[match.record.number,label].filter(Boolean).join(' · '),
          date:match.row.date||date,amount:qty,reason:'Potrjena količina izvorne postavke dnevnika'};
      }
      if(unit==='h'){
        // Labour time is already counted once, from the journal, above.
        if(qty>0&&!planned.some(p=>!p.objectId||p.objectId===oid)){
          warn('extra',oid,label,unit,'Urna storitev brez dogovorjenega obsega. Preveri izvirnik.',[row]);
        }
        continue;
      }
      if(!unit||!(qty>0)||!label){
        warn('unknown',oid,label||'Delo iz dnevnika',unit,'Količina ali merska enota ni jasna. Preveri dnevnik in obračun.',[row]);
        continue;
      }
      performed.push({row,label,unit,name:nameKey(label),catalogId:op.catalogId,section:nameKey(match?.row.section)});
    }
  }

  // Group only the actuals that can draw on the same agreement rows. A site
  // can use the project pool once, never the unused balance of another site.
  function compare(actual,plan,label,unit,isHours){
    const done=byObject(actual),allowed=byObject(plan);
    const shared=allowed.get('')||[],noSite=done.get('')||[];
    const specific=plan.some(row=>row.objectId);
    const reason=isHours?'Dejanske ure presegajo načrt. To ni predlog za dodatno zaračunavanje.':
      'Izvedena količina presega veljavni dogovor z dodatki.';
    const kind=isHours?'hours':'excess';
    if(noSite.length&&specific){
      if(total(actual)>total(plan)){
        warn(kind,'',label,unit,reason+' Primerjava je za cel projekt, ker del izvedbe nima ločenega objekta.',actual,plan);
        return;
      }
      warn('unknown','',isHours?'Ure po objektih':label,unit,'Izvedba ni razdeljena po objektih. Preveri izvorni dnevnik.',noSite);
      done.delete('');
    }
    const over=[],local=[];
    for(const [objectId,values] of done){
      const own=objectId?allowed.get(objectId)||[]:[];
      if(total(values)<=total(own))continue;
      if(shared.length){
        over.push(...values);local.push(...own);
      }else if(own.length){
        warn(kind,objectId,label,unit,reason,values,own);
      }else if(!isHours){
        warn('extra',objectId,label,unit,'Za izvedeno delo ni ustreznega dogovora za ta objekt.',values);
      }
    }
    if(shared.length&&total(over)>total(local)+total(shared)+1e-8){
      const id=over.every(r=>r.objectId===over[0].objectId)?over[0].objectId:'';
      warn(kind,id,label,unit,reason,over,[...local,...shared]);
    }
  }
  if(planned.length)compare(hours,planned,'Presežene ure','h',true);

  const groups=new Map(),byName=new Map(),byCatalog=new Map();
  for(const line of services){
    group(byName,line.name,line);
    if(line.catalogId)group(byCatalog,line.catalogId,line);
  }
  for(const line of performed){
    const names=byName.get(line.name)||[];
    const codes=byCatalog.get(line.catalogId)||[];
    const possible=codes.length?codes:names;
    const relevant=possible.filter(item=>(!line.section||!item.section||line.section===item.section)&&
      (!line.catalogId||!item.catalogId||line.catalogId===item.catalogId));
    const exact=relevant.filter(item=>item.unit===line.unit);
    if((!exact.length&&possible.length)||new Set(exact.map(item=>item.catalogId).filter(Boolean)).size>1){
      warn('unknown',line.row.objectId,line.label,line.unit,'Preveri enoto, sklop in vrsto dela v dogovoru.',[line.row],possible.map(i=>i.row));
      continue;
    }
    const key=JSON.stringify([exact.length?exact.map(i=>[i.row.id,i.row.label]):line.name,line.unit]);
    if(!groups.has(key))groups.set(key,{label:line.label,unit:line.unit,plan:exact.map(i=>i.row),actual:[]});
    groups.get(key).actual.push(line.row);
  }
  // A journal without a section may match the same plan line as one whose
  // section was confirmed in a settlement. Do not spend that allowance twice.
  const assigned=new Map();
  for(const item of groups.values())for(const row of item.plan){
    const previous=assigned.get(row);
    if(previous)previous.ambiguous=item.ambiguous=true;
    assigned.set(row,item);
  }
  for(const item of groups.values()){
    if(item.ambiguous){
      const sites=byObject(item.actual);
      const id=sites.size===1?item.actual[0].objectId:'';
      warn('unknown',id,item.label,item.unit,'Preveri sklop. Isti dogovor ustreza več skupinam izvedbe.',item.actual,item.plan);
    }else compare(item.actual,item.plan,item.label,item.unit,false);
  }
  return result;
}

function warnings({projects=[],jobs=[],docs=[],work=[],catalog=[]}){
  const context=knowledge.create({catalog:Array.isArray(catalog)?catalog:catalog.items||[]});
  const confirmed=confirmedRows(work),byProject=new Map(),docsByProject=new Map();
  for(const job of jobs){context.check(job);group(byProject,job.projectId,job);}
  for(const doc of docs){
    if(!doc.agreement?.confirmed)continue;
    context.check(doc);
    for(const row of doc.priceSnapshot??doc.items??[])context.check(row);
    group(docsByProject,doc.projectId,doc);
  }
  return projects.flatMap(project=>{
    context.check(project);
    return projectWarnings(project,byProject.get(project.id)||[],docsByProject.get(project.id)||[],confirmed,context);
  });
}

module.exports={warnings};
