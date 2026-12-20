const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'seeds', 'knowledge-housetech.json');
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

function fold(value) {
  return String(value ?? '')
    .replace(/[ČčĆć]/g, 'c')
    .replace(/[Šš]/g, 's')
    .replace(/[Žž]/g, 'z')
    .replace(/[Đđ]/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
function assertClean(value, trail) {
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN.has(key)) throw new Error('Prepovedan ključ v strokovni bazi: ' + key);
    assertClean(value[key], trail);
  }
}
function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freeze(child);
  return Object.freeze(value);
}
function validate(data) {
  if (!data || data.profile !== 'housetech' || !Array.isArray(data.domains) || !Array.isArray(data.aliases) || !Array.isArray(data.rules)) throw new Error('Strokovna baza nima osnovne sheme.');
  for (const unit of ['kos', 'm', 'm2', 'ura', 'kpl', 'tocka']) if (!data.units || data.units[unit]?.canonical !== unit) throw new Error('Manjka enota ' + unit);
  for (const id of ['installation', 'supply', 'mounting', 'commissioning']) if (!(data.phases || []).some(phase => phase.id === id && phase.autoSupply === false)) throw new Error('Manjka faza ' + id);
  const ids = new Set();
  for (const family of data.families || []) for (const model of family.models || []) {
    if (!model.id || ids.has(model.id)) throw new Error('Podvojen ali prazen model.');
    ids.add(model.id);
  }
  const ruleIds = new Set(), pairs = new Set();
  for (const rule of [...data.incompatibilities, ...data.compatiblePairs, ...data.dependencies]) {
    if (!rule.id || ruleIds.has(rule.id)) throw new Error('Podvojeno ali prazno pravilo.');
    ruleIds.add(rule.id);
    for (const key of ['left','right','requireAny','requireAlso','unless','neverAdd','modelTopics']) {
      for (const id of rule[key] || []) if (!ids.has(id)) throw new Error('Pravilo kaže na neznan model ' + id);
    }
    for (const left of rule.left || []) for (const right of rule.right || []) {
      const pair = [left,right].sort().join('|');
      if (left === right || pairs.has(pair)) throw new Error('Podvojen ali protisloven par ' + pair);
      pairs.add(pair);
    }
  }
  modelIndex(data);
}
// A general product family is not evidence for a particular model or rating.
function modelKey(value) {
  return fold(value).replace(/(\d),(?=\d)/g, '$1.').replace(/(\d)\s+(?=(?:mp|mm|kw|v)\b)/g,'$1').replace(/\s+/g,' ');
}
function modelIndex(data) {
  const index = new Map();
  for (const family of data.families) for (const model of family.models) {
    const record = freeze({...model, family: family.id, distinguish: family.distinguish || []});
    for (const term of [model.id, model.name, ...(model.aliases || [])]) {
      const key = modelKey(term);
      if (!key || (index.has(key) && index.get(key).id !== model.id)) throw new Error('Dvoumna oznaka modela ' + key);
      index.set(key, record);
    }
  }
  return index;
}
function load(file = FILE) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertClean(parsed);
  validate(parsed);
  return freeze(parsed);
}
const knowledge = load();
const models = modelIndex(knowledge);

function normalizeUnit(value) {
  const key = fold(value).replace(/²/g, '2').replace(/\s+/g, ' ');
  if (!key) return null;
  for (const unit of Object.values(knowledge.units)) {
    if (unit.aliases.some(alias => fold(alias).replace(/²/g, '2') === key) || fold(unit.canonical) === key) return unit.canonical;
  }
  return null;
}
function expandSynonyms(value) {
  const key = fold(value).replace(/[^a-z0-9]+/g, '');
  if (!key) return [];
  const group = knowledge.synonyms.find(item => item.terms.some(term => fold(term).replace(/[^a-z0-9]+/g, '') === key) || fold(item.canonical).replace(/[^a-z0-9]+/g, '') === key);
  return group ? [...new Set([group.canonical, ...group.terms.map(term => fold(term).replace(/[^a-z0-9]+/g, ''))])] : [key];
}
const words = value => ' ' + fold(value).replace(/[^a-z0-9]+/g,' ').trim() + ' ';
function classifyPhase(value) {
  const text = words(value);
  // Whole terms keep "servis", "montažni material" and embedded acronyms apart.
  const hits = knowledge.phases.filter(phase => phase.terms.some(term => text.includes(words(term))));
  return ['commissioning','installation','mounting','supply'].find(id => hits.some(hit => hit.id === id)) || null;
}
function resolveModel(value) {
  if (typeof value === 'string') return models.get(modelKey(value)) || null;
  if (value && typeof value === 'object' && typeof value.id === 'string') {
    const model = models.get(value.id);
    if (model?.id === value.id) return model;
  }
  return null;
}
function checkCompatibility(left, right) {
  try {
    const a = resolveModel(left);
    const b = resolveModel(right);
    if (!a || !b) return {ok: false, compatible: null, reason: 'Neznan model.'};
    if (a.id === b.id) return {ok: true, compatible: true, reason: ''};
    for (const rule of [...knowledge.incompatibilities, ...knowledge.compatiblePairs]) {
      const pair = (rule.left.includes(a.id) && rule.right.includes(b.id)) || (rule.left.includes(b.id) && rule.right.includes(a.id));
      if (pair) return {ok: true, compatible: knowledge.compatiblePairs.includes(rule), reason: rule.reason || '', rule: rule.id};
    }
    if (a.family === b.family) {
      const diffs = (a.distinguish || []).filter(field => a.attrs?.[field] != null && b.attrs?.[field] != null && a.attrs[field] !== b.attrs[field]);
      if (diffs.length) return {ok: true, compatible: false, reason: 'Podobna modela nista zamenljiva (' + diffs.join(', ') + ').', rule: 'family'};
    }
    return {ok: false, compatible: null, reason: 'Za ta par ni potrjenega pravila.'};
  } catch {
    return {ok: false, compatible: null, reason: 'Neveljaven vhod.'};
  }
}
function selectedIds(context) {
  const list = Array.isArray(context?.models) ? context.models : [];
  return list.map(resolveModel).filter(Boolean).map(model => model.id);
}
function getDependencyWarnings(input) {
  const context = typeof input === 'string' ? {text: input} : (input && typeof input === 'object' ? input : {});
  const text = words(context.text || '');
  const phase = context.phase || classifyPhase(text);
  const ids = new Set(selectedIds(context));
  const warnings = [];
  for (const rule of knowledge.dependencies) {
    if (rule.phase && rule.phase !== phase) continue;
    if (rule.topics && !rule.topics.some(topic => text.includes(topic === 'ev' ? words(topic) : ' ' + fold(topic))) &&
        !rule.modelTopics?.some(id => ids.has(id))) continue;
    if (rule.requireAny && !rule.requireAny.some(id => ids.has(id))) continue;
    if (rule.requireAlso && !rule.requireAlso.some(id => ids.has(id))) continue;
    if (rule.unless && rule.unless.some(id => ids.has(id))) continue;
    if (rule.requiresField && Number.isFinite(context[rule.requiresField]) && context[rule.requiresField] > 0) continue;
    warnings.push({id: rule.id, warning: rule.warning});
  }
  return {phase, warnings, additions: [], autoAdd: false};
}
module.exports = {knowledge, normalizeUnit, expandSynonyms, classifyPhase, checkCompatibility, getDependencyWarnings, load};
