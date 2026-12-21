'use strict';
// Identity evidence is deliberately distinct from similarity or technical compatibility.
// No SKU, model, unit, technical attribute, or price is filled from a similar item.
const kb=require('./knowledge-housetech');
const own=(o,k)=>o&&typeof o==='object'&&Object.hasOwn(o,k)?o[k]:undefined;
const clean=v=>typeof v==='string'||typeof v==='number'?String(v).normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' '):'';
const nameKey=v=>clean(v).replace(/[×✕]/g,'x').replace(/(\d),(?=\d)/g,'$1.').replace(/(\d)\s*x\s*(?=\d)/g,'$1x').replace(/(\d)\s*(mp|kw|w|v|a|mm2|mm|ghz|mhz|gb|tb|kg)\b/g,'$1 $2').replace(/\s+/g,' ').trim();
const fold=v=>nameKey(v).normalize('NFD').replace(/\p{M}/gu,'');
const aliases=new Map([['kom','kos'],['pcs','kos'],['komad','kos'],['meter','m'],['metri','m'],['met','m'],['tm','m'],['m²','m2'],['m³','m3'],['ur','h'],['ura','h'],['komplet','kpl'],['set','kpl'],['točka','tocka']]);
function unitKey(v){const k=clean(v),standard=kb.normalizeUnit(k);return standard==='ura'?'h':standard||aliases.get(k)||k;}
const fields={
 brand:['brand','manufacturer','znamka','proizvajalec'],
 model:['model','modelNumber','modelId','modelCode'],
 sku:['sku','articleNumber','partNumber','manufacturerPartNumber'],
 gtin:['gtin','ean','barcode'],
 voltage:['voltage','napetost'],
 power:['power','moc'],
 resolution:['resolution','megapixels','mp'],
 ip:['ipRating','protectionRating'],
 dimensions:['dimensions','dimenzije'],
 size:['size'],
 material:['materialType'],
 protocol:['protocol','interface','bus'],
 current:['current','tok'], capacity:['capacity','kapaciteta','volume','volumeL','prostornina'], lens:['lens','lensMm'],
 phases:['phases','phaseCount'], crossSection:['crossSection','presek'], coreCount:['coreCount','cores'],
 shield:['shield','shielding'], categoryRating:['cableCategory'],channels:['channels','channelCount']
};
const labels={
 brand:'Znamka',model:'Model',sku:'Kataloška šifra',gtin:'GTIN',unit:'Merska enota',uom:'Merska enota',kind:'Vrsta postavke',
 voltage:'Napetost',power:'Moč',current:'Tok',capacity:'Prostornina',resolution:'Ločljivost',ip:'Stopnja zaščite',
 crossSection:'Presek',coreCount:'Število žil',dimension:'Mere',dimensions:'Mere',numeric:'Številčna oznaka',code:'Oznaka modela',
 equipment:'Oprema',cable:'Vrsta kabla',lens:'Objektiv',size:'Velikost',material:'Material',protocol:'Protokol',phases:'Faze',
 shield:'Zaščita kabla',categoryRating:'Kategorija kabla',channels:'Število kanalov',
 'rating:voltage':'Napetost','rating:power':'Moč','rating:current':'Tok','rating:mp':'Ločljivost',
 'rating:ip':'Stopnja zaščite','rating:volume':'Prostornina','lens/size:mm':'Mera',
 'rating:coreCount':'Število žil','rating:crossSection':'Presek','network:shield':'Zaščita kabla',
 'network:category':'Kategorija kabla','alarm:bus':'Vodilo','alarm:line':'Serija','system:bus':'Vodilo',
 'power:source':'Vrsta toka','camera:form':'Vrsta kamere','led:channels':'Kanali LED','rcd:type':'Tip stikala'
};
// Preserve only recognized item attributes when copying an identity between stores.
const allowed=Object.values(fields).flat();
const fieldAliases=Object.entries(fields);
function properties(record){
 const out={};
 for(const key of allowed){
  const value=own(record,key);
  if(clean(value))out[key]=String(value).trim().slice(0,200);
 }
 return out;
}
function explicit(r){
 const out={};
 for(const [key,names] of fieldAliases){
  for(const name of names){
   const v=clean(own(r,name));
   if(v){out[key]=v;break;}
  }
 }
 const kind=clean(own(r,'kind'));if(kind)out.kind=kind;
 const unit=unitKey(own(r,'uom')||own(r,'unit'));if(unit)out.unit=unit;
 return out;
}
// Litres describe a vessel, never its invoicing unit. Keep identifier suffixes
// (AX100L, AX-100L, model 100L) intact, even next to an actual volume.
const vessel=/\b(?:zalogovnik|hranilnik|bojler|rezervoar|cistern|posod|grelnik vode|sod|tank|prostornin)\w*\b/;
function volumeText(text){
 if(!vessel.test(text))return text;
 return text.replace(/(?<![\w./-])(\d+(?:\.\d+)?)\s*l(?![\w/-])/g,(match,n,index)=>{
  if(/\b(?:model|oznaka|tip|sku)\s*[:=-]?\s*$/.test(text.slice(0,index)))return match;
  return String(Number(n))+' l';
 });
}
function nameFeatures(value){
 const text=volumeText(fold(value)),out={};
 function collect(key,regex,format=x=>x){
  const values=[...new Set([...text.matchAll(regex)].map(m=>format(m[1])))].sort();
  if(values.length)out[key]=values.join('|');
 }
 if(vessel.test(text))collect('rating:volume',/(?<![\w./-])(\d+(?:\.\d+)?) l(?![\w/-])/g,Number);
 const equipment=new Set();
 for(const [,prefix,part] of text.matchAll(/\b(brez|z|s)\s+(?:\d+\s+)?(izm|izmenjevaln\w*|izolacij\w*|oprem\w*|crpalk\w*|ventil\w*|greln\w*|spiral\w*|pokrov\w*|senzor\w*)\b/g)){
  const component=part.startsWith('izm')?'izmenjevalnik':part.startsWith('izolacij')?'izolacija':part.replace(/(?:om|em|a|o|e|i)$/,'');
  equipment.add(component+' '+(prefix==='brez'?'−':'+'));
 }
 if(equipment.size)out.equipment=[...equipment].sort().join('|');
 collect('code',/\b([a-z]+-\d+[a-z0-9-]*)\b/g);
 collect('rating:voltage',/\b(\d+(?:\.\d+)?)\s*v\b/g,Number);
 collect('rating:power',/\b(\d+(?:\.\d+)?\s*(?:kw|w))\b/g,x=>String(parseFloat(x)*(x.endsWith('kw')?1000:1)));
 collect('rating:current',/\b(\d+(?:\.\d+)?)\s*a\b/g,Number);
 collect('rating:mp',/\b(\d+(?:\.\d+)?)\s*mp\b/g,Number);
 collect('rating:ip',/\bip\s*(\d{2})\b/g);
 collect('dimension',/\b(\d+(?:\.\d+)?x\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?)\b/g);
 if(out.dimension&&/^\d+x\d+(?:\.\d+)?$/.test(out.dimension)&&/\b(?:kabel|vodnik|nym|nyy|cyky|mm2)\b/.test(text)){
  [out['rating:coreCount'],out['rating:crossSection']]=out.dimension.split('x');
 }
 collect('lens/size:mm',/\b(\d+(?:\.\d+)?)\s*mm\b/g,Number);
 collect('cable',/\b(nym(?:[ -]?j)?|nyy(?:[ -]?j)?|cyky)\b/g,x=>x.replace(/[ -]/g,''));
 collect('network:shield',/\b(sftp|ftp|utp)\b/g);
 collect('network:category',/\bcat\s*([5-8][ae]?)\b/g);
 collect('alarm:bus',/\b(fibra|jeweller)\b/g);
 collect('alarm:line',/\b(baseline|superior)\b/g);
 collect('system:bus',/\b(knx|dali|smi)\b/g);
 collect('power:source',/\b(ac|dc)\b/g);
 collect('camera:form',/\b(bulletcam|domecam|turretcam)\b/g);
 collect('led:channels',/\b(rgbww|rgbw|rgbic|rgb|cct)\b/g);
 collect('rcd:type',/\b(?:fid|rcd)\s+(?:tip|type)\s+([abf])\b/g);
 // A remaining number or alphanumeric identifier in an item name is evidence,
 // not a quantity. Different explicit identifiers must not silently match.
 const numbers=[...new Set([...text.replace(/\bmm2\b/g,'').matchAll(/\b([a-z]*\d+(?:\.\d+)?[a-z]*)\b/g)].map(m=>m[1]))].sort();
 if(numbers.length)out.numeric=numbers.join('|');
 return out;
}
// Compare named ratings to explicit fields too. Never synthesize a model or SKU.
const ratingFields = {voltage:['rating:voltage','v'],current:['rating:current','a'],power:['rating:power','w'],resolution:['rating:mp','mp'],ip:['rating:ip',''],lens:['lens/size:mm','mm'],capacity:['rating:volume','l'],coreCount:['rating:coreCount',''],crossSection:['rating:crossSection','mm2']};
function measurement(key,raw,suffix,rating){
 raw=raw.replace(',','.');
 if(key==='ip')return raw.replace(/^ip\s*/,'');
 if(['capacity','coreCount','crossSection'].includes(key)){
  const n=raw.replace(/\s*(?:l|mm2)$/,'');
  return /^\d+(?:\.\d+)?$/.test(n)?String(Number(n)):null;
 }
 return nameFeatures(/^\d+(?:\.\d+)?$/.test(raw)?raw+suffix:raw)[rating];
}
function crossCheck(fields){
 const conflicts=[];
 for(const [key,[rating,suffix]] of Object.entries(ratingFields)){
  if(!fields[key]||!fields[rating])continue;
  const measured=measurement(key,fields[key],suffix,rating);
  if(measured && fields[rating]!==measured)conflicts.push(key);
 }
 return conflicts;
}
function description(record,features){
 const r=typeof record==='string'?{name:record}:record||{};
 const name=nameKey(own(r,'name')||own(r,'description'));
 return {name,fields:{...explicit(r),...features(name)}};
}
function describe(record){return description(record,nameFeatures);}
function compareDescriptions(a,b){
 const conflicts=crossCheck({...a.fields,...b.fields}).concat(crossCheck({...b.fields,...a.fields})),unverified=[];
 for(const key of new Set([...Object.keys(a.fields),...Object.keys(b.fields)])){
  const x=a.fields[key],y=b.fields[key];
  if(x&&y&&x!==y)conflicts.push(key);
  else if(Boolean(x)!==Boolean(y))unverified.push(key);
 }
 return {conflicts:[...new Set(conflicts)],unverified,exactName:Boolean(a.name&&a.name===b.name)};
}
function compare(left,right){return compareDescriptions(describe(left),describe(right));}
const suffixes={'rating:voltage':' V','rating:power':' W','rating:current':' A','rating:mp':' MP','rating:volume':' L','rating:crossSection':' mm²','lens/size:mm':' mm'};
function display(record,field,value){
 const actual=(fields[field]||[]).map(k=>own(record,k)).find(v=>clean(v));
 if(actual!=null)return String(actual);
 if(field==='unit')return String(record.uom||record.unit||value);
 return value.split('|').map(v=>v+(suffixes[field]||'')).join(', ');
}
function side(record,key,value){
 const source=record.id==null?'target':record.kind?'catalog':'material';
 return {source,id:record.id??null,name:record.name||record.description||'Ciljni naziv',value:display(record,key,value)};
}
// Remember the actual pair for each conflict without comparing every pair
// in large groups. Explicit fields are checked against the names as well.
function collectIssues(records,describeRecord){
 const seen=new Map(),conflicts=new Map();
 function issue(field,left,right){
  if(conflicts.has(field))return;
  const label=labels[field]||'Tehnični podatek';
  const title=field==='unit'?'Združitev različnih merskih enot ni dovoljena.':'Združitev različnih identitet ni dovoljena.';
  const message=title+' '+label+' · »'+left.name+'« ('+left.value+') in »'+right.name+'« ('+right.value+').';
  conflicts.set(field,{field,label,severity:'error',message,left,right});
 }
 for(const raw of records){
  const record=typeof raw==='string'?{name:raw}:raw;
  for(const [key,value] of Object.entries(describeRecord(record).fields)){
   const first=seen.get(key);
   if(first&&first.value!==value)issue(key,side(first.record,key,first.value),side(record,key,value));
   else if(!first)seen.set(key,{record,value});
  }
 }
 for(const [key,[rating,suffix]] of Object.entries(ratingFields)){
  const source=seen.get(key),named=seen.get(rating);
  if(!source||!named)continue;
  const measured=measurement(key,source.value,suffix,rating);
  if(measured&&measured!==named.value)issue(key,side(source.record,key,source.value),side(named.record,rating,named.value));
 }
 return [...conflicts.values()];
}
function issuesIn(records){return collectIssues(records,describe);}
function conflictsIn(records){return issuesIn(records).map(i=>i.field);}
function assertIssues(issues){
 if(issues.length)throw Object.assign(new Error(issues[0].message),{issues});
}
function assertNoConflicts(records){assertIssues(issuesIn(records));}
// One immutable analysis only. Never reuse after an edit or across requests.
// Equal names share name-derived ratings, never explicit fields from a different record.
function readScope(){
 const names=new Map(),descriptions=new WeakMap();
 function features(name){
  if(!names.has(name))names.set(name,nameFeatures(name));
  return names.get(name);
 }
 function cached(record){
  if(!record||typeof record!=='object')return description(record,features);
  if(!descriptions.has(record))descriptions.set(record,description(record,features));
  return descriptions.get(record);
 }
 const issues=records=>collectIssues(records,cached);
 return {describe:cached,issuesIn:issues,assertNoConflicts:records=>assertIssues(issues(records))};
}
module.exports={properties,nameKey,unitKey,describe,compare,compareDescriptions,conflictsIn,assertNoConflicts,issuesIn,labels,display,readScope};
