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
  for (const rule of data.incompatibilities || []) for (const id of [...(rule.left || []), ...(rule.right || [])]) if (!ids.has(id)) throw new Error('Nezdružljivost kaže na neznan model ' + id);
}
function load(file = FILE) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertClean(parsed);
  validate(parsed);
  return freeze(parsed);
}
const knowledge = load();
const models = [];
for (const family of knowledge.families) for (const model of family.models) models.push({...model, family: family.id, distinguish: family.distinguish || []});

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
function classifyPhase(value) {
  const text = fold(value);
  if (!text) return null;
  const ranked = [...knowledge.phases].sort((a, b) => Math.max(...b.terms.map(term => term.length)) - Math.max(...a.terms.map(term => term.length)));
  const hits = ranked.filter(phase => phase.terms.some(term => text.includes(fold(term))));
  if (!hits.length) return null;
  const priority = ['commissioning', 'supply', 'installation', 'mounting'];
  hits.sort((a, b) => priority.indexOf(a.id) - priority.indexOf(b.id));
  return hits[0].id;
}
function resolveModel(value) {
  if (!value || (typeof value !== 'string' && typeof value !== 'object')) return null;
  if (typeof value === 'object') return value.id ? models.find(model => model.id === value.id) || null : null;
  const key = fold(value);
  if (!key) return null;
  let best = null;
  let bestLength = -1;
  for (const model of models) {
    const names = [model.id, model.name, ...(model.aliases || [])];
    for (const name of names) {
      const folded = fold(name);
      if (!folded) continue;
      if (folded === key || key.includes(folded)) {
        if (folded.length > bestLength) { best = model; bestLength = folded.length; }
      }
    }
  }
  return best;
}
function checkCompatibility(left, right) {
  try {
    const a = resolveModel(left);
    const b = resolveModel(right);
    if (!a || !b) return {ok: false, compatible: null, reason: 'Neznan model.'};
    if (a.id === b.id) return {ok: true, compatible: true, reason: ''};
    for (const rule of knowledge.incompatibilities) {
      const pair = (rule.left.includes(a.id) && rule.right.includes(b.id)) || (rule.left.includes(b.id) && rule.right.includes(a.id));
      if (pair) return {ok: true, compatible: false, reason: rule.reason, rule: rule.id};
    }
    if (a.family === b.family) {
      const diffs = (a.distinguish || []).filter(field => String(a.attrs?.[field]) !== String(b.attrs?.[field]));
      if (diffs.length) return {ok: true, compatible: false, reason: 'Podobna modela nista zamenljiva (' + diffs.join(', ') + ').', rule: 'family'};
    }
    return {ok: true, compatible: true, reason: ''};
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
  const text = fold(context.text || '');
  const phase = context.phase || classifyPhase(text);
  const ids = new Set(selectedIds(context));
  const warnings = [];
  for (const rule of knowledge.dependencies) {
    if (rule.phase && rule.phase !== phase) continue;
    if (rule.topics && !rule.topics.some(topic => text.includes(fold(topic)))) continue;
    if (rule.requireAny && !rule.requireAny.some(id => ids.has(id))) continue;
    if (rule.requireAlso && !rule.requireAlso.some(id => ids.has(id))) continue;
    if (rule.unless && rule.unless.some(id => ids.has(id))) continue;
    if (rule.requiresField && context[rule.requiresField]) continue;
    warnings.push({id: rule.id, warning: rule.warning});
  }
  return {phase, warnings, additions: [], autoAdd: false};
}
module.exports = {knowledge, normalizeUnit, expandSynonyms, classifyPhase, checkCompatibility, getDependencyWarnings, load};
