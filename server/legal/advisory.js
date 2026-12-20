'use strict';

const fs = require('fs');
const path = require('path');
const {createRegistry, loadPackForJurisdiction, resolveLegalScope} = require('./registry');
const engine = require('./engine');
const jurisdictions = require('./jurisdictions.json');
const siLoaded = loadPackForJurisdiction('SI');
if (!siLoaded.ok || !Array.isArray(siLoaded.rules)) throw new Error('SI jurisdiction pack is not available');
const siPack = siLoaded.rules;

const RULE_VERSION = 'SI-2026';
const DEFAULT_SOURCES_DIR = path.join(__dirname, 'sources');
const MAX_LOCAL_BYTES = 256 * 1024;
const MAX_EXCERPT = 8000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const BLOCKED_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const OFFICIAL_HOSTS = new Set([
  'pisrs.si',
  'fu.gov.si',
  'www.fu.gov.si',
  'edavki.durs.si',
  'zzzs.si',
  'www.zzzs.si',
  'zavarovanec.zzzs.si',
  'uradni-list.si',
  'www.uradni-list.si',
  'eur-lex.europa.eu'
]);

const PATH_BLOCKED = 'Pot do lokalnega vira ni dovoljena. Pregled je obvezen.';
const PATH_MISSING = 'Lokalni dokument ni na voljo. Pregled je obvezen.';
const PATH_UNLINKED = 'Lokalni dokument ni povezan z uradnim pravilom SI-2026. Pregled je obvezen.';

const KIND_TOPICS = new Map([
  ['received', 'invoice-fields'],
  ['invoice', 'vat-standard'],
  ['advance', 'advance'],
  ['credit_note', 'credit-note'],
  ['proforma', 'vat-standard'],
  ['vat', 'vat-standard'],
  ['reverse_charge', 'vat-reverse-charge-76a'],
  ['reduced_95', 'vat-reduced-95-social'],
  ['reduced_5', 'vat-reduced-5'],
  ['exempt', 'vat-exempt-94'],
  ['cross_border', 'vat-cross-border']
]);

const ISSUE_TEXT = new Map([
  ['invalid-date', 'Neveljaven datum.'],
  ['unsupported-jurisdiction', 'Nepodprta jurisdikcija.'],
  ['unknown-document-kind', 'Nepodprta vrsta dokumenta.'],
  ['unapproved-rule', 'Pravilo ni odobreno za izdajo.'],
  ['missing-approved-rule', 'Manjka odobreno pravilo.'],
  ['reduced-5-locked', 'Posebna nižja stopnja 5 % ni uporabna za elektroinštalacije HOUSETECH.'],
  ['advance-payment-date', 'Manjka veljaven datum prejema predplačila.'],
  ['credit-note-original', 'Manjkata številka in različica izvirnega računa.'],
  ['customer-country', 'Stranka ni v Sloveniji; čezmejna dobava ni odobrena za izdajo.'],
  ['reverse-charge-context', 'Manjka kontekst za obrnjeno davčno obveznost.'],
  ['reverse-charge-vat-id', 'Manjka veljavna slovenska ID za DDV prejemnika.'],
  ['reverse-charge-furs-status', 'Prejemnik ni potrjen kot redni slovenski davčni zavezanec.'],
  ['reverse-charge-property', 'Manjka naslov nepremičnine.'],
  ['reverse-charge-supply-type', 'Manjka veljavna vrsta dobave za 76.a člen.'],
  ['reverse-charge-supply-only', 'Gola dobava blaga ni vključena v 76.a člen.'],
  ['reverse-charge-advanced-programming', 'Napredno programiranje ni vključeno v 76.a člen.'],
  ['reduced-95-context', 'Manjka kontekst za nižjo stopnjo 9,5 %.'],
  ['reduced-95-subcontractor', 'Nižja stopnja 9,5 % ni predvidena za podizvajalca.'],
  ['reduced-95-not-investor', 'Dobava ni zaračunana neposredno investitorju.'],
  ['reduced-95-residence', 'Manjka trajno bivanje.'],
  ['reduced-95-building', 'Manjka veljavna vrsta stavbe.'],
  ['reduced-95-area', 'Manjka veljavna površina.'],
  ['reduced-95-work-type', 'Manjka veljavna vrsta del.'],
  ['reduced-95-supply-only', 'Gola dobava blaga ni nižja stopnja 9,5 %.'],
  ['reduced-95-private-new-build', 'Nižja stopnja 9,5 % za zasebno stanovanje ne velja za novogradnjo.'],
  ['reduced-95-material-share', 'Delež materiala presega 50 % vrednosti storitve brez DDV.'],
  ['rate-regime-mismatch', 'Stopnja ne ustreza davčnemu režimu.'],
  ['invalid-rate', 'Neveljavna stopnja.'],
  ['invalid-net', 'Neveljavna davčna osnova.'],
  ['unknown-regime', 'Neznan davčni režim.'],
  ['out-of-scope-unverified', 'Obravnava zunaj sistema DDV ni preverjena.'],
  ['conflict', 'Spor med pravili iste ravni.'],
  ['company-cannot-issue', 'Interna politika podjetja ne more nadomestiti zakona.'],
  ['invalid-lines', 'Neveljavne postavke.'],
  ['invalid-query', 'Neveljavno povpraševanje.'],
  ['non-eur-currency-unverified', 'Valuta ni EUR. Pretvorba v eure ni preverjena, zato izdaja ni dovoljena.']
]);

const registry = createRegistry(siPack, jurisdictions);

function hasOwn(value, key) {
  return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlockedName(value) {
  return typeof value === 'string' && BLOCKED_NAMES.has(value);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function isOfficialHttpsUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) return false;
  if (!value.startsWith('https://')) return false;
  if (value.includes('\\') || value.includes('@') || /\s/.test(value)) return false;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port) return false;
  return OFFICIAL_HOSTS.has(parsed.hostname);
}

function copyRule(entry, index) {
  const record = {
    index,
    id: entry.id,
    jurisdiction: entry.jurisdiction,
    topic: entry.topic,
    article: entry.article,
    summary: entry.summary,
    sourceUrl: entry.sourceUrl,
    verifiedOn: entry.verifiedOn,
    validFrom: entry.validFrom,
    validUntil: typeof entry.validUntil === 'string' ? entry.validUntil : null,
    priority: entry.priority,
    status: entry.status,
    clauseText: typeof entry.clauseText === 'string' ? entry.clauseText : ''
  };
  if (typeof entry.guidanceUrl === 'string') record.guidanceUrl = entry.guidanceUrl;
  return deepFreeze(record);
}

const rules = siPack.map((entry, index) => copyRule(entry, index));
const byId = new Map(rules.map(rule => [rule.id, rule]));
const knownTopics = new Set(rules.map(rule => rule.topic));

const TOPIC_FILTERS = new Map();
rules.forEach(rule => {
  if (!TOPIC_FILTERS.has(rule.topic)) TOPIC_FILTERS.set(rule.topic, [rule.topic]);
});
[
  ['credit_note', ['credit-note']],
  ['credit-note', ['credit-note']],
  ['reduced_95', ['vat-reduced-95-social', 'vat-reduced-95-private']],
  ['reduced_5', ['vat-reduced-5']],
  ['reverse_charge', ['vat-reverse-charge-76a']],
  ['exempt', ['vat-exempt-94']],
  ['cross_border', ['vat-cross-border']],
  ['invoice', ['vat-standard']],
  ['proforma', ['vat-standard']],
  ['vat', ['vat-standard']],
  ['received', ['invoice-fields']],
  ['advance', ['advance']]
].forEach(pair => TOPIC_FILTERS.set(pair[0], pair[1]));

function mustReview(text) {
  const sentence = String(text || '').trim();
  if (!sentence) return 'Pregled je obvezen.';
  return sentence.includes('Pregled je obvezen') ? sentence : sentence + ' Pregled je obvezen.';
}

function closedHit(uncertainty, topic) {
  return deepFreeze({
    ruleId: null,
    topic: topic || null,
    article: null,
    source: null,
    sourceUrl: null,
    excerpt: '',
    status: null,
    validFrom: null,
    validUntil: null,
    uncertainty: mustReview(uncertainty),
    requiresReview: true
  });
}

function closedContext(uncertainty, partial) {
  const extra = partial || {};
  return deepFreeze({
    ok: false,
    canIssue: false,
    requiresReview: true,
    source: extra.source === undefined ? null : extra.source,
    sources: extra.sources || [],
    excerpt: extra.excerpt || '',
    citations: extra.citations || [],
    uncertainty: mustReview(uncertainty),
    ruleVersion: RULE_VERSION
  });
}

function fold(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/(\d)\.(\d)/g, '$1,$2')
    .replace(/(\d)\s+%/g, '$1%')
    .replace(/_/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasDotDot(value) {
  return String(value).split(/[\\/]/).includes('..');
}

function isUnsafeRelative(relative) {
  if (typeof relative !== 'string' || relative.length === 0 || relative.includes('\0')) return true;
  if (path.isAbsolute(relative) || path.win32.isAbsolute(relative)) return true;
  if (relative.includes(':') || hasDotDot(relative)) return true;
  const parts = relative.split(/[\\/]+/).filter(part => part.length > 0);
  if (parts.length === 0) return true;
  if (parts.some(part => part === '..' || part === '.')) return true;
  return false;
}

function resolveRoot(sourcesDir) {
  if (typeof sourcesDir !== 'string' || sourcesDir.length === 0 || sourcesDir.includes('\0') || hasDotDot(sourcesDir)) {
    return {ok: false, uncertainty: PATH_BLOCKED};
  }
  const resolved = path.resolve(sourcesDir);
  let listed;
  try {
    listed = fs.lstatSync(resolved);
  } catch {
    return {ok: false, uncertainty: PATH_MISSING};
  }
  if (listed.isSymbolicLink() || !listed.isDirectory()) return {ok: false, uncertainty: PATH_BLOCKED};
  let real;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    return {ok: false, uncertainty: PATH_BLOCKED};
  }
  if (real !== resolved) return {ok: false, uncertainty: PATH_BLOCKED};
  return {ok: true, root: real};
}

function openSources(sourcesDir) {
  if (sourcesDir === undefined || sourcesDir === null) {
    if (!fs.existsSync(DEFAULT_SOURCES_DIR)) return {ok: true, root: null};
    return resolveRoot(DEFAULT_SOURCES_DIR);
  }
  return resolveRoot(sourcesDir);
}

function readInside(root, relative) {
  if (!root || isUnsafeRelative(relative)) return {ok: false, reason: 'blocked'};
  const parts = relative.split(/[\\/]+/).filter(part => part.length > 0);
  const resolved = path.resolve(root, ...parts);
  if (resolved !== path.join(root, ...parts)) return {ok: false, reason: 'blocked'};
  if (!resolved.startsWith(root + path.sep)) return {ok: false, reason: 'blocked'};
  let listed;
  try {
    listed = fs.lstatSync(resolved);
  } catch (error) {
    return {ok: false, reason: error && error.code === 'ENOENT' ? 'missing' : 'blocked'};
  }
  if (!listed.isFile() && !listed.isSymbolicLink()) return {ok: false, reason: 'blocked'};
  let real;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    return {ok: false, reason: 'blocked'};
  }
  if (real !== root && !real.startsWith(root + path.sep)) return {ok: false, reason: 'blocked'};
  let realStat;
  try {
    realStat = fs.statSync(real);
  } catch {
    return {ok: false, reason: 'blocked'};
  }
  if (!realStat.isFile() || realStat.size > MAX_LOCAL_BYTES) return {ok: false, reason: 'blocked'};
  let text;
  try {
    text = fs.readFileSync(real, 'utf8');
  } catch {
    return {ok: false, reason: 'blocked'};
  }
  if (text.includes('\0')) return {ok: false, reason: 'blocked'};
  return {ok: true, text, name: parts[parts.length - 1]};
}

function excerptsFromText(name, text) {
  const found = [];
  if (typeof text !== 'string' || text.includes('\0')) return found;
  const trimmed = text.trim();
  if (name.endsWith('.txt')) {
    const ruleId = name.slice(0, -4);
    if (byId.has(ruleId) && trimmed.length > 0 && trimmed.length <= MAX_EXCERPT) {
      found.push({ruleId, text: trimmed});
    }
    return found;
  }
  if (!name.endsWith('.json')) return found;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return found;
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isPlain(item)) continue;
    const ruleId = own(item, 'ruleId');
    const excerpt = own(item, 'excerpt');
    if (typeof ruleId !== 'string' || isBlockedName(ruleId) || !byId.has(ruleId)) continue;
    if (typeof excerpt !== 'string' || excerpt.trim() === '' || excerpt.includes('\0')) continue;
    if (excerpt.trim().length > MAX_EXCERPT) continue;
    found.push({ruleId, text: excerpt.trim()});
  }
  return found;
}

function loadLocalExcerpts(root) {
  const excerpts = new Map();
  if (!root) return excerpts;
  let entries;
  try {
    entries = fs.readdirSync(root, {withFileTypes: true});
  } catch {
    return excerpts;
  }
  const names = entries.map(entry => entry.name).filter(name => typeof name === 'string' && !name.includes('\0') && name !== '.' && name !== '..');
  names.sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  for (let i = 0; i < names.length; i++) {
    const read = readInside(root, names[i]);
    if (!read.ok) continue;
    const linked = excerptsFromText(read.name, read.text);
    for (let j = 0; j < linked.length; j++) excerpts.set(linked[j].ruleId, linked[j].text);
  }
  return excerpts;
}

// The bundled files change only through a versioned deployment. Explicit
// source directories are never cached or read from request parameters.
const localIndex = loadLocalExcerpts(openSources().root);
function collectExcerpts(sourcesDir, sourcePath) {
  if (sourcesDir === undefined && sourcePath === undefined) return {ok:true, excerpts:localIndex};
  const opened = openSources(sourcesDir);
  if (!opened.ok) return opened;
  const excerpts = loadLocalExcerpts(opened.root);
  if (sourcePath === undefined || sourcePath === null || sourcePath === '') return {ok: true, excerpts};
  if (!opened.root) return {ok: false, uncertainty: PATH_BLOCKED};
  const read = readInside(opened.root, sourcePath);
  if (!read.ok) return {ok: false, uncertainty: read.reason === 'missing' ? PATH_MISSING : PATH_BLOCKED};
  const linked = excerptsFromText(read.name, read.text);
  if (linked.length === 0) return {ok: false, uncertainty: PATH_UNLINKED};
  for (let i = 0; i < linked.length; i++) excerpts.set(linked[i].ruleId, linked[i].text);
  return {ok: true, excerpts};
}

function excerptOf(rule, excerpts) {
  if (excerpts && excerpts.has(rule.id)) return excerpts.get(rule.id);
  if (rule.clauseText) return rule.clauseText;
  return rule.summary;
}

function citationOf(rule) {
  return rule.article + ' — ' + rule.sourceUrl;
}

function uncertaintyForRule(rule) {
  if (!rule) return mustReview('Manjka uradno pravilo.');
  if (rule.status === 'draft') {
    if (rule.id === 'SI-2027-pending' || (typeof rule.validFrom === 'string' && rule.validFrom.startsWith('2027'))) {
      return 'Pravila o stopnjah DDV za leto 2027 so osnutek in čakajo potrditev. Pregled je obvezen.';
    }
    if (rule.topic === 'vat-exempt-94') {
      return 'Pravilo o prvem odstavku 94. člena ZDDV-1 je osnutek in ni odobreno za izdajo. Pregled je obvezen.';
    }
    if (rule.topic === 'vat-cross-border') {
      return 'Čezmejne dobave so osnutek in do potrditve blokirane. Pregled je obvezen.';
    }
    return 'Pravilo je osnutek in ni odobreno za izdajo. Pregled je obvezen.';
  }
  if (rule.status !== 'approved') return 'Pravilo ni odobreno za izdajo. Pregled je obvezen.';
  if (rule.topic === 'vat-reduced-5') {
    return 'Posebna nižja stopnja 5 % ni uporabna za elektroinštalacije HOUSETECH. Pregled je obvezen.';
  }
  return '';
}

function hitFromRule(rule, excerpts) {
  const uncertainty = uncertaintyForRule(rule);
  return deepFreeze({
    ruleId: rule.id,
    topic: rule.topic,
    article: rule.article,
    source: citationOf(rule),
    sourceUrl: rule.sourceUrl,
    excerpt: excerptOf(rule, excerpts),
    status: rule.status,
    validFrom: rule.validFrom,
    validUntil: rule.validUntil,
    uncertainty,
    requiresReview: uncertainty !== ''
  });
}

function inForce(rule, date) {
  if (!date) return true;
  if (date < rule.validFrom) return false;
  if (typeof rule.validUntil === 'string' && date > rule.validUntil) return false;
  return true;
}

function matchesQuery(rule, query, excerpts) {
  if (!query) return true;
  const folded = fold(query);
  const blob = fold([rule.id, rule.topic, rule.article, rule.summary, rule.clauseText, excerpts.get(rule.id)].join('\n'));
  if (blob.includes(folded)) return true;
  if ((folded === 'credit-note' || folded === 'credit_note') && rule.topic === 'credit-note') return true;
  if (folded === '76.a' || folded === '76a') return blob.includes('76.a') || blob.includes('76a');
  return false;
}

function normalizeLimit(value) {
  if (value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return null;
  if (value > MAX_LIMIT) return MAX_LIMIT;
  return value;
}

function jurisdictionFailure(code) {
  if (isBlockedName(code) || typeof code !== 'string' || !/^[A-Z]{2}$/.test(code)) {
    return 'Neveljavna jurisdikcija. Pregled je obvezen.';
  }
  return 'Nepodprta jurisdikcija ' + code + '. Paket SI-2026 velja samo za Slovenijo. Pregled je obvezen.';
}

function searchOfficialSources(input) {
  if (!isPlain(input)) return deepFreeze([closedHit('Neveljavno iskanje.')]);
  const sourcesDir = own(input, 'sourcesDir');
  const sourcePath = own(input, 'sourcePath');
  const collected = collectExcerpts(sourcesDir, sourcePath);
  if (!collected.ok) return deepFreeze([closedHit(collected.uncertainty)]);

  const query = own(input, 'query');
  const topic = own(input, 'topic');
  const jurisdiction = own(input, 'jurisdiction');
  const date = own(input, 'date');
  const limit = normalizeLimit(own(input, 'limit'));
  if (limit === null) return deepFreeze([closedHit('Neveljavna omejitev zadetkov.')]);
  if (query !== undefined && (typeof query !== 'string' || query.includes('\0') || isBlockedName(query))) {
    return deepFreeze([closedHit('Neveljaven iskalni niz.')]);
  }
  if (topic !== undefined) {
    if (typeof topic !== 'string' || topic.includes('\0') || isBlockedName(topic)) {
      return deepFreeze([closedHit('Neveljavna tema.')]);
    }
    if (!TOPIC_FILTERS.has(topic)) return deepFreeze([closedHit('Nepodprta tema. Tema ni v lokalnem uradnem seznamu SI-2026.')]);
  }
  if (require('./company').current || jurisdiction !== undefined || hasOwn(input, 'taxJurisdiction') || hasOwn(input, 'companyId') || hasOwn(input, 'companyProfiles')) {
    const scopeInput = {};
    if (jurisdiction !== undefined) scopeInput.jurisdiction = jurisdiction;
    if (hasOwn(input, 'taxJurisdiction')) scopeInput.taxJurisdiction = own(input, 'taxJurisdiction');
    if (hasOwn(input, 'currency')) scopeInput.currency = own(input, 'currency');
    if (hasOwn(input, 'language')) scopeInput.language = own(input, 'language');
    if (hasOwn(input, 'companyId')) scopeInput.companyId = own(input, 'companyId');
    if (hasOwn(input, 'companyProfiles')) scopeInput.companyProfiles = own(input, 'companyProfiles');
    const scope = resolveLegalScope(scopeInput);
    const requested = typeof jurisdiction === 'string' ? jurisdiction : scope.jurisdiction;
    if (!scope.supported || typeof jurisdiction === 'string' && !registry.getJurisdiction(jurisdiction).supported) {
      return deepFreeze([closedHit(jurisdictionFailure(requested))]);
    }
  }
  if (date !== undefined) {
    if (typeof date !== 'string' || !registry.isValidIsoDate(date)) return deepFreeze([closedHit('Neveljaven datum.')]);
  }
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text && topic === undefined) return deepFreeze([closedHit('Manjka iskalni pogoj.')]);

  const topicSet = topic === undefined ? null : new Set(TOPIC_FILTERS.get(topic));
  const matches = [];
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (topicSet && !topicSet.has(rule.topic)) continue;
    if (!matchesQuery(rule, text, collected.excerpts)) continue;
    matches.push(rule);
  }
  if (matches.length === 0) return deepFreeze([]);
  const active = date === undefined ? matches : matches.filter(rule => inForce(rule, date));
  if (active.length === 0) return deepFreeze([closedHit('Za izbrani datum ni veljavnega pravila v lokalnem seznamu SI-2026.')]);
  active.sort((left, right) => left.index - right.index);
  return deepFreeze(active.slice(0, limit).map(rule => hitFromRule(rule, collected.excerpts)));
}

function copyPlain(value) {
  if (!isPlain(value)) return {};
  const copy = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    if (isBlockedName(keys[i])) continue;
    if (!hasOwn(value, keys[i])) continue;
    copy[keys[i]] = value[keys[i]];
  }
  return copy;
}

function pickRate(kind, options) {
  if (hasOwn(options, 'rateBps')) return own(options, 'rateBps');
  if (kind === 'reduced_95') return 950;
  if (kind === 'reduced_5') return 500;
  if (kind === 'exempt') return 0;
  return 2200;
}

function pickNet(options) {
  if (hasOwn(options, 'netCents')) return own(options, 'netCents');
  return 10000;
}

function engineInput(kind, jurisdiction, date, options) {
  const input = {
    jurisdiction,
    date,
    context: copyPlain(hasOwn(options, 'context') ? own(options, 'context') : {}),
    netCents: pickNet(options),
    rateBps: pickRate(kind, options),
    documentKind: kind === 'proforma' || kind === 'advance' || kind === 'credit_note' ? kind : 'invoice'
  };
  if (hasOwn(options, 'currency')) input.currency = own(options, 'currency');
  if (hasOwn(options, 'language')) input.language = own(options, 'language');
  if (hasOwn(options, 'companyId')) input.companyId = own(options, 'companyId');
  if (hasOwn(options, 'taxJurisdiction')) input.taxJurisdiction = own(options, 'taxJurisdiction');
  if (hasOwn(options, 'companyProfiles')) input.companyProfiles = own(options, 'companyProfiles');
  if (kind === 'reverse_charge') input.regime = 'REVERSE_CHARGE_76A';
  else if (kind === 'reduced_95') input.regime = 'REDUCED_95';
  else if (kind === 'reduced_5') input.regime = 'REDUCED_5';
  else if (kind === 'exempt') input.regime = 'EXEMPT';
  else input.regime = 'STANDARD';
  return input;
}

function consultEngine(kind, jurisdiction, date, options) {
  try {
    return engine.evaluateTaxRule(engineInput(kind, jurisdiction, date, options));
  } catch {
    return {canIssue: false, ok: false, requiresReview: true, issues: ['invalid-query'], ruleId: null, sources: []};
  }
}

function urlsOf(rule) {
  const urls = [];
  if (rule && isOfficialHttpsUrl(rule.sourceUrl)) urls.push(rule.sourceUrl);
  if (rule && isOfficialHttpsUrl(rule.guidanceUrl) && urls.indexOf(rule.guidanceUrl) === -1) urls.push(rule.guidanceUrl);
  return urls;
}

function citationRecord(rule, excerpts) {
  return {
    ruleId: rule.id,
    article: rule.article,
    source: citationOf(rule),
    sourceUrl: rule.sourceUrl,
    excerpt: excerptOf(rule, excerpts),
    status: rule.status
  };
}

function explainFailure(kind, resolved, evaluated, record) {
  if (record) {
    const fromRule = uncertaintyForRule(record);
    if (fromRule) return fromRule;
  }
  if (kind === 'reduced_5') {
    return 'Posebna nižja stopnja 5 % ni uporabna za elektroinštalacije HOUSETECH. Pregled je obvezen.';
  }
  const codes = [];
  const lists = [evaluated && evaluated.issues, resolved && resolved.issues];
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    if (!Array.isArray(list)) continue;
    for (let j = 0; j < list.length; j++) {
      if (typeof list[j] === 'string' && codes.indexOf(list[j]) === -1) codes.push(list[j]);
    }
  }
  if (codes.length === 0) return 'Pregled je obvezen.';
  const sentences = codes.map(code => ISSUE_TEXT.get(code) || 'Pravilo ni dovolj jasno za izdajo.');
  return mustReview(sentences.join(' '));
}

function singleResolved(resolved) {
  if (!resolved || !Array.isArray(resolved.records) || resolved.records.length !== 1) return null;
  const record = resolved.records[0];
  return record && byId.has(record.id) ? byId.get(record.id) : null;
}

function issuanceAllowed(kind, resolved, evaluated) {
  if (kind === 'cross_border' || kind === 'exempt' || kind === 'reduced_5') return false;
  if (!resolved || resolved.canIssue !== true) return false;
  if (!evaluated || evaluated.canIssue !== true) return false;
  if (resolved.records.length !== 1 || resolved.records[0].status !== 'approved') return false;
  return true;
}

function legalContext(kind, options) {
  const query = options === undefined ? {} : options;
  if (query !== null && !isPlain(query)) return closedContext('Neveljavni parametri.');
  const settings = query === null ? {} : query;
  const collected = collectExcerpts(own(settings, 'sourcesDir'), own(settings, 'sourcePath'));
  if (!collected.ok) return closedContext(collected.uncertainty);
  if (typeof kind !== 'string' || kind.length === 0 || kind.includes('\0') || isBlockedName(kind) || !KIND_TOPICS.has(kind)) {
    const uncertainty = isBlockedName(kind)
      ? 'Neveljavna vrsta. Pregled je obvezen.'
      : 'Nepodprta vrsta. Za to vrsto ni uradnega pravila v paketu SI-2026. Pregled je obvezen.';
    return closedContext(uncertainty);
  }

  const hasTax = hasOwn(settings, 'taxJurisdiction');
  const hasJurisdiction = hasOwn(settings, 'jurisdiction');
  const hasCompany = hasOwn(settings, 'companyId') || hasOwn(settings, 'companyProfiles');
  const scopeInput = {};
  if (hasTax) scopeInput.taxJurisdiction = own(settings, 'taxJurisdiction');
  if (hasJurisdiction) scopeInput.jurisdiction = own(settings, 'jurisdiction');
  if (!hasTax && !hasJurisdiction && !hasCompany) scopeInput.jurisdiction = 'SI';
  if (hasOwn(settings, 'currency')) scopeInput.currency = own(settings, 'currency');
  if (hasOwn(settings, 'language')) scopeInput.language = own(settings, 'language');
  if (hasOwn(settings, 'companyId')) scopeInput.companyId = own(settings, 'companyId');
  if (hasOwn(settings, 'companyProfiles')) scopeInput.companyProfiles = own(settings, 'companyProfiles');
  const scope = resolveLegalScope(scopeInput);
  const jurisdiction = hasJurisdiction ? own(settings, 'jurisdiction') : (hasTax ? own(settings, 'taxJurisdiction') : scope.jurisdiction);
  if (!scope.supported || typeof jurisdiction !== 'string' || !registry.getJurisdiction(scope.taxJurisdiction).supported) {
    return closedContext(jurisdictionFailure(typeof jurisdiction === 'string' ? jurisdiction : scope.jurisdiction));
  }
  if (!hasOwn(settings, 'date')) return closedContext('Manjka datum uporabe pravila.');
  const date = own(settings, 'date');
  if (typeof date !== 'string' || !registry.isValidIsoDate(date)) return closedContext('Neveljaven datum.');

  const evaluated = consultEngine(kind, jurisdiction, date, settings);
  let topic = KIND_TOPICS.get(kind);
  if (kind === 'reduced_95' && typeof evaluated.ruleId === 'string' && byId.has(evaluated.ruleId)) {
    topic = byId.get(evaluated.ruleId).topic;
  }
  const resolved = registry.resolve({jurisdiction, topic, date});
  let primary = null;
  if (kind === 'reduced_95') {
    primary = typeof evaluated.ruleId === 'string' && byId.has(evaluated.ruleId) ? byId.get(evaluated.ruleId) : null;
  } else {
    primary = singleResolved(resolved);
  }
  const evidenceMissing = !!primary && own(settings, 'sourcesDir') === undefined && !collected.excerpts.has(primary.id);
  const canIssue = require('./release').current.matchesPin && issuanceAllowed(kind, resolved, evaluated) && !evidenceMissing;
  const citations = [];
  const sources = [];
  function pushRule(rule) {
    if (!rule || citations.some(item => item.ruleId === rule.id)) return;
    citations.push(citationRecord(rule, collected.excerpts));
    urlsOf(rule).forEach(url => {
      if (sources.indexOf(url) === -1) sources.push(url);
    });
  }
  if (kind !== 'cross_border' || (primary && primary.status === 'draft')) pushRule(primary);
  if (kind !== 'cross_border' && kind !== 'reduced_95' && evaluated && typeof evaluated.ruleId === 'string') {
    evaluated.ruleId.split(',').forEach(id => {
      if (byId.has(id)) pushRule(byId.get(id));
    });
  }
  if (canIssue) {
    const lead = citations[0];
    return deepFreeze({
      ok: true,
      canIssue: true,
      requiresReview: false,
      source: lead ? lead.source : null,
      sources,
      excerpt: lead ? lead.excerpt : '',
      citations,
      uncertainty: '',
      ruleVersion: RULE_VERSION
    });
  }
  const uncertainty = evidenceMissing && primary.status === 'approved' ? PATH_MISSING : explainFailure(kind, resolved, evaluated, primary);
  const lead = citations[0];
  return closedContext(uncertainty, {
    source: lead ? lead.source : null,
    sources,
    excerpt: lead ? lead.excerpt : '',
    citations
  });
}

module.exports = {
  RULE_VERSION,
  searchOfficialSources,
  legalContext
};
