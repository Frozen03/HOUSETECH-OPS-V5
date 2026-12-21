'use strict';
const review=require('./material-review');
const identity=require('./item-identity');
const {assertOwner}=require('./knowledge-context');
const {immutableDoc}=require('./finance-catalog-clean');
const {createHash}=require('node:crypto');
// An older document without a known state is never assumed to be editable.
function editableDraft(doc){
 return Boolean(doc?.status&&!immutableDoc(doc)&&!doc.issuedAt&&!doc.archivedAt&&!doc.issued&&!doc.locked);
}

function sources(materials,catalog){
 const active=x=>x.active!==false&&!x.mappedTo&&!x.archived&&!x.archivedAt;
 const result={materials:materials.filter(active),catalog:catalog.filter(c=>c.kind==='MATERIAL'&&active(c))};
 for(const x of [...result.materials,...result.catalog])assertOwner(x);
 return result;
}
function list(materials,catalog){
 const links=new Map(materials.map(m=>[m.id,[]])),unlinked=[];
 for(const c of catalog){
  if(links.has(c.materialId))links.get(c.materialId).push(c);
  else unlinked.push(c);
 }
 const rows=[];
 function entry(m,cats){
  const mats=m?[m]:[],item=m||cats[0],id=(m?'m:':'c:')+item.id;
  const raw={materialIds:mats.map(v=>v.id),catalogIds:cats.map(v=>v.id),name:item.name};
  try{
   const [proposal]=review.proposals([raw],mats,cats);
   rows.push({...proposal,id,issues:[]});
  }catch(e){
   if(!e.issues)throw e;
   rows.push({...raw,id,uom:item.uom,category:item.category,qty:m?.qty??0,price:cats[0]?.activePrice??m?.price??null,
    targets:[],comparison:{missing:[],missingDetails:[]},issues:e.issues,reason:e.message,
    variants:[...mats.map(x=>review.variant(x,'material')),...cats.map(x=>review.variant(x,'catalog'))]});
  }
 }
 for(const m of materials)entry(m,links.get(m.id));
 for(const c of unlinked)entry(null,[c]);
 return rows;
}
function single(body,materials,catalog){
 const {materialId:id,catalogId:cid}=body;
 const item=cid&&catalog.find(c=>c.id===cid);
 const stock=materials.find(m=>m.id===(id||item?.materialId));
 const links=stock?catalog.filter(c=>c.materialId===stock.id):item?[item]:[];
 const [row]=(!id||stock)&&(!cid||links.includes(item))?list(stock?[stock]:[],links):[];
 if(!row||!id&&!cid)throw Error('Artikla ni več med aktivnimi. Osveži seznam.');
 if(row.issues.length)throw Object.assign(Error(row.reason),{issues:row.issues});
 row.selected=true;
 return row;
}
function attributes(row,edit){
 const fields=['category','model','brand','sku'];
 for(const key of fields){
  if(!Object.hasOwn(edit,key))continue;
  if(row.materialIds.length>1||row.catalogIds.length>1||row.comparison.articles!==1)
   throw Error('Šifro, model, znamko in kategorijo urejaj pri posameznem artiklu.');
  const value=edit[key];
  if(typeof value!=='string'||!value.trim()||value.length>(key==='category'?100:200)||/[\x00-\x1f]/.test(value))
   throw Error('Preveri polje »'+(identity.labels[key]||'Kategorija')+'«.');
  if(key==='category')row.category=value.trim();
  else (row.attributes||={})[key]=value.trim();
 }
}
function preview({reviewId,rows,jobs,docs,space,transactions}){
 const mids=new Set(rows.flatMap(r=>r.materialIds)),cids=new Set(rows.flatMap(r=>r.catalogIds));
 const linked=v=>mids.has(v.materialId)||cids.has(v.catalogId)||cids.has(v.refId)||cids.has(v.existingId)||cids.has(v.suggestedCatalogId);
 const linkedJob=j=>[...(j.materials||[]),...(j.objectEntries||[]).flatMap(o=>o.materials||[])].some(m=>m.ownership!=='own'&&(linked(m)||mids.has(m.id)));
 const impact={drafts:0,issued:0,jobs:0,links:0,movements:0};
 const hash=createHash('sha256');
 const record=x=>hash.update(JSON.stringify(x));
 record([reviewId,rows]);
 for(const d of docs){
  if(!d.items?.some(linked))continue;
  impact[editableDraft(d)?'drafts':'issued']++;
  record([d.id,d.status,d.items]);
 }
 for(const job of jobs)if(linkedJob(job)){impact.jobs++;record([job.id,job.updatedAt]);}
 for(const tx of transactions)if(linked(tx)){impact.movements++;record([tx.id,tx.qtyDelta]);}
 function visit(v){
  if(!v||typeof v!=='object'||v.revokedAt)return;
  if(linked(v)){impact.links++;record(v);}
  for(const [key,child] of Object.entries(v))if(key!=='history'&&key!=='priceHistory')visit(child);
 }
 visit([space.recipes,space.meetings,space.pzi,space.confirmedAliases,space.catalogReviews,space.referenceReview]);
 record(impact);
 return {impact,previewId:hash.digest('hex')};
}
module.exports={sources,list,single,attributes,preview,editableDraft};
