'use strict';
// An approved alias is a reversible, instance-local reference to an existing
// catalog identity, not training data, a remembered price or a legal rule.
const crypto=require('node:crypto'),identity=require('./item-identity');
const {workKind,selectors}=require('./field-notes');
const protectedFields=['tax','vat','vatMode','vatRate','rateBps','legal','jurisdiction','taxJurisdiction','legalRule','paymentStatus','paidDate'];
function protect(input){
 if(protectedFields.some(k=>Object.hasOwn(input,k)))throw Error('Popravek ne sme spreminjati davčnih pravil ali plačil.');
}
const family=k=>['DELO','MERITVE','PROGRAMIRANJE','PREVOZ','STORITVE'].includes(k)?'STORITVE':k;
const fingerprint=item=>{const d=identity.describe(item);return JSON.stringify([d.name,Object.entries(d.fields).sort(([a],[b])=>a.localeCompare(b))]);};
function compatible(alias,item,kind,uom){
 if(family(kind)!==family(item.kind)||uom&&identity.unitKey(uom)!==identity.unitKey(item.uom))return false;
 return !identity.compare({name:alias},item).conflicts.length;
}
function createRule(input,catalog,rules,by,now=Date.now()){
 protect(input);
 if(input.confirmed!==true||typeof input.alias!=='string'||typeof input.source!=='string')throw new Error('Potrdi popravek in navedi izvor.');
 const alias=input.alias.trim(),source=input.source.trim(),item=catalog.find(c=>c.id===input.catalogId);
 if(catalog.filter(c=>c.id===input.catalogId).length!==1||!alias||alias.length>200||!source||source.length>500||!item||!item.uom||item.active===false||item.mappedTo)throw new Error('Preveri naziv, izvor in postavko cenika.');
 const selection=selectors(alias);
 if(selection.ambiguous||Object.keys(selection.fields).length)throw new Error('Šifre in modele preveri neposredno v ceniku.');
 if((workKind(alias)==='STORITVE'&&family(item.kind)==='MATERIAL')||
    !compatible(alias,item,input.sourceKind||item.kind,input.sourceUnit||item.uom))throw new Error('Naziv vsebuje nasprotujoče tehnične podatke. Popravek ni dovoljen.');
 if(rules.length>=1000)throw new Error('Dosežena omejitev zgodovine pravil.');
 if(rules.some(r=>!r.revokedAt&&identity.nameKey(r.alias)===identity.nameKey(alias)))throw new Error('Za ta naziv že obstaja aktivno pravilo. Najprej ga prekliči.');
 if(catalog.some(c=>c.id!==item.id&&identity.nameKey(c.name)===identity.nameKey(alias)))throw new Error('Naziv že pripada drugi postavki cenika.');
 const previous=rules.findLast(r=>r.revokedAt&&identity.nameKey(r.alias)===identity.nameKey(alias));
 return {id:crypto.randomUUID(),alias,source,...(previous?{previousId:previous.id}:{}),
  ...(Number.isSafeInteger(input.sourceLine)&&input.sourceLine>0?{sourceLine:input.sourceLine}:{}),catalogId:item.id,catalogName:item.name,identity:fingerprint(item),confirmedBy:by,confirmedAt:now};
}
function resolve(rules,name,catalog,kind,uom){
 const rule=rules.find(r=>!r.revokedAt&&identity.nameKey(r.alias)===identity.nameKey(name));
 if(!rule)return null;
 const item=catalog.find(i=>i.id===rule.catalogId);
 if(!item||item.active===false||item.mappedTo||catalog.filter(i=>i.id===rule.catalogId).length!==1||fingerprint(item)!==rule.identity||!compatible(name,item,kind,uom))return null;
 if(catalog.some(c=>c.id!==item.id&&identity.nameKey(c.name)===identity.nameKey(name)))return null;
 return {item,ruleId:rule.id};
}
function revoke(rules,id,by,now=Date.now()){
 const row=rules.find(r=>r.id===id&&!r.revokedAt);if(!row)throw new Error('Aktivno pravilo ne obstaja.');
 return {...row,revokedAt:now,revokedBy:by};
}
const sources={
 'catalog-confirmation':'Potrjen cenik','material-review':'Pregled materiala',
 'supplier-mapping':'Prejeti račun','invoice-correction':'Popravek prejetega računa',
 'invoice-link':'Ročna povezava plačila',correction:'Ročni popravek'
};
function correction(input){
 if(!input||input.confirmed!==true||input.type&&input.type!=='correction')throw Error('Potrdi ročni popravek.');
 protect(input);
 const allowed={type:'correction'};
 for(const k of ['source','from','to']){
  if(typeof input[k]!=='string'||!input[k].trim()||input[k].length>500)throw Error('Vnesi izvor, prvotno in popravljeno vrednost.');
  allowed[k]=input[k].trim();
 }
 return allowed;
}
function record(rules,change,by,companyId,now=Date.now()){
 protect(change);
 if(!by||!Object.hasOwn(sources,change.type))throw Error('Neznan izvor popravka.');
 const old=rules.findIndex(x=>!x.revokedAt&&x.type===change.type&&x.from===change.from&&x.supplier===change.supplier);
 if(old>=0&&Object.entries(change).every(([k,v])=>rules[old][k]===v))return rules;
 const row={...change,source:change.source||sources[change.type],...(companyId?{companyId}:{}),
  id:crypto.randomUUID(),confirmedBy:by,confirmedAt:now};
 if(old>=0){
  row.previousId=rules[old].id;
  rules[old]={...rules[old],revokedAt:now,revokedBy:by,replacedBy:row.id};
 }
 rules.push(row);return rules;
}
module.exports={createRule,resolve,revoke,correction,record};
