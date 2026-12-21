'use strict';
// Never silently merge a similar name, a different model or a different unit.
// The legacy publication path uses an additional normalized-name fallback;
// reject collisions before that path is allowed to write any row.
const crypto=require('node:crypto'),identity=require('./item-identity'),{assertReview}=require('./review-core');
const legacyName=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/č/g,'c').replace(/š/g,'s').replace(/ž/g,'z').replace(/[^a-z0-9]+/g,' ').trim();
const sameSlot=(a,b)=>legacyName(a.name)===legacyName(b.name)&&identity.unitKey(a.uom)===identity.unitKey(b.uom)&&a.kind===b.kind;
function exact(a,b){const d=identity.compare(a,b);return d.exactName&&!d.conflicts.length&&!d.unverified.length;}
function signature(row){const d=identity.describe(row);return JSON.stringify([d.name,Object.entries(d.fields).sort(([a],[b])=>a.localeCompare(b))]);}
function catalogProposal(rows,current){
 const groups=new Map();
 for(const r of rows){const key=signature(r);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
 function makeProposal(group){
  const authoritative=group.filter(r=>r.referenceCatalog),source=authoritative.at(-1)||group.at(-1);
  const candidates=current.filter(c=>sameSlot(c,source)),matches=candidates.filter(c=>exact(c,source));
  const collision=candidates.length!==matches.length||matches.length>1;
  return {...source,id:crypto.randomUUID(),existingId:!collision&&matches.length===1?matches[0].id:null,proposedPrice:source.price??null,selected:false,confirmed:false,
   sourceType:authoritative.length?'reference-list':'historical-sale',variants:[...new Set(group.map(r=>r.name))],
   history:group.map(r=>({...r,discountedPrice:r.price==null?null:Math.round(r.price*(1-(Number(r.discount)||0)/100)*10000)/10000})),
   needsReview:collision||!authoritative.length||source.price==null||new Set(authoritative.map(r=>r.price)).size>1,
   note:collision?'Podoben naziv, vendar identiteta ni potrjena. Preveri model, šifro in enoto; samodejna zamenjava ni dovoljena.':authoritative.length?'Predlog iz izrecnega cenika; cena pred popustom.':'Zgodovinska prodajna cena; preveri veljavnost, popust in opis.'};
 }
 return [...groups.values()].flatMap(group=>{
  const entries=group.filter(r=>r.referenceCatalog);
  if(entries.length<2||new Set(entries.map(r=>r.price)).size<2&&!entries.some(r=>r.priceIssue))return [makeProposal(group)];
  return group.map(row=>({...makeProposal([row]),needsReview:true,selected:false,
   note:'Isti artikel ima v datoteki več cen. Preveri vrstice in izberi pravilno ceno.'}));
 });
}
function reviewEdit(source,edit={}){
 const {catalogPrice}=require('./import-core');
 const row={...source,...edit};
 const {price,priceIssue}=catalogPrice(row.proposedPrice);
 if(price==null)throw new Error((source.name||'Postavka')+' · '+(priceIssue||source.priceIssue||'Vnesi ceno brez DDV. Če je brezplačno, vnesi 0.'));
 if(row.sku!=null&&(typeof row.sku!=='string'||row.sku.length>200))throw new Error('Šifra naj bo besedilo do 200 znakov.');
 return {...row,proposedPrice:price};
}
function validatePublication(rows,current){
 if(!Array.isArray(rows)||rows.length>5000)throw new Error('Neveljaven seznam postavk cenika.');
 const accepted=[];
 for(const raw of rows){
  assertReview('catalog',raw);
  if(typeof raw.name!=='string'||typeof raw.uom!=='string')throw new Error('Naziv in enota morata biti besedilo.');
  const row={...raw,name:raw.name.trim(),uom:raw.uom.trim()};
  identity.assertNoConflicts([row]);
  const candidates=current.filter(c=>sameSlot(c,row));
  if(candidates.length>1||candidates.some(c=>!exact(c,row)))throw new Error('Nepotrjena identiteta v ceniku: '+row.name+'. Najprej razreši konflikt modela, šifre ali enote.');
  if(row.existingId&&(!candidates.length||candidates[0].id!==row.existingId))throw new Error('Cenik se je spremenil ali izbrana identiteta ni pravilna: '+row.name+'. Ponovi pregled.');
  if(accepted.some(c=>sameSlot(c,row)))throw new Error('Več predlogov za isto postavko: '+row.name+'. Izberi samo enega.');
  accepted.push({...row,existingId:candidates[0]?.id||null});
 }
 return accepted;
}
module.exports={catalogProposal,validatePublication,reviewEdit};
