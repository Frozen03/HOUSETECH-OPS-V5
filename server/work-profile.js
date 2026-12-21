'use strict';

const {normalizeProfile,normalizeGroup,sections}=require('./settlement-profiles');
const {outputText,clean}=require('./settlement-text');
const {pdf,excel}=require('./work-profile-export');

const round=value=>Math.round((value+Number.EPSILON)*100)/100;
const numeric=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const hour=row=>/^(h|ur|ura|uri|ure)$/i.test(row.uom||'');
const email=value=>clean(value).toLowerCase();
function fail(message,status=400){throw Object.assign(new Error(message),{status});}

function columns(profile,options){
  const flags=options.external||{}, parts=sections(options.parts);
  const allow=key=>!parts||parts.has(key);
  const external=profile==='external';
  const names=external?flags.showPeopleNames===true:flags.showPeopleNames!==false;
  return {
    summary:allow('summary'),people:allow('people')&&names,peopleNames:names,
    work:allow('work'),hours:flags.showHours!==false,
    materials:allow('material')&&(external?flags.showMaterials===true:flags.showMaterials!==false),
    prices:external?flags.showPrices===true:flags.showPrices!==false,
    notes:allow('notes')&&(profile==='ceo'?flags.showNotes!==false:external&&flags.showNotes===true),
    quantities:flags.showQuantities!==false,sections:flags.showSections!==false,
    descriptions:flags.showDescriptions!==false,
    adjustments:allow('adjustments')&&!external&&flags.showAdjustments!==false
  };
}

function personalRows(person={}){
  const address=email(person.email),id=clean(person.id);
  if(!address&&!id)fail('Izberi osebo z enolično oznako.');
  return row=>{
    const owned=row.ownership==='own';
    if(address)return address===email(owned?row.ownerEmail:row.email||row.personEmail);
    return id===clean(owned?row.ownerId:row.personId);
  };
}

// Prices in old journal material rows can be acquisition costs. Only a
// documented sale line may enter the public list and the public totals.
function publicMaterialPrice(row){
  if(row.ownership==='own')return undefined;
  if(numeric(row.salePrice)!=null)return row.salePrice;
  if(numeric(row.saleUnit)!=null)return row.saleUnit;
  if(['pzi','catalog','agreement','manual','missing'].includes(row.priceDetails?.source))return numeric(row.price);
  return undefined;
}

function totalsFor(rows,people,visibility){
  const result={};
  if(visibility.hours&&visibility.quantities){
    result.hours=round(rows.reduce((sum,row)=>sum+(row.part==='work'&&hour(row)?row.qty||0:0),0));
  }
  if(!visibility.prices)return result;
  const labour=[],material=[],adjustments=[];
  for(const row of rows){
    if(row.part==='material'){
      if(!people||row.ownership==='own')material.push(row.value);
    }else if(row.part==='adjustments'&&row.category!=='base')adjustments.push(row.value);
    else if(!row.monthly)labour.push(row.value);
  }
  const sum=values=>values.includes(null)?null:round(values.reduce((n,value)=>n+value,0));
  if(labour.length)result.labour=sum(labour);
  if(material.length)result.material=sum(material);
  if(adjustments.length)result.adjustments=sum(adjustments);
  result.total=sum([...labour,...material,...adjustments]);
  return result;
}

function project(report,options={}){
  const profile=normalizeProfile(options.profile);
  const groupBy=normalizeGroup(options.groupBy), personal=profile==='individual', external=profile==='external';
  const people=report.kind==='people';
  if(external&&report.kind!=='projects')fail('Osebni obračun je samo za interno uporabo.',403);
  const v=columns(profile,options);
  if(groupBy==='person'&&!v.peopleNames)fail('Za razvrščanje po osebi omogoči prikaz imen.');
  const matches=personal?personalRows(options.person):()=>true;
  const text=outputText(report,{...options,profile},v);
  const view={
    profile,kind:people?'people':'projects',groupBy,visibility:v,
    title:personal?'Osebni obračun':text(report.title,'Obračun')||'Obračun',
    number:text(report.number),version:numeric(report.version)??1,status:text(report.status),
    recipient:personal?'':text(report.recipient),from:text(report.from),to:text(report.to),
    company:text(report.company?.name,'HOUSETECH')||'HOUSETECH',
    notes:v.notes?text(report.notes,'',false,true):'',
    work:[], material:[], adjustments:[], groups:[], totals:{}
  };
  const rows=[];
  const selected=part=>v[part==='material'?'materials':part]||
    (!external&&(v.summary||v.people)&&options.parts!=null);
  for(const part of ['work','material','adjustments']){
    if(!selected(part))continue;
    if(part==='material'&&options.external?.showMaterials===false)continue;
    if(part==='adjustments'&&(external||options.external?.showAdjustments===false))continue;
    for(const row of report[part]||[]){
      if(!matches(row))continue;
      if(part==='work'&&hour(row)&&!v.hours)continue;
      if(personal&&part==='material'&&people&&row.ownership!=='own')continue;
      let price=numeric(row.price);
      if(part==='material'&&(external||(personal&&row.ownership!=='own'))){
        price=publicMaterialPrice(row);
        if(price===undefined)continue;
      }
      const qty=numeric(row.qty);
      const value=part==='adjustments'?numeric(row.value):price==null||qty==null?null:
        (price===row.price?numeric(row.value):null)??round(price*qty);
      rows.push({...row,part,qty,price,value});
    }
  }
  if(personal&&!rows.length)fail('Za izbrano osebo ni postavk.',404);
  if(v.summary)view.totals=totalsFor(rows,people,v);
  const groupField={person:'person',project:'project',site:'object',date:'date'}[groupBy];
  const grouped=new Map(), peopleGroups=new Map(), merged=new Map();
  function add(map,key,row){
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(row);
  }
  for(const row of rows){
    const adjustments=row.part==='adjustments';
    const name=row.ownership==='own'?row.ownerName||row.person:row.person;
    const person=v.peopleNames?text(name,'',true):'';
    const date=text(row.date);
    if(groupField)add(grouped,(groupField==='person'?person:text(row[groupField]))||'Ostalo',row);
    if(v.people&&people)add(peopleGroups,person||'Ostalo',row);
    if(!v[row.part==='material'?'materials':row.part])continue;
    const item={date,project:text(row.project),object:text(row.object)};
    if(v.peopleNames)item.person=person;
    if(v.sections)item.section=text(row.section);
    if(v.descriptions){
      item.description=text(row.content||row.description,{work:'Delo',material:'Material',adjustments:'Prilagoditev'}[row.part]);
    }
    if(!adjustments){
      if(v.quantities){item.qty=row.qty;item.uom=text(row.uom);}
      if(v.prices)item.price=row.price;
    }
    if(v.prices)item.value=row.value;
    if(people&&row.part==='material')item.included=row.ownership==='own';
    // Match on the source values, never on a redacted or rounded label. Keep
    // dates and people separate when the output explicitly groups by them.
    const key=JSON.stringify([row.part,row.projectId,row.project,row.objectId,row.object,row.section,
      row.content||row.description,row.uom,row.price,row.agreementId,row.priceDetails?.pziId,row.includesInstallation,
      row.ownership,row.ownerEmail,v.peopleNames?[row.email,row.person]:null,groupBy==='date'?date:null]);
    const combine=!adjustments&&row.qty!=null&&row.price!=null;
    const previous=combine&&merged.get(key);
    if(!previous){
      view[row.part].push(item);
      if(combine)merged.set(key,{item,dates:new Set([date])});
    }else{
      previous.dates.add(date);
      if(v.quantities)previous.item.qty=Number((previous.item.qty+item.qty).toFixed(10));
      if(v.prices)previous.item.value=round(previous.item.value+item.value);
    }
  }
  for(const {item,dates} of merged.values())item.date=[...dates].filter(Boolean).sort().join(', ');
  const summaries=map=>Array.from(map,([key,list])=>({key,...totalsFor(list,people,v)}));
  view.groups=summaries(grouped);
  if(people&&v.people)view.byPerson=summaries(peopleGroups);
  if(![...view.work,...view.material,...view.adjustments,...view.groups,...(view.byPerson||[])].length&&
    !view.notes&&!(rows.length&&Object.keys(view.totals).length)){
    fail('Izbrani deli izpisa za tega prejemnika so prazni.');
  }
  return view;
}
module.exports={project,pdf,excel};
