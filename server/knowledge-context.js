'use strict';

const company = require('./legal/company');
const industry = require('./knowledge-housetech');
const identity = require('./item-identity');
const {createMatcher,price} = require('./knowledge-matching');

// Global conventions and the industry pack contain no business records.
// A company context lives only for the current authorized analysis.
const sources = Object.freeze({
  global:'identity-and-units',
  industry:industry.knowledge.profile,
  industryVersion:industry.knowledge.version,
  company:'current-instance'
});
function assertOwner(record, companyId=company.current?.companyId){
  if (!record || typeof record!=='object' || Array.isArray(record))throw new Error('Neveljaven zapis znanja.');
  for(const field of ['companyId','tenantId']){
    if(Object.hasOwn(record,field) && record[field]!==companyId)throw new Error('COMPANY_SCOPE_MISMATCH');
  }
}
function create(scope){
  const companyId=company.current?.companyId??scope.companyId;
  assertOwner(scope,companyId);
  const catalog=scope.catalog,materials=scope.materials??[],rules=scope.confirmedRules??[];
  for(const [records,max] of [[catalog,50000],[materials,50000],[rules,1000]]){
    if(!Array.isArray(records)||records.length>max)throw new Error('Neveljaven obseg znanja podjetja.');
    for(const row of records)assertOwner(row,companyId);
  }
  const confirmed=rules.filter(r=>!r.revokedAt && r.confirmedAt && r.confirmedBy && r.identity && r.id);
  let matcher;
  function lookup(row){
    assertOwner(row,companyId);
    matcher??=createMatcher(catalog,materials,confirmed);
    return matcher(row);
  }
  function review(row){
    const match=lookup(row);
    const unit=identity.unitKey(row.uom||row.unit);
    const {phase,warnings}=industry.getDependencyWarnings({
      text:row.name||row.description,models:[match.item?.name||row.name||row.description],
      lengthM:unit==='m'?Number(row.qty):null
    });
    return {source:match.source||null,catalogId:match.item?.id||null,ruleId:match.ruleId||null,
      name:match.item?.name||null,phase,suggestions:match.suggestions,warnings:warnings.map(w=>w.warning)};
  }
  function note(info){
    const hint=info.ruleId?'Potrjena povezava podjetja — '+info.name+'.':
      info.suggestions.length?'Podobne postavke za pregled — '+info.suggestions.map(x=>x.name).join(', ')+'.':'';
    return [hint,...info.warnings].filter(Boolean).join(' ');
  }
  // An import keeps its own price and history. Reusing an approved alias can
  // suggest an existing ID, never select the proposal or publish an update.
  function catalogRows(rows){
    return rows.map(raw=>{
      assertOwner(raw,companyId);
      const {knowledge,learningRuleId,...row}=raw;
      const match=lookup(row);
      if(!match.ruleId)return row;
      const item=match.item;
      return {...row,...identity.properties(item),name:item.name,originalName:row.name,kind:item.kind,
        uom:item.uom,learningRuleId:match.ruleId};
    });
  }
  function catalogNotes(proposals){
    return proposals.map(row=>{
      const proof=row.history?.find(h=>h.learningRuleId);
      const info=review(proof?{...proof,name:proof.originalName}:row);
      return {...row,knowledge:info,note:[row.note,note(info)].filter(Boolean).join(' ')};
    });
  }
  function publication(rows){
    for(const row of rows){
      assertOwner(row,companyId);
      const ruleId=row.knowledge?.ruleId||row.learningRuleId;
      if(!ruleId)continue;
      const rule=confirmed.find(rule=>rule.id===ruleId);
      const current=rule&&lookup({name:rule.alias,kind:row.kind,uom:row.uom});
      if(!current?.ruleId||current.ruleId!==ruleId||current.item.id!==row.existingId){
        throw new Error('Povezava s cenikom se je spremenila. Ponovi pregled.');
      }
    }
    return require('./catalog-review-core').validatePublication(rows,catalog);
  }
  function materialNotes(result){
    const proposals=result.proposals.map(row=>{
      const info=review({...row,kind:'MATERIAL'});
      return {...row,knowledge:info,reason:[row.reason,note(info)].filter(Boolean).join(' ')};
    });
    return {...result,proposals};
  }
  function journalMaterial(m){
    assertOwner(m,companyId);
    // Keep an explicit historical price even if today's catalog price differs.
    if(m.ownership==='own'||m.price!=null&&String(m.price).trim()!=='')return {...m,suggestedPrice:null};
    const hit=lookup({...m,name:m.name||m.materialName,kind:'MATERIAL'});
    const different=m.catalogId&&hit.item?.id!==m.catalogId;
    return {...m,suggestedPrice:different?null:price(hit.item),suggestedCatalogId:different?null:hit.item?.id||null};
  }
  function pzi(rows){
    const questions=new Set();
    const items=rows.map(raw=>{
      assertOwner(raw,companyId);
      const match=lookup(raw),info=review(raw);
      const warning=note(info);
      if(warning)questions.add(warning);
      const conflict=raw.catalogId&&raw.catalogId!==match.item?.id;
      if(conflict)questions.add('Preveri povezavo s cenikom za '+raw.description+'.');
      const listed=conflict?null:price(match.item);
      return {...raw,confirmed:false,sourceText:raw.description,knowledge:info,
        price:raw.price??listed,priceSource:raw.price!=null?'pzi':listed!=null?'company-catalog':null,
        matchSource:conflict?null:match.source||null,catalogId:conflict?'':match.item?.id||'',
        learningRuleId:conflict?undefined:match.ruleId,suggestions:match.suggestions};
    });
    return {items,questions:[...questions]};
  }
  return Object.freeze({sources,lookup,review,journalMaterial,catalogRows,catalogNotes,materialNotes,pzi,publication,
    check:row=>assertOwner(row,companyId)});
}
module.exports={sources,create,assertOwner};
