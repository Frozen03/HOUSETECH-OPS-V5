'use strict';

const kb = require('./knowledge-housetech');
const identity = require('./item-identity');
const learning = require('./confirmed-learning');
const {selectors} = require('./field-notes');

const family = kind => ['STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ'].includes(kind) ? 'STORITVE' : kind;
const key = value => identity.nameKey(value).normalize('NFD').replace(/\p{M}/gu,'')
  .replace(/\bnym[\s-]*j\b/g,'nymj').replace(/\s*mm2\b/g,' mm2').trim();
const terms = value => [...new Set(key(value).match(/[a-z0-9]+/g)||[])];
const groups = new Map(kb.knowledge.synonyms.flatMap(g=>g.terms.map(t=>[key(t),g.canonical])));
const token = t => groups.get(t)||t;
function add(index,k,v,limit=Infinity){
  if (!k) return;
  if (!index.has(k)) index.set(k,[]);
  const values=index.get(k);
  if(values.length<limit)values.push(v);
}
function price(item) {
  const v=item?.activePrice;
  if(typeof v!=='number' && !(typeof v==='string' && /^\d+(?:[.,]\d+)?$/.test(v.trim())))return null;
  const n=Number(String(v).replace(',','.'));
  return Number.isFinite(n)&&n>=0?n:null;
}
// Construct per analysis. Inverted indexes narrow down suggestions but never supply a price.
function createMatcher(catalog,materials=[],rules=[]){
  const reader=identity.readScope();
  const inventory=new Map(materials.map(m=>[m.id,m]));
  const unsafeLinks=new Set();
  catalog=catalog.filter(item=>{
    if(item.active===false||item.mappedTo||item.archived||item.archivedAt)return false;
    const stock=item.materialId&&inventory.get(item.materialId);
    if(stock&&reader.issuesIn([stock,item]).length){
      unsafeLinks.add(stock.id);
      return false;
    }
    return true;
  });
  const names=new Map(), codes=new Map(), words=new Map();
  const linked=new Set(catalog.map(i=>i.materialId).filter(Boolean));
  const stockNames=new Set(catalog.filter(i=>i.kind==='MATERIAL').map(i=>key(i.name)));
  function put(item) {
    if(!item?.name)return;
    const desc=reader.describe(item), entry={item,desc};
    add(names,key(item.name),entry);
    for(const field of ['sku','model'])if(desc.fields[field])add(codes,field+'|'+desc.fields[field],entry);
    for(const t of new Set(terms(item.name).map(token)))add(words,t,entry,80);
  }
  for(const item of catalog)put(item);
  for(const m of materials)if(m.id && m.active!==false && !m.mappedTo && !unsafeLinks.has(m.id)&&!linked.has(m.id)&&!stockNames.has(key(m.name))){
    put({...m,id:'',kind:'MATERIAL',materialId:m.id,activePrice:null});
  }
  const aliases=new Map();
  for(const r of rules)if(!r.revokedAt)add(aliases,identity.nameKey(r.alias),r);
  function lookup(input){
    const raw=String(input.name||input.description||'').trim();
    const {name,fields,ambiguous}=selectors(raw);
    const requested=identity.describe({...input,...fields,name,description:''});
    const kind=input.kind||'MATERIAL', uom=input.uom||input.unit;
    const none={item:null,suggestions:[]};
    if(!raw||ambiguous||identity.compare(input,fields).conflicts.length)return none;
    const approved=aliases.get(identity.nameKey(raw));
    if(approved?.length===1 && !Object.keys(fields).length) {
      const known=learning.resolve(approved,raw,catalog,kind,uom);
      if(known && !identity.compare(input,{...known.item,kind}).conflicts.length){
        return {...known,source:'confirmed-alias',suggestions:[]};
      }
    }
    const code=requested.fields.sku?'sku':requested.fields.model?'model':null;
    const candidates=code?codes.get(code+'|'+requested.fields[code]):names.get(key(name));
    function compare(entry){
      if(family(entry.item.kind)!==family(kind))return null;
      const evidence=identity.compareDescriptions(requested,entry.desc);
      if(evidence.conflicts.some(k=>k!=='kind'))return null;
      return evidence;
    }
    const matches=(candidates||[]).filter(entry=>{
      const evidence=compare(entry);
      if(!evidence||!entry.item.uom||reader.issuesIn([entry.item]).length)return false;
      if(name && key(name)!==key(entry.item.name))return false;
      // An explicit code still has to agree with every supplied selector.
      return !evidence.unverified.some(k=>k!=='kind' && (k!=='unit'||uom) &&
        (!code||requested.fields[k]));
    });
    if(matches.length===1)return {item:matches[0].item,source:matches[0].item.id?'company-catalog':'company-material',suggestions:[]};
    const tokens=terms(name).map(token);
    const options=new Set((candidates||[]).slice(0,40));
    if(!code)for(const t of tokens.slice(0,10))for(const entry of words.get(t)||[])options.add(entry);
    const scored=[];
    for(const entry of options){
      if(!compare(entry))continue;
      const other=new Set(terms(entry.item.name).map(token));
      const overlap=tokens.filter(t=>other.has(t)).length;
      if(overlap||code)scored.push({item:entry.item,score:overlap/Math.max(1,other.size,tokens.length)});
    }
    const suggestions=scored.sort((a,b)=>b.score-a.score).slice(0,3).map(({item})=>({
      name:item.name,uom:item.uom||null,catalogId:item.id||null,model:item.model||null,sku:item.sku||null
    }));
    return {item:null,suggestions};
  }
  return lookup;
}
module.exports={createMatcher,price,family};
