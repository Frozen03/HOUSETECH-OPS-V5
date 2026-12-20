'use strict';

// The Git pin binds the approved file set. It is not proof of a human review or a digital signature.
const {canonicalJson,sha256Hex}=require('./canonical');
const {loadPackForJurisdiction,createRegistry}=require('./registry');
const table=require('./decisions-si.json');
const rules=loadPackForJurisdiction('SI').rules;
const pin=require('./release-si.json');
function inspect(entries,decisions,expected) {
  const registry=createRegistry(entries,require('./jurisdictions.json'));
  if (decisions.jurisdiction!=='SI'||!registry.isValidIsoDate(decisions.validFrom)||
      !registry.isValidIsoDate(decisions.validUntil)||decisions.validFrom>decisions.validUntil||
      !Array.isArray(decisions.sources)||!decisions.sources.length) throw new Error('Neveljavna odločitvena tabela.');
  for(const id of decisions.sources) {
    const row=entries.find(r=>r.id===id);
    if(!row||row.status!=='approved'||row.validFrom>decisions.validFrom||row.validUntil<decisions.validUntil)
      throw new Error('Nepotrjen ali časovno neustrezen vir '+id);
  }
  for(const row of entries.filter(r=>r.status==='approved')){
    const found=registry.resolve({jurisdiction:'SI',date:row.validFrom,topic:row.topic});
    if(!found.canIssue)throw new Error('Nerazrešeno pravilo '+row.id);
  }
  const sha256=sha256Hex(canonicalJson({rules:entries,decisions}));
  const matchesPin=expected?.version===decisions.version && expected?.sha256===sha256;
  return Object.freeze({version:decisions.version,sha256,matchesPin,changes:matchesPin?expected.changes:null});
}
const current=inspect(rules,table,pin);
module.exports={current,inspect,table};
