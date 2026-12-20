'use strict';

const kb = require('./knowledge-housetech');
const identity = require('./item-identity');

// Require a whole unit. "8 MP", "3x1,5", "24 V" and "8 mm" identify a product.
const measure = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(tekoči meter|tekoci meter|metrov|metri|metra|meter|met|tm|kos|komad|komplet|kom|pcs|kpl|m²|m2|m³|m3|m|h|ura|ure|ur|točka|tocka|tc|[×✕x])(?![\p{L}\d²³])/giu;
function quantity(value,{inside=false}={}) {
  const text = String(value || '').trim();
  for(const match of text.matchAll(measure)){
    const before = text.slice(0,match.index).trim(), after = text.slice(match.index+match[0].length).trim();
    if (!inside && before && after) continue;
    const count = /^[x×✕]$/i.test(match[2]);
    if (count && /^\d/.test(after) && !/^\d+(?:[.,]\d+)?\s*(?:mp|v|w|kw|gb)\b/i.test(after)) continue;
    const uom = count ? 'kos' : identity.unitKey(match[2]);
    return {name:[before,after].filter(Boolean).join(' '),qty:Number(match[1].replace(',','.')),uom,evidence:match[0].trim()};
  }
  return {name:text,qty:null,uom:null,evidence:''};
}
function workKind(value){
  return /^(delo\b|predpriprav|priprav|monta[zž](?:a|o)\b|vezav|vrtan|program|merit|izvedb|priklop|demonta[zž]|servis|menjava|vleka|polaganje)/i.test(value)
    || ['installation','mounting','commissioning'].includes(kb.classifyPhase(value)) ? 'STORITVE' : 'MATERIAL';
}
// Only labelled values may become structured fields. Keep the original text for audit.
function selectors(text){
  const fields = {}, ambiguous = new Set();
  const name = text.replace(/(?:^|[\s,])(?:\b(sku|šifra|sifra|model|brand|znamka|proizvajalec)\s*[:=]\s*)(?:"([^"]+)"|([^\s,;()]+))/gi,(_,label,quoted,word)=>{
    const key=/^(sku|šifra|sifra)$/i.test(label)?'sku':/^model$/i.test(label)?'model':'brand';
    const value=(quoted||word).trim();
    if (fields[key] && identity.nameKey(fields[key])!==identity.nameKey(value)) ambiguous.add(key);
    fields[key]=value;
    return ' ';
  }).replace(/[,\s]+$/,'').replace(/\s+/g,' ').trim();
  return {name,fields,ambiguous:ambiguous.size>0};
}
module.exports={quantity,workKind,selectors};
