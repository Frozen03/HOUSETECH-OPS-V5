'use strict';
// An approved alias is a reversible, instance-local reference to an existing
// catalog identity, not training data, a remembered price or a legal rule.
const crypto=require('node:crypto'),identity=require('./item-identity');
const {workKind,selectors}=require('./field-notes');
const family=k=>['DELO','MERITVE','PROGRAMIRANJE','PREVOZ','STORITVE'].includes(k)?'STORITVE':k;
const fingerprint=item=>{const d=identity.describe(item);return JSON.stringify([d.name,Object.entries(d.fields).sort(([a],[b])=>a.localeCompare(b))]);};
function compatible(alias,item,kind,uom){
 if(family(kind)!==family(item.kind)||uom&&identity.unitKey(uom)!==identity.unitKey(item.uom))return false;
 return !identity.compare({name:alias},item).conflicts.length;
}
function createRule(input,catalog,rules,by,now=Date.now()){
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
 return {id:crypto.randomUUID(),alias,source,catalogId:item.id,catalogName:item.name,identity:fingerprint(item),confirmedBy:by,confirmedAt:now};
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
module.exports={createRule,resolve,revoke};
