'use strict';
// Identity evidence is deliberately distinct from similarity or technical compatibility.
// No SKU, model, unit, technical attribute, or price is filled from a similar item.
const own=(o,k)=>o&&typeof o==='object'&&Object.hasOwn(o,k)?o[k]:undefined;
const clean=v=>typeof v==='string'||typeof v==='number'?String(v).normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' '):'';
const nameKey=v=>clean(v).replace(/[×✕]/g,'x').replace(/(\d),(?=\d)/g,'$1.').replace(/(\d)\s*x\s*(?=\d)/g,'$1x').replace(/(\d)\s*(mp|kw|w|v|a|mm2|mm|ghz|mhz|gb|tb|kg)\b/g,'$1 $2').replace(/\s+/g,' ').trim();
const fold=v=>nameKey(v).normalize('NFD').replace(/\p{M}/gu,'');
const aliases=new Map([['kom','kos'],['pcs','kos'],['komad','kos'],['meter','m'],['metri','m'],['met','m'],['tm','m'],['m²','m2'],['m³','m3'],['ur','h'],['ura','h'],['komplet','kpl'],['set','kpl'],['točka','tocka']]);
function unitKey(v){const k=clean(v);return aliases.get(k)||k;}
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
 protocol:['protocol','interface']
};
function explicit(r){
 const out={};
 for(const [key,names] of Object.entries(fields)){
  const v=names.map(n=>clean(own(r,n))).find(Boolean);
  if(v)out[key]=v;
 }
 const kind=clean(own(r,'kind'));if(kind)out.kind=kind;
 const unit=unitKey(own(r,'uom')||own(r,'unit'));if(unit)out.unit=unit;
 return out;
}
function nameFeatures(value){
 const text=fold(value),out={};
 function collect(key,regex,format=x=>x){
  const values=[...new Set([...text.matchAll(regex)].map(m=>format(m[1])))].sort();
  if(values.length)out[key]=values.join('|');
 }
 collect('rating:voltage',/\b(\d+(?:\.\d+)?)\s*v\b/g,Number);
 collect('rating:power',/\b(\d+(?:\.\d+)?\s*(?:kw|w))\b/g,x=>String(parseFloat(x)*(x.endsWith('kw')?1000:1)));
 collect('rating:current',/\b(\d+(?:\.\d+)?)\s*a\b/g,Number);
 collect('rating:mp',/\b(\d+(?:\.\d+)?)\s*mp\b/g,Number);
 collect('rating:ip',/\bip\s*(\d{2})\b/g);
 collect('dimension',/\b(\d+(?:\.\d+)?x\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?)\b/g);
 collect('lens/size:mm',/\b(\d+(?:\.\d+)?)\s*mm\b/g,Number);
 collect('cable',/\b(nym(?:[ -]?j)?|nyy(?:[ -]?j)?|cyky)\b/g,x=>x.replace(/[ -]/g,''));
 collect('network:shield',/\b(sftp|ftp|utp)\b/g);
 collect('network:category',/\bcat\s*([5-8][ae]?)\b/g);
 collect('camera:form',/\b(bulletcam|domecam|turretcam)\b/g);
 collect('led:channels',/\b(rgbww|rgbw|rgbic|rgb|cct)\b/g);
 collect('rcd:type',/\b(?:fid|rcd)\s+(?:tip|type)\s+([abf])\b/g);
 // A remaining number or alphanumeric identifier in an item name is evidence,
 // not a quantity. Different explicit identifiers must not silently match.
 const numbers=[...new Set([...text.replace(/\bmm2\b/g,'').matchAll(/\b([a-z]*\d+(?:\.\d+)?[a-z]*)\b/g)].map(m=>m[1]))].sort();
 if(numbers.length)out.numeric=numbers.join('|');
 return out;
}
function describe(record){
 const r=typeof record==='string'?{name:record}:record||{};
 const name=nameKey(own(r,'name')||own(r,'description'));
 return {name,fields:{...explicit(r),...nameFeatures(name)}};
}
function compareDescriptions(a,b){
 const conflicts=[],unverified=[];
 for(const key of new Set([...Object.keys(a.fields),...Object.keys(b.fields)])){
  const x=a.fields[key],y=b.fields[key];
  if(x&&y&&x!==y)conflicts.push(key);
  else if(Boolean(x)!==Boolean(y))unverified.push(key);
 }
 return {conflicts,unverified,exactName:Boolean(a.name&&a.name===b.name)};
}
function compare(left,right){return compareDescriptions(describe(left),describe(right));}
function conflictsIn(records){
 const fields=new Map(),conflicts=new Set();
 for(const r of records){
  for(const [key,value] of Object.entries(describe(r).fields)){
   if(fields.has(key)&&fields.get(key)!==value)conflicts.add(key);
   else fields.set(key,value);
  }
 }
 return [...conflicts];
}
function assertNoConflicts(records){
 const conflicts=conflictsIn(records);
 if(conflicts.length)throw new Error('Združitev različnih identitet ni dovoljena: '+conflicts.join(', ')+'.');
}
module.exports={nameKey,unitKey,describe,compare,compareDescriptions,conflictsIn,assertNoConflicts};
