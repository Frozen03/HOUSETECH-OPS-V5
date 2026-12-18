'use strict';

const OFFICIAL_HOSTS = new Set([
  'pisrs.si',
  'fu.gov.si',
  'www.fu.gov.si',
  'edavki.durs.si',
  'zzzs.si',
  'www.zzzs.si',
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
const ACTIVE_FIELDS = new Set(['status', 'currency', 'language', 'packs']);
const UNSUPPORTED_FIELDS = new Set(['status']);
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
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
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
      const currency = own(entry, 'currency');
      const language = own(entry, 'language');
      const packs = own(entry, 'packs');
      if (!isNonEmptyString(currency) || !/^[A-Z]{3}$/.test(currency)) {
        throw new TypeError(`invalid jurisdiction ${code} currency`);
      }
      if (!isNonEmptyString(language) || !/^[a-z]{2}$/.test(language)) {
        throw new TypeError(`invalid jurisdiction ${code} language`);
      }
      if (!Array.isArray(packs) || packs.length === 0) throw new TypeError(`invalid jurisdiction ${code} packs`);
      const packCopy = [];
      for (let p = 0; p < packs.length; p++) {
        if (!isNonEmptyString(packs[p])) throw new TypeError(`invalid jurisdiction ${code} packs`);
        packCopy.push(packs[p]);
      }
      loaded.set(code, deepFreeze({
        supported: true,
        code,
        currency,
        language,
        status: 'active',
        packs: packCopy
      }));
    } else if (status === 'unsupported') {
      for (let k = 0; k < entryKeys.length; k++) {
        if (!UNSUPPORTED_FIELDS.has(entryKeys[k])) throw new TypeError(`invalid jurisdiction ${code} field ${entryKeys[k]}`);
      }
      loaded.set(code, Object.freeze({supported: false, status: 'unsupported', code}));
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
  for (let i = 0; i < entries.length; i++) records.push(copyRecord(entries[i], i));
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

    let bestRank = 0;
    for (let i = 0; i < approved.length; i++) {
      const rank = PRIORITY_RANK.get(approved[i].priority) || 0;
      if (rank > bestRank) bestRank = rank;
    }
    const top = approved.filter(record => PRIORITY_RANK.get(record.priority) === bestRank);
    if (top.length >= 2) return closed(['conflict'], top.slice(), top.slice());
    const winner = top[0];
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

module.exports = {createRegistry};
