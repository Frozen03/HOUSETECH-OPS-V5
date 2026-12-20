'use strict';

const fs = require('fs');
const path = require('path');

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

const PRIORITY_RANK = new Map([
  ['EU', 3],
  ['NATIONAL', 2],
  ['COMPANY', 1]
]);

const RECORD_FIELDS = new Set([
  'id',
  'jurisdiction',
  'topic',
  'article',
  'summary',
  'sourceUrl',
  'guidanceUrl',
  'verifiedOn',
  'validFrom',
  'validUntil',
  'priority',
  'status',
  'clauseText'
]);

const POLICY_FIELDS = new Set(['version', 'fallback', 'tenantOverrides', 'jurisdictions']);
const ACTIVE_FIELDS = new Set([
  'status',
  'currency',
  'language',
  'packs',
  'code',
  'name',
  'defaultCurrency',
  'defaultLanguage',
  'packFile',
  'priority'
]);
const UNSUPPORTED_FIELDS = new Set([
  'status',
  'code',
  'name',
  'currency',
  'language',
  'defaultCurrency',
  'defaultLanguage',
  'packFile',
  'priority'
]);
const CLOSED_STATUSES = new Set(['unsupported', 'planned']);
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PACK_BYTES = 1024 * 1024;
const COMPANY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const PRIORITIES = new Set(['EU', 'NATIONAL', 'COMPANY']);
const STATUSES = new Set(['draft', 'approved', 'deprecated']);
const EU_MEMBERS = new Set(['SI']);
const TENANT_OVERRIDES = 'company policy only; never override statutory rules';

const UNSUPPORTED = Object.freeze({supported: false});

function hasOwn(value, key) {
  return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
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

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    if (BLOCKED_KEYS.has(names[i])) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function isPlain(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSafePackBasename(name) {
  if (typeof name !== 'string' || name.length < 6 || name.length > 80) return false;
  if (name !== name.trim() || !name.endsWith('.json')) return false;
  if (name.includes('\0') || name.includes('..') || name.includes('/') || name.includes('\\')) return false;
  if (path.basename(name) !== name) return false;
  if (path.isAbsolute(name) || path.win32.isAbsolute(name) || path.posix.isAbsolute(name)) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name);
}

function optionalText(entry, code, key, pattern) {
  if (!hasOwn(entry, key)) return undefined;
  const value = own(entry, key);
  if (typeof value !== 'string' || !pattern.test(value)) throw new TypeError(`invalid jurisdiction ${code} ${key}`);
  return value;
}

function optionalName(entry, code) {
  if (!hasOwn(entry, 'name')) return null;
  const value = own(entry, 'name');
  if (typeof value !== 'string' || value.length < 1 || value.length > 80 || value !== value.trim()) {
    throw new TypeError(`invalid jurisdiction ${code} name`);
  }
  return value;
}

function optionalPriority(entry, code) {
  if (!hasOwn(entry, 'priority')) return null;
  const value = own(entry, 'priority');
  if (!Number.isInteger(value) || value < 1 || value > 999) throw new TypeError(`invalid jurisdiction ${code} priority`);
  return value;
}

function assertDeclaredCode(entry, code) {
  if (!hasOwn(entry, 'code')) return;
  if (own(entry, 'code') !== code) throw new TypeError(`invalid jurisdiction ${code} code`);
}

function invalidRecord(index, field, detail) {
  throw new TypeError(`invalid record[${index}].${field}: ${detail}`);
}

function copyRecord(input, index) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError(`invalid record[${index}]: expected an object`);
  }
  const keys = Object.keys(input);
  for (let i = 0; i < keys.length; i++) {
    if (!RECORD_FIELDS.has(keys[i])) invalidRecord(index, keys[i], 'unknown field');
  }

  const id = own(input, 'id');
  const jurisdiction = own(input, 'jurisdiction');
  const topic = own(input, 'topic');
  const article = own(input, 'article');
  const summary = own(input, 'summary');
  const sourceUrl = own(input, 'sourceUrl');
  const verifiedOn = own(input, 'verifiedOn');
  const validFrom = own(input, 'validFrom');
  const priority = own(input, 'priority');
  const status = own(input, 'status');

  if (!isNonEmptyString(id)) invalidRecord(index, 'id', 'non-empty string required');
  if (!isNonEmptyString(jurisdiction) || !/^[A-Z]{2,8}$/.test(jurisdiction)) {
    invalidRecord(index, 'jurisdiction', 'non-empty uppercase code required');
  }
  if (!isNonEmptyString(topic)) invalidRecord(index, 'topic', 'non-empty string required');
  if (!isNonEmptyString(article)) invalidRecord(index, 'article', 'non-empty string required');
  if (!isNonEmptyString(summary)) invalidRecord(index, 'summary', 'non-empty string required');
  if (!isOfficialHttpsUrl(sourceUrl)) invalidRecord(index, 'sourceUrl', 'official https URL required');
  if (!isValidIsoDate(verifiedOn)) invalidRecord(index, 'verifiedOn', 'strict ISO date required');
  if (!isValidIsoDate(validFrom)) invalidRecord(index, 'validFrom', 'strict ISO date required');
  if (!PRIORITIES.has(priority)) invalidRecord(index, 'priority', 'EU, NATIONAL or COMPANY required');
  if (!STATUSES.has(status)) invalidRecord(index, 'status', 'draft, approved or deprecated required');

  const record = {
    id,
    jurisdiction,
    topic,
    article,
    summary,
    sourceUrl,
    verifiedOn,
    validFrom,
    priority,
    status
  };

  if (hasOwn(input, 'guidanceUrl')) {
    const guidanceUrl = own(input, 'guidanceUrl');
    if (!isOfficialHttpsUrl(guidanceUrl)) invalidRecord(index, 'guidanceUrl', 'official https URL required');
    record.guidanceUrl = guidanceUrl;
  }
  if (hasOwn(input, 'validUntil')) {
    const validUntil = own(input, 'validUntil');
    if (!isValidIsoDate(validUntil)) invalidRecord(index, 'validUntil', 'strict ISO date required');
    if (validUntil < validFrom) invalidRecord(index, 'validUntil', 'must be on or after validFrom');
    record.validUntil = validUntil;
  }
  if (hasOwn(input, 'clauseText')) {
    const clauseText = own(input, 'clauseText');
    if (typeof clauseText !== 'string') invalidRecord(index, 'clauseText', 'string required');
    record.clauseText = clauseText;
  }

  return deepFreeze(record);
}

function loadJurisdictions(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('invalid jurisdictions config');
  }
  const keys = Object.keys(config);
  for (let i = 0; i < keys.length; i++) {
    if (!POLICY_FIELDS.has(keys[i])) throw new TypeError(`invalid jurisdictions config field ${keys[i]}`);
  }
  if (!hasOwn(config, 'version') || !Number.isInteger(own(config, 'version')) || own(config, 'version') !== 1) {
    throw new TypeError('invalid jurisdictions version');
  }
  if (own(config, 'fallback') !== 'deny-unverified') throw new TypeError('invalid jurisdictions fallback');
  if (own(config, 'tenantOverrides') !== TENANT_OVERRIDES) throw new TypeError('invalid tenantOverrides');

  const table = own(config, 'jurisdictions');
  if (table === null || typeof table !== 'object' || Array.isArray(table)) {
    throw new TypeError('invalid jurisdictions table');
  }

  const loaded = new Map();
  const codes = Object.keys(table);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (!/^[A-Z]{2}$/.test(code)) throw new TypeError(`invalid jurisdiction code ${code}`);
    const entry = own(table, code);
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`invalid jurisdiction ${code}`);
    }
    const entryKeys = Object.keys(entry);
    const status = own(entry, 'status');
    if (status === 'active') {
      for (let k = 0; k < entryKeys.length; k++) {
        if (!ACTIVE_FIELDS.has(entryKeys[k])) throw new TypeError(`invalid jurisdiction ${code} field ${entryKeys[k]}`);
      }
      assertDeclaredCode(entry, code);
      const name = optionalName(entry, code);
      const priority = optionalPriority(entry, code);
      let currency = optionalText(entry, code, 'currency', /^[A-Z]{3}$/);
      let language = optionalText(entry, code, 'language', /^[a-z]{2}$/);
      let defaultCurrency = optionalText(entry, code, 'defaultCurrency', /^[A-Z]{3}$/);
      let defaultLanguage = optionalText(entry, code, 'defaultLanguage', /^[a-z]{2}$/);
      if (currency === undefined) currency = defaultCurrency;
      if (defaultCurrency === undefined) defaultCurrency = currency;
      if (language === undefined) language = defaultLanguage;
      if (defaultLanguage === undefined) defaultLanguage = language;
      if (!isNonEmptyString(currency) || currency !== defaultCurrency) throw new TypeError(`invalid jurisdiction ${code} currency`);
      if (!isNonEmptyString(language) || language !== defaultLanguage) throw new TypeError(`invalid jurisdiction ${code} language`);
      const packCopy = [];
      if (hasOwn(entry, 'packs')) {
        const packs = own(entry, 'packs');
        if (!Array.isArray(packs) || packs.length === 0) throw new TypeError(`invalid jurisdiction ${code} packs`);
        for (let p = 0; p < packs.length; p++) {
          if (!isSafePackBasename(packs[p])) throw new TypeError(`invalid jurisdiction ${code} packs`);
          packCopy.push(packs[p]);
        }
      }
      let packFile = null;
      if (hasOwn(entry, 'packFile')) {
        packFile = own(entry, 'packFile');
        if (!isSafePackBasename(packFile)) throw new TypeError(`invalid jurisdiction ${code} packFile`);
        if (packCopy.length > 0 && packCopy.indexOf(packFile) === -1) throw new TypeError(`invalid jurisdiction ${code} packFile`);
        if (packCopy.length === 0) packCopy.push(packFile);
      }
      if (packCopy.length === 0) throw new TypeError(`invalid jurisdiction ${code} packs`);
      if (packFile === null) packFile = packCopy[0];
      loaded.set(code, deepFreeze({
        supported: true,
        code,
        name,
        currency,
        language,
        defaultCurrency,
        defaultLanguage,
        status: 'active',
        packs: packCopy,
        packFile,
        priority: priority === null ? (code === 'SI' ? 1 : 1000) : priority
      }));
    } else if (CLOSED_STATUSES.has(status)) {
      for (let k = 0; k < entryKeys.length; k++) {
        if (!UNSUPPORTED_FIELDS.has(entryKeys[k])) throw new TypeError(`invalid jurisdiction ${code} field ${entryKeys[k]}`);
      }
      assertDeclaredCode(entry, code);
      const name = optionalName(entry, code);
      const priority = optionalPriority(entry, code);
      const defaultCurrency = optionalText(entry, code, 'defaultCurrency', /^[A-Z]{3}$/);
      const defaultLanguage = optionalText(entry, code, 'defaultLanguage', /^[a-z]{2}$/);
      const listedCurrency = optionalText(entry, code, 'currency', /^[A-Z]{3}$/);
      const listedLanguage = optionalText(entry, code, 'language', /^[a-z]{2}$/);
      if (defaultCurrency !== undefined && listedCurrency !== undefined && defaultCurrency !== listedCurrency) {
        throw new TypeError(`invalid jurisdiction ${code} currency`);
      }
      if (defaultLanguage !== undefined && listedLanguage !== undefined && defaultLanguage !== listedLanguage) {
        throw new TypeError(`invalid jurisdiction ${code} language`);
      }
      if (hasOwn(entry, 'packFile') && own(entry, 'packFile') !== null) {
        throw new TypeError(`invalid jurisdiction ${code} packFile`);
      }
      loaded.set(code, deepFreeze({
        supported: false,
        status,
        code,
        name,
        currency: null,
        language: null,
        defaultCurrency: defaultCurrency || listedCurrency || null,
        defaultLanguage: defaultLanguage || listedLanguage || null,
        packs: [],
        packFile: null,
        priority: priority === null ? 1000 : priority
      }));
    } else {
      throw new TypeError(`invalid jurisdiction ${code} status`);
    }
  }
  return loaded;
}

function closed(issues, records, conflicts) {
  return deepFreeze({
    ok: false,
    canIssue: false,
    requiresReview: true,
    records: records || [],
    conflicts: conflicts || [],
    issues
  });
}

function createRegistry(entries, jurisdictionsConfig) {
  if (!Array.isArray(entries)) throw new TypeError('entries must be an array');
  const jurisdictions = loadJurisdictions(jurisdictionsConfig);
  const records = [];
  const ids = new Set();
  for (const [i, entry] of entries.entries()) {
    const record = copyRecord(entry, i);
    if (ids.has(record.id)) invalidRecord(i, 'id', 'duplicate rule id');
    if ((record.priority === 'EU') !== (record.jurisdiction === 'EU'))
      invalidRecord(i, 'priority', 'EU priority requires EU jurisdiction');
    ids.add(record.id);
    records.push(record);
  }
  deepFreeze(records);

  function getJurisdiction(code) {
    if (typeof code !== 'string' || !jurisdictions.has(code)) return UNSUPPORTED;
    const meta = jurisdictions.get(code);
    if (meta.status !== 'active') return UNSUPPORTED;
    return meta;
  }

  function find(query) {
    if (query === null || typeof query !== 'object' || Array.isArray(query)) return [];
    const jurisdiction = own(query, 'jurisdiction');
    const topic = own(query, 'topic');
    const date = own(query, 'date');
    const approvedOnly = hasOwn(query, 'approvedOnly') ? own(query, 'approvedOnly') : true;
    if (approvedOnly !== true && approvedOnly !== false) return [];
    if (!isValidIsoDate(date)) return [];
    if (!getJurisdiction(jurisdiction).supported) return [];
    if (!isNonEmptyString(topic)) return [];

    const allowed = new Set([jurisdiction]);
    if (EU_MEMBERS.has(jurisdiction)) allowed.add('EU');
    const matches = [];
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (!allowed.has(record.jurisdiction)) continue;
      if (record.topic !== topic) continue;
      if (date < record.validFrom) continue;
      if (typeof record.validUntil === 'string' && date > record.validUntil) continue;
      if (approvedOnly === true && record.status !== 'approved') continue;
      matches.push(record);
    }
    return matches;
  }

  function resolve(query) {
    if (query === null || typeof query !== 'object' || Array.isArray(query)) {
      return closed(['invalid-query']);
    }
    const jurisdiction = own(query, 'jurisdiction');
    const topic = own(query, 'topic');
    const date = own(query, 'date');
    if (!isValidIsoDate(date)) return closed(['invalid-date']);
    if (!getJurisdiction(jurisdiction).supported) return closed(['unsupported-jurisdiction']);
    if (!isNonEmptyString(topic)) return closed(['invalid-topic']);
    if (hasOwn(query, 'ruleId')) {
      const ruleId = own(query, 'ruleId');
      if (!isNonEmptyString(ruleId)) return closed(['invalid-rule-id']);
    }

    const inForce = find({jurisdiction, topic, date, approvedOnly: false});
    const scoped = hasOwn(query, 'ruleId')
      ? inForce.filter(record => record.id === own(query, 'ruleId'))
      : inForce;
    const approved = scoped.filter(record => record.status === 'approved');
    if (approved.length === 0) {
      const unapproved = scoped.filter(record => record.status === 'draft' || record.status === 'deprecated');
      if (unapproved.length > 0) return closed(['unapproved-rule'], unapproved.slice());
      return closed(['missing-approved-rule']);
    }

    // A caller can require a particular winner, never suppress its competitors.
    const candidates = inForce.filter(record => record.status === 'approved');
    let bestRank = 0;
    for (let i = 0; i < candidates.length; i++) {
      const rank = PRIORITY_RANK.get(candidates[i].priority) || 0;
      if (rank > bestRank) bestRank = rank;
    }
    const top = candidates.filter(record => PRIORITY_RANK.get(record.priority) === bestRank);
    if (top.length >= 2) return closed(['conflict'], top.slice(), top.slice());
    const winner = top[0];
    if (hasOwn(query, 'ruleId') && winner.id !== own(query, 'ruleId'))
      return closed(['priority-mismatch'], [winner]);
    if (winner.priority === 'COMPANY') return closed(['company-cannot-issue'], [winner]);
    return deepFreeze({
      ok: true,
      canIssue: true,
      requiresReview: false,
      records: [winner],
      conflicts: [],
      issues: []
    });
  }

  function resolveJurisdiction(code) {
    const meta = getJurisdiction(code);
    if (meta && meta.supported === true) return meta;
    return deepFreeze({supported: false, code: typeof code === 'string' ? code : null});
  }

  function activeRules(query) {
    if (query === null || typeof query !== 'object' || Array.isArray(query)) return [];
    const date = own(query, 'date');
    const jurisdiction = own(query, 'jurisdiction');
    if (!isValidIsoDate(date)) return [];
    if (!getJurisdiction(jurisdiction).supported) return [];
    if (!hasOwn(query, 'topic')) {
      const allowed = new Set([jurisdiction]);
      if (EU_MEMBERS.has(jurisdiction)) allowed.add('EU');
      const matches = [];
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (!allowed.has(record.jurisdiction)) continue;
        if (date < record.validFrom) continue;
        if (typeof record.validUntil === 'string' && date > record.validUntil) continue;
        if (record.status !== 'approved') continue;
        matches.push(record);
      }
      return matches;
    }
    return find({jurisdiction, topic: own(query, 'topic'), date, approvedOnly: true});
  }

  return Object.freeze({
    find,
    resolve,
    getJurisdiction,
    resolveJurisdiction,
    activeRules,
    isValidIsoDate
  });
}

const jurisdictionsFile = require('./jurisdictions.json');
const FILE_JURISDICTIONS = loadJurisdictions(jurisdictionsFile);
const packCache = new Map();
const EMPTY_RULES = Object.freeze([]);

function failPack(jurisdiction, reason) {
  const code = typeof jurisdiction === 'string' && jurisdiction.length > 0 && jurisdiction.length <= 16 ? jurisdiction : null;
  return deepFreeze({
    ok: false,
    supported: false,
    jurisdiction: code,
    pack: null,
    rules: EMPTY_RULES,
    canIssue: false,
    requiresReview: true,
    reason: reason || 'unsupported-jurisdiction'
  });
}

function readPackFile(packFile) {
  if (!isSafePackBasename(packFile)) return {ok: false, reason: 'unsafe-pack-file'};
  let root;
  try {
    root = fs.realpathSync(__dirname);
  } catch {
    return {ok: false, reason: 'unsafe-pack-file'};
  }
  const candidate = path.resolve(root, packFile);
  if (path.basename(candidate) !== packFile) return {ok: false, reason: 'unsafe-pack-file'};
  let listed;
  try {
    listed = fs.lstatSync(candidate);
  } catch {
    return {ok: false, reason: 'missing-pack'};
  }
  if (!listed.isFile() && !listed.isSymbolicLink()) return {ok: false, reason: 'unsafe-pack-file'};
  let real;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    return {ok: false, reason: 'unsafe-pack-file'};
  }
  const relative = path.relative(root, real);
  if (relative !== packFile || relative.includes('..') || relative.includes('/') || relative.includes('\\') || path.isAbsolute(relative)) {
    return {ok: false, reason: 'unsafe-pack-file'};
  }
  let realStat;
  try {
    realStat = fs.statSync(real);
  } catch {
    return {ok: false, reason: 'unsafe-pack-file'};
  }
  if (!realStat.isFile() || realStat.size > MAX_PACK_BYTES) return {ok: false, reason: 'unsafe-pack-file'};
  let text;
  try {
    text = fs.readFileSync(real, 'utf8');
  } catch {
    return {ok: false, reason: 'missing-pack'};
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {ok: false, reason: 'invalid-pack'};
  }
  if (!Array.isArray(parsed)) return {ok: false, reason: 'invalid-pack'};
  return {ok: true, pack: deepFreeze(parsed)};
}

function loadPackFile(packFile) {
  const read = readPackFile(packFile);
  if (!read.ok) return failPack(null, read.reason === 'unsafe-pack-file' ? 'unsafe-pack-file' : 'unsupported-jurisdiction');
  return deepFreeze({
    ok: true,
    supported: true,
    jurisdiction: null,
    pack: read.pack,
    rules: read.pack,
    canIssue: true,
    requiresReview: false,
    reason: null
  });
}

function loadDeclaredPack(meta) {
  if (!isPlain(meta) || !Object.hasOwn(meta, 'status') || meta.status !== 'active' || meta.supported !== true) {
    const code = isPlain(meta) && Object.hasOwn(meta, 'code') && typeof meta.code === 'string' ? meta.code : null;
    return failPack(code, 'unsupported-jurisdiction');
  }
  const packFile = Object.hasOwn(meta, 'packFile') ? meta.packFile : null;
  const declared=FILE_JURISDICTIONS.get(meta.code);
  if (!declared?.supported || declared.status!=='active' || declared.packFile!==packFile || typeof packFile !== 'string')
    return failPack(meta.code,'unsupported-jurisdiction');
  const read = readPackFile(packFile);
  if (!read.ok || !read.pack.length || read.pack.some(row=>row?.jurisdiction!==meta.code&&row?.jurisdiction!=='EU'))
    return failPack(meta.code,'unsupported-jurisdiction');
  try{createRegistry(read.pack,jurisdictionsFile);}catch{return failPack(meta.code,'invalid-pack');}
  return deepFreeze({
    ok: true,
    supported: true,
    jurisdiction: meta.code,
    pack: read.pack,
    rules: read.pack,
    canIssue: true,
    requiresReview: false,
    reason: null,
    packFile
  });
}

function loadPackForJurisdiction(code) {
  const normalized = typeof code === 'string' ? code : '';
  const known = /^[A-Z]{2}$/.test(normalized) && FILE_JURISDICTIONS.has(normalized);
  if (known && packCache.has(normalized)) return packCache.get(normalized);
  let result;
  if (!known) {
    result = failPack(normalized || null, 'unsupported-jurisdiction');
  } else {
    const meta = FILE_JURISDICTIONS.get(normalized);
    if (!meta || meta.status !== 'active' || meta.supported !== true || typeof meta.packFile !== 'string') {
      result = failPack(normalized, 'unsupported-jurisdiction');
    } else {
      const loaded = loadDeclaredPack(meta);
      result = loaded.ok === true ? loaded : failPack(normalized, 'unsupported-jurisdiction');
    }
    packCache.set(normalized, result);
  }
  return result;
}

function listJurisdictions() {
  const rows = [];
  for (const meta of FILE_JURISDICTIONS.values()) rows.push(meta);
  rows.sort((left, right) => {
    const leftPriority = Number.isInteger(left.priority) ? left.priority : 1000;
    const rightPriority = Number.isInteger(right.priority) ? right.priority : 1000;
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    if (left.code < right.code) return -1;
    if (left.code > right.code) return 1;
    return 0;
  });
  return deepFreeze(rows);
}

function readPresent(source, key) {
  if (typeof key !== 'string' || BLOCKED_KEYS.has(key)) return {present: false};
  if (source instanceof Map) {
    if (!source.has(key)) return {present: false};
    return {present: true, value: source.get(key)};
  }
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return {present: false};
  if (!Object.hasOwn(source, key)) return {present: false};
  return {present: true, value: source[key]};
}

function cleanCode(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 8) return null;
  if (!/^[A-Za-z0-9]+$/.test(value)) return null;
  return value;
}

function lookupProfile(profiles, companyId) {
  if (typeof companyId !== 'string' || !COMPANY_ID.test(companyId) || BLOCKED_KEYS.has(companyId)) return null;
  const found = readPresent(profiles, companyId);
  if (!found.present || found.value === null || typeof found.value !== 'object' || Array.isArray(found.value)) return null;
  return found.value;
}

function chooseCode(primary, secondary) {
  if (primary.present && secondary.present && primary.value !== secondary.value) return {conflict: true, code: null};
  if (primary.present) return {conflict: false, code: cleanCode(primary.value)};
  if (secondary.present) return {conflict: false, code: cleanCode(secondary.value)};
  return {conflict: false, code: undefined};
}

function resolveLegalScope(input) {
  const source = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const companyField = readPresent(source, 'companyId');
  const companyId = companyField.present && typeof companyField.value === 'string' && COMPANY_ID.test(companyField.value)
    ? companyField.value
    : null;
  const profile = lookupProfile(readPresent(source, 'companyProfiles').present ? readPresent(source, 'companyProfiles').value : undefined, companyId);
  const taxChoice = chooseCode(readPresent(source, 'taxJurisdiction'), readPresent(source, 'jurisdiction'));
  const deployment=require('./company').current;
  const profilesField=readPresent(source,'companyProfiles');
  const profileChoice=profile?chooseCode(readPresent(profile,'taxJurisdiction'),readPresent(profile,'jurisdiction')):null;
  const hasProfileMap=profilesField.present && profilesField.value!==undefined;
  const invalidCompany=companyField.present&&companyField.value!==undefined&&(!companyId||BLOCKED_KEYS.has(companyId));
  const conflict=invalidCompany || hasProfileMap&&!profile || profileChoice?.conflict ||
    (profileChoice && (profileChoice.code==null || taxChoice.code!==undefined&&taxChoice.code!==profileChoice.code)) ||
    (deployment && (companyId!==null&&companyId!==deployment.companyId ||
      taxChoice.code!==undefined&&taxChoice.code!==deployment.taxJurisdiction ||
      profileChoice&&profileChoice.code!==deployment.taxJurisdiction));
  let chosen=taxChoice.code===undefined&&profileChoice?profileChoice:taxChoice;
  if(deployment&&chosen.code===undefined)chosen={code:deployment.taxJurisdiction,conflict:false};
  if(conflict)chosen={code:null,conflict:true};
  const code = chosen.conflict ? null : (chosen.code === undefined ? null : chosen.code);
  const meta = code && FILE_JURISDICTIONS.has(code) ? FILE_JURISDICTIONS.get(code) : null;
  let supported = !chosen.conflict && meta !== null && meta.supported === true && meta.status === 'active';
  const currencyField = readPresent(source, 'currency');
  const profileCurrency = !currencyField.present && profile ? readPresent(profile, 'currency') : {present: false};
  const currencySource = currencyField.present ? currencyField : profileCurrency;
  const currencyProvided = currencySource.present === true;
  let currency = null;
  if (!currencyProvided) {
    currency = deployment?.currency??meta?.defaultCurrency??null;
  } else if (typeof currencySource.value === 'string' && /^[A-Z]{3}$/.test(currencySource.value)) {
    currency = currencySource.value;
  }
  const nativeCurrency = meta && typeof meta.defaultCurrency === 'string' ? meta.defaultCurrency : null;
  const currencyBlocked = currencyProvided && currency !== nativeCurrency ||
    (profile&&readPresent(profile,'currency').present&&profile.currency!==nativeCurrency) ||
    !!(deployment&&deployment.currency!==nativeCurrency);
  const languageField = readPresent(source, 'language');
  const profileLanguage = !languageField.present && profile ? readPresent(profile, 'language') : {present: false};
  const languageSource = languageField.present ? languageField : profileLanguage;
  const languageProvided = languageSource.present === true;
  let language = null;
  if (!languageProvided) {
    language = deployment?.language??meta?.defaultLanguage??null;
  } else if (typeof languageSource.value === 'string' && /^[a-z]{2}$/.test(languageSource.value)) {
    language = languageSource.value;
  }
  let pack = null;
  let rules = EMPTY_RULES;
  let packFile = null;
  if (supported) {
    const loaded = loadPackForJurisdiction(code);
    if (!loaded.ok || !Array.isArray(loaded.rules) || loaded.rules.length === 0) {
      supported = false;
      pack = null;
      rules = EMPTY_RULES;
    } else {
      pack = loaded.pack;
      rules = loaded.rules;
      packFile = meta.packFile;
    }
  }
  const blockers = [];
  if (!supported) blockers.push('unsupported-jurisdiction');
  if (currencyBlocked && supported) blockers.push('non-eur-currency-unverified');
  if(languageProvided&&language===null)blockers.push('invalid-language');
  const ok = supported && !currencyBlocked && blockers.length===0;
  return deepFreeze({
    ok,
    supported,
    companyId:deployment?.companyId??companyId,
    jurisdiction: code,
    taxJurisdiction: code,
    currency,
    language,
    currencyProvided,
    languageProvided,
    companyProvided: companyField.present === true,
    defaultCurrency: meta && typeof meta.defaultCurrency === 'string' ? meta.defaultCurrency : null,
    defaultLanguage: meta && typeof meta.defaultLanguage === 'string' ? meta.defaultLanguage : null,
    packFile,
    pack,
    rules,
    canIssue: ok,
    requiresReview: !ok,
    reason: blockers[0]||null,
    blockers
  });
}

module.exports = {
  createRegistry,
  loadPackForJurisdiction,
  loadPackFile,
  loadDeclaredPack,
  resolveLegalScope,
  listJurisdictions,
  isSafePackBasename
};
