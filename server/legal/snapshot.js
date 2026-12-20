'use strict';

// Immutable legal snapshots and a read-only view of the Git-approved rule pack.
// Rule approval is Git-only (Owner/CEO with 2FA). This module never writes files,
// never calls the network, and never activates or mutates a rule.

const crypto = require('node:crypto');
const {RULE_VERSION} = require('./engine');
const {loadPackForJurisdiction, listJurisdictions} = require('./registry');
const siLoaded = loadPackForJurisdiction('SI');
if (!siLoaded.ok || !Array.isArray(siLoaded.rules)) throw new Error('SI jurisdiction pack is not available');
const siPack = siLoaded.rules;

const PACK_FILE = 'si-2026.json';
const PACK_VERSION = RULE_VERSION;
const SCHEMA_VERSION = 1;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const COMPLIANCE_READ_ROLES = new Set(['Owner', 'CEO', 'vodja', 'racunovodja', 'računovodja', 'finance']);
const SNAPSHOT_KEYS = ['schemaVersion', 'payload', 'sha256', 'packVersion', 'packSha256', 'ruleIds', 'capturedAt'];
const HEX64 = /^[0-9a-f]{64}$/;
const COMPANY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;
const LANGUAGE_CODE = /^[a-z]{2}$/;
const RULE_FIELDS = [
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
];
const TOTAL_FIELDS = ['netCents', 'vatCents', 'grossCents', 'informativeVatCents'];

const packById = new Map();
for (let i = 0; i < siPack.length; i++) {
  const entry = siPack[i];
  if (entry && typeof entry === 'object' && typeof entry.id === 'string') packById.set(entry.id, entry);
}

function isBlockedKey(key) {
  return typeof key === 'string' && BLOCKED_KEYS.has(key);
}

function isPlain(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(value, key) {
  return isPlain(value) && !isBlockedKey(key) && Object.hasOwn(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function blockedError(key) {
  const error = new TypeError('blocked key');
  error.code = 'BLOCKED_KEY';
  error.key = key;
  return error;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    if (isBlockedKey(names[i])) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.hasOwn(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

const {canonicalJson,sha256Hex}=require('./canonical');
const release=require('./release');
const PACK_SHA256 = sha256Hex(canonicalJson(siPack));

function failure(reason, errors) {
  const list = [];
  if (Array.isArray(errors)) {
    for (let i = 0; i < errors.length; i++) list.push(String(errors[i]));
  } else if (errors !== undefined && errors !== null) list.push(String(errors));
  return deepFreeze({ok: false, valid: false, reason, errors: list});
}

function stringList(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TypeError('ruleIds');
  const seen = new Set();
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'string' || item.length === 0 || item !== item.trim()) throw new TypeError('ruleId');
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  out.sort(compareText);
  return out;
}

function copyRule(entry) {
  if (!isPlain(entry) || typeof entry.id !== 'string' || entry.id.length === 0) return null;
  const copy = {};
  for (let i = 0; i < RULE_FIELDS.length; i++) {
    const key = RULE_FIELDS[i];
    if (!Object.hasOwn(entry, key)) continue;
    const field = entry[key];
    if (typeof field !== 'string') throw new TypeError('rule field');
    copy[key] = field;
  }
  return copy;
}

function rulesFor(ids, clauses) {
  const clauseById = new Map();
  if (Array.isArray(clauses)) {
    for (let i = 0; i < clauses.length; i++) {
      const clause = clauses[i];
      const id = isPlain(clause) && typeof clause.ruleId === 'string' ? clause.ruleId : '';
      if (id && !clauseById.has(id)) clauseById.set(id, clause);
    }
  }
  const rules = [];
  for (let i = 0; i < ids.length; i++) {
    const packed = copyRule(packById.get(ids[i]));
    if (packed) {
      rules.push(packed);
      continue;
    }
    const clause = clauseById.get(ids[i]);
    if (!isPlain(clause)) continue;
    const fallback = {id: ids[i]};
    if (typeof clause.article === 'string') fallback.article = clause.article;
    if (typeof clause.clauseText === 'string') fallback.clauseText = clause.clauseText;
    if (typeof clause.sourceUrl === 'string') fallback.sourceUrl = clause.sourceUrl;
    if (typeof clause.status === 'string') fallback.status = clause.status;
    rules.push(fallback);
  }
  return rules;
}

function clauseCopies(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TypeError('legalClauses');
  const copies = [];
  for (let i = 0; i < value.length; i++) {
    const clause = value[i];
    if (!isPlain(clause)) throw new TypeError('legalClause');
    const copy = {};
    const keys = Object.keys(clause).sort(compareText);
    for (let k = 0; k < keys.length; k++) {
      if (isBlockedKey(keys[k])) throw blockedError(keys[k]);
      const field = clause[keys[k]];
      if (typeof field !== 'string') throw new TypeError('legalClause field');
      copy[keys[k]] = field;
    }
    if (typeof copy.ruleId !== 'string' || copy.ruleId.length === 0) throw new TypeError('legalClause ruleId');
    copies.push(copy);
  }
  copies.sort((left, right) => compareText(left.ruleId, right.ruleId) || compareText(left.article || '', right.article || ''));
  return copies;
}

function totalsCopy(value) {
  const totals = {};
  for (let i = 0; i < TOTAL_FIELDS.length; i++) {
    const key = TOTAL_FIELDS[i];
    const field = hasOwn(value, key) ? value[key] : 0;
    if (typeof field !== 'number' || !Number.isSafeInteger(field)) throw new TypeError('totals');
    totals[key] = field;
  }
  return totals;
}

function nullableString(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new TypeError(name);
  return value;
}

function capturedAtOf(meta, source) {
  const chosen = hasOwn(meta, 'capturedAt') ? meta.capturedAt : (hasOwn(source, 'capturedAt') ? source.capturedAt : null);
  if (chosen === null || chosen === undefined) return new Date().toISOString();
  if (typeof chosen !== 'string' || chosen.length < 10 || chosen.length > 40 || /[\u0000-\u001F]/.test(chosen)) {
    throw new TypeError('capturedAt');
  }
  return chosen;
}

function picked(meta, source, key) {
  if (hasOwn(meta, key)) return meta[key];
  if (hasOwn(source, key)) return source[key];
  return undefined;
}

function createSnapshot(context, meta) {
  const source = isPlain(context) ? context : {};
  const info = isPlain(meta) ? meta : {};
  const capturedAt = capturedAtOf(info, source);
  const packVersion = nullableString(picked(info, source, 'packVersion') === undefined ? PACK_VERSION : picked(info, source, 'packVersion'), 'packVersion');
  const packSha = picked(info, source, 'packSha256') === undefined ? PACK_SHA256 : picked(info, source, 'packSha256');
  if (typeof packSha !== 'string' || !HEX64.test(packSha)) throw new TypeError('packSha256');
  const clauses = clauseCopies(picked(info, source, 'legalClauses'));
  const explicitIds = picked(info, source, 'ruleIds');
  const ruleIds = explicitIds === undefined
    ? stringList(clauses.map(clause => clause.ruleId))
    : stringList(explicitIds);
  const rules = rulesFor(ruleIds, clauses);
  const payloadObject = {
    schemaVersion: SCHEMA_VERSION,
    capturedAt,
    jurisdiction: nullableString(picked(info, source, 'jurisdiction'), 'jurisdiction'),
    date: nullableString(picked(info, source, 'date'), 'date'),
    packVersion,
    packSha256: packSha,
    ruleIds,
    rules,
    legalText: typeof picked(info, source, 'legalText') === 'string' ? picked(info, source, 'legalText') : '',
    legalClauses: clauses,
    totals: totalsCopy(picked(info, source, 'totals')),
    documentKind: nullableString(picked(info, source, 'documentKind'), 'documentKind')
  };
  if (source.decisionTable) {
    const table=source.decisionTable;
    payloadObject.decisionTable=table;
    payloadObject.decisionSha256=sha256Hex(canonicalJson(table));
    payloadObject.releaseSha256=release.current.sha256;
    payloadObject.documentSha256=source.documentSha256;
    payloadObject.taxPoint=source.taxPoint;
    payloadObject.totalsByRate=source.totalsByRate;
  }
  if (typeof payloadObject.legalText !== 'string') throw new TypeError('legalText');
  const companyId = scopeString(info, source, 'companyId', COMPANY_ID);
  const currency = scopeString(info, source, 'currency', CURRENCY_CODE);
  const language = scopeString(info, source, 'language', LANGUAGE_CODE);
  if (companyId !== undefined) payloadObject.companyId = companyId;
  if (currency !== undefined) payloadObject.currency = currency;
  if (language !== undefined) payloadObject.language = language;
  const payload = canonicalJson(payloadObject);
  if (canonicalJson(JSON.parse(payload)) !== payload) throw new TypeError('canonical');
  return deepFreeze({
    schemaVersion: SCHEMA_VERSION,
    payload,
    sha256: sha256Hex(payload),
    packVersion,
    packSha256: packSha,
    ruleIds,
    capturedAt
  });
}

function snapshot(context, meta) {
  return createSnapshot(context, meta);
}

function sameIds(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (typeof left[i] !== 'string' || left[i] !== right[i]) return false;
  }
  return true;
}

function verifySnapshot(record) {
  try {
    if (!isPlain(record)) return failure('malformed-record', ['record']);
    const keys = Object.keys(record);
    for (let i = 0; i < keys.length; i++) {
      if (isBlockedKey(keys[i]) || !Object.hasOwn(record, keys[i])) return failure('blocked-key', [keys[i]]);
    }
    const extras = keys.filter(key => !SNAPSHOT_KEYS.includes(key)).sort(compareText);
    if (extras.length > 0) return failure('extra-field', extras);
    const missing = SNAPSHOT_KEYS.filter(key => !Object.hasOwn(record, key));
    if (missing.length > 0) return failure('missing-field', missing);
    if (record.schemaVersion !== SCHEMA_VERSION) return failure('schema-version', ['schemaVersion']);
    if (typeof record.payload !== 'string') return failure('payload-type', ['payload']);
    if (typeof record.sha256 !== 'string' || !HEX64.test(record.sha256)) return failure('sha256', ['sha256']);
    if (typeof record.capturedAt !== 'string' || record.capturedAt.length === 0 || record.capturedAt.length > 40) {
      return failure('captured-at', ['capturedAt']);
    }
    if (!(typeof record.packVersion === 'string' || record.packVersion === null)) return failure('pack-version', ['packVersion']);
    if (typeof record.packSha256 !== 'string' || !HEX64.test(record.packSha256)) return failure('pack-sha256', ['packSha256']);
    if (!Array.isArray(record.ruleIds) || record.ruleIds.some(id => typeof id !== 'string')) return failure('rule-ids', ['ruleIds']);
    let parsed;
    try {
      parsed = JSON.parse(record.payload);
    } catch {
      return failure('malformed-json', ['payload']);
    }
    if (!isPlain(parsed)) return failure('malformed-json', ['payload']);
    let canonical;
    try {
      canonical = canonicalJson(parsed);
    } catch (error) {
      if (error && error.code === 'BLOCKED_KEY') return failure('blocked-key', [error.key || 'payload']);
      return failure('not-canonical', ['payload']);
    }
    if (record.payload !== canonical) return failure('not-canonical', ['payload']);
    const digest = sha256Hex(canonical);
    const actual = Buffer.from(digest, 'hex');
    const given = Buffer.from(record.sha256, 'hex');
    if (given.length !== actual.length || !crypto.timingSafeEqual(given, actual)) return failure('sha256-mismatch', ['sha256']);
    const errors = [];
    if (hasOwn(parsed,'decisionTable')) {
      if (sha256Hex(canonicalJson(parsed.decisionTable))!==parsed.decisionSha256) errors.push('decisionSha256');
      if (!HEX64.test(parsed.releaseSha256)||!HEX64.test(parsed.documentSha256)) errors.push('release');
      if (!Array.isArray(parsed.totalsByRate) || parsed.totalsByRate.some(row=>!isPlain(row)||!Number.isSafeInteger(row.rateBps))) errors.push('totalsByRate');
      else if (parsed.totalsByRate.length) for (const key of TOTAL_FIELDS) {
        if (parsed.totalsByRate.reduce((sum,row)=>sum+row[key],0)!==parsed.totals[key]) errors.push(key);
      }
    }
    if (parsed.schemaVersion !== record.schemaVersion) errors.push('schemaVersion');
    if (parsed.capturedAt !== record.capturedAt) errors.push('capturedAt');
    if (parsed.packVersion !== record.packVersion) errors.push('packVersion');
    if (parsed.packSha256 !== record.packSha256) errors.push('packSha256');
    if (!sameIds(parsed.ruleIds, record.ruleIds)) errors.push('ruleIds');
    if (errors.length > 0) return failure('metadata-mismatch', errors);
    const snapshotBody = JSON.parse(canonical);
    return deepFreeze({
      ok: true,
      valid: true,
      sha256: digest,
      snapshot: deepFreeze(snapshotBody)
    });
  } catch {
    return failure('verification-failed', ['unhandled']);
  }
}

function verify(record) {
  return verifySnapshot(record);
}

function scopeString(meta, source, key, pattern) {
  const candidates = [meta, source];
  for (let i = 0; i < candidates.length; i++) {
    const value = own(candidates[i], key);
    if (typeof value === 'string' && pattern.test(value)) return value;
  }
  return undefined;
}

function preferScope(meta, doc, check, key, pattern) {
  const ordered = [meta, check, doc];
  for (let i = 0; i < ordered.length; i++) {
    if (!isPlain(ordered[i]) || !hasOwn(ordered[i], key)) continue;
    const value = ordered[i][key];
    if (typeof value === 'string' && pattern.test(value)) return value;
  }
  return undefined;
}

// The binding excludes mutable collection status, payment of ordinary invoices and archive destinations.
function documentDigest(document) {
  const keys=['id','no','type','date','customer','items','taxProfile','context','totals','settingsSnapshot',
    'proformaPayment','paymentReference','reference','sklic','upnReference','referenceDocId','originalDocNumber','serviceDate','serviceRange','dueDate','advanceDocIds',
    'companyId','currency','language','taxJurisdiction','jurisdiction','payMethod','ddvClause'];
  if(document.type==='advance')keys.push('paidDate');
  const selected=Object.fromEntries(keys.filter(k=>hasOwn(document,k)&&document[k]!==undefined).map(k=>[k,document[k]]));
  return sha256Hex(canonicalJson(JSON.parse(JSON.stringify(selected))));
}

function verifyDocumentSnapshot(document) {
  const result=verifySnapshot(own(document,'legalSnapshot'));
  if (!result.valid||!result.snapshot.documentSha256) return result;
  try {
    if (result.snapshot.documentSha256===documentDigest(document)) return result;
  } catch {}
  return failure('document-mismatch',['documentSha256']);
}

function createDocumentSnapshot(doc, checkResult, meta) {
  const check = isPlain(checkResult) ? checkResult : {};
  const info = isPlain(meta) ? meta : {};
  const document = isPlain(doc) ? doc : {};
  const clauses = Array.isArray(check.legalClauses) ? check.legalClauses : [];
  const context = {
    jurisdiction: typeof check.jurisdiction === 'string' ? check.jurisdiction : null,
    date: typeof check.date === 'string' ? check.date : null,
    documentKind: typeof check.documentKind === 'string' ? check.documentKind : null,
    packVersion: PACK_VERSION,
    packSha256: PACK_SHA256,
    decisionTable: release.table,
    documentSha256: documentDigest(document),
    taxPoint: check.documentKind==='advance'?document.paidDate||check.date||null:check.date||null,
    totalsByRate: Array.isArray(check.totalsByRate)?check.totalsByRate:[],
    legalText: typeof check.legalText === 'string' ? check.legalText : '',
    legalClauses: clauses,
    totals: hasOwn(check, 'totals') ? check.totals : undefined
  };
  const companyId = preferScope(info, document, check, 'companyId', COMPANY_ID);
  const currency = preferScope(info, document, check, 'currency', CURRENCY_CODE);
  const language = preferScope(info, document, check, 'language', LANGUAGE_CODE);
  if (companyId !== undefined) context.companyId = companyId;
  if (currency !== undefined) context.currency = currency;
  if (language !== undefined) context.language = language;
  return createSnapshot(context, info);
}

function packRules(pack) {
  if (Array.isArray(pack)) return pack;
  if (isPlain(pack) && Array.isArray(pack.rules)) return pack.rules;
  if (isPlain(pack) && Array.isArray(pack.entries)) return pack.entries;
  return null;
}

function packVersionOf(pack, sha) {
  if (isPlain(pack)) {
    const explicit = hasOwn(pack, 'version') ? pack.version : (hasOwn(pack, 'packVersion') ? pack.packVersion : undefined);
    if (typeof explicit === 'string' && explicit.length > 0) return explicit;
  }
  return sha === PACK_SHA256 ? PACK_VERSION : null;
}

function comparableRule(entry) {
  const copy = copyRule(entry);
  if (!copy) return null;
  const blocked = [];
  const keys = Object.keys(entry);
  for (let i = 0; i < keys.length; i++) {
    if (isBlockedKey(keys[i]) && Object.hasOwn(entry, keys[i])) blocked.push(keys[i]);
  }
  if (blocked.length > 0) copy.blockedKeys = blocked.sort(compareText).join(',');
  return copy;
}

function indexRules(rules) {
  const byId = new Map();
  const order = [];
  for (let i = 0; i < rules.length; i++) {
    const rule = comparableRule(rules[i]);
    if (!rule || byId.has(rule.id)) continue;
    byId.set(rule.id, rule);
    order.push(rule.id);
  }
  order.sort(compareText);
  return {byId, order};
}

function fieldDiff(before, after) {
  const names = new Set(Object.keys(before).concat(Object.keys(after)));
  const fields = [];
  const sorted = Array.from(names).sort(compareText);
  for (let i = 0; i < sorted.length; i++) {
    const field = sorted[i];
    const left = Object.hasOwn(before, field) ? before[field] : null;
    const right = Object.hasOwn(after, field) ? after[field] : null;
    if (left === right) continue;
    fields.push({field, before: left, after: right});
  }
  return fields;
}

function diffRulePacks(beforePack, afterPack) {
  try {
    const beforeRules = packRules(beforePack);
    const afterRules = packRules(afterPack);
    if (!beforeRules || !afterRules) {
      return deepFreeze({
        beforeVersion: null,
        afterVersion: null,
        beforeSha256: null,
        afterSha256: null,
        added: [],
        removed: [],
        changed: [],
        unchangedCount: 0,
        hasChanges: false
      });
    }
    const beforeSha256 = sha256Hex(canonicalJson(beforeRules.map(rule => comparableRule(rule)).filter(Boolean)));
    const afterSha256 = sha256Hex(canonicalJson(afterRules.map(rule => comparableRule(rule)).filter(Boolean)));
    const beforeIndex = indexRules(beforeRules);
    const afterIndex = indexRules(afterRules);
    const added = [];
    const removed = [];
    const changed = [];
    let unchangedCount = 0;
    const ids = new Set(beforeIndex.order.concat(afterIndex.order));
    const sortedIds = Array.from(ids).sort(compareText);
    for (let i = 0; i < sortedIds.length; i++) {
      const id = sortedIds[i];
      const left = beforeIndex.byId.get(id);
      const right = afterIndex.byId.get(id);
      if (left && !right) removed.push({id, rule: left});
      else if (!left && right) added.push({id, rule: right});
      else {
        const fields = fieldDiff(left, right);
        if (fields.length === 0) unchangedCount += 1;
        else changed.push({id, fields});
      }
    }
    return deepFreeze({
      beforeVersion: packVersionOf(beforePack, beforeSha256),
      afterVersion: packVersionOf(afterPack, afterSha256),
      beforeSha256,
      afterSha256,
      added,
      removed,
      changed,
      unchangedCount,
      hasChanges: added.length + removed.length + changed.length > 0
    });
  } catch {
    return deepFreeze({
      beforeVersion: null,
      afterVersion: null,
      beforeSha256: null,
      afterSha256: null,
      added: [],
      removed: [],
      changed: [],
      unchangedCount: 0,
      hasChanges: false
    });
  }
}

function overviewRule(entry) {
  return {
    id: entry.id,
    article:entry.article,
    verifiedOn:entry.verifiedOn,
    status: typeof entry.status === 'string' ? entry.status : '',
    effectiveFrom: typeof entry.validFrom === 'string' ? entry.validFrom : null,
    effectiveTo: typeof entry.validUntil === 'string' ? entry.validUntil : null,
    sourceUrl: typeof entry.sourceUrl === 'string' ? entry.sourceUrl : '',
    summary: typeof entry.summary === 'string' ? entry.summary : '',
    topic: typeof entry.topic === 'string' ? entry.topic : ''
  };
}

function pendingReason(rule) {
  if (rule.topic === 'vat-exempt-94') return 'vat-exempt-94';
  if (rule.topic === 'vat-reduced-5') return 'reduced_5';
  if (rule.id.indexOf('2027') !== -1 || (typeof rule.effectiveFrom === 'string' && rule.effectiveFrom.startsWith('2027'))) return '2027';
  if (rule.status !== 'approved') return 'draft';
  return null;
}

function getComplianceOverview() {
  const listed = listJurisdictions();
  const jurisdictions = [];
  const pending = [];
  for (let i = 0; i < listed.length; i++) {
    const meta = listed[i];
    const code = meta.code;
    const status = typeof meta.status === 'string' ? meta.status : 'unsupported';
    const packFile = typeof meta.packFile === 'string' ? meta.packFile : null;
    const loaded = status === 'active' ? loadPackForJurisdiction(code) : null;
    const row = {
      code,
      name: typeof meta.name === 'string' ? meta.name : null,
      status,
      supported: status === 'active' && meta.supported === true,
      priority: Number.isInteger(meta.priority) ? meta.priority : null,
      currency: status === 'active' && typeof meta.currency === 'string' ? meta.currency : null,
      language: status === 'active' && typeof meta.language === 'string' ? meta.language : null,
      defaultCurrency: typeof meta.defaultCurrency === 'string' ? meta.defaultCurrency : null,
      defaultLanguage: typeof meta.defaultLanguage === 'string' ? meta.defaultLanguage : null,
      packFile,
      packFileStatus: status === 'active' && packFile && loaded && loaded.ok === true ? 'loaded' : 'absent',
      packs: status === 'active' && Array.isArray(meta.packs) ? meta.packs.filter(name => typeof name === 'string') : []
    };
    jurisdictions.push(row);
    if (status !== 'active') pending.push({kind: 'jurisdiction', code, status, reason: 'foreign'});
  }
  const rules = [];
  for (let i = 0; i < siPack.length; i++) {
    if (!isPlain(siPack[i]) || typeof siPack[i].id !== 'string') continue;
    const rule = overviewRule(siPack[i]);
    rules.push(rule);
    const reason = pendingReason(rule);
    if (reason) pending.push({kind: 'rule', id: rule.id, topic: rule.topic, status: rule.status, reason});
  }
  rules.sort((left, right) => compareText(left.id, right.id));
  pending.sort((left, right) => compareText(left.kind + ':' + (left.id || left.code), right.kind + ':' + (right.id || right.code)));
  const deployment=require('./company').current;
  if(deployment&&deployment.taxJurisdiction!=='SI'){
    rules.length=0;
    for(let i=pending.length-1;i>=0;i--)if(pending[i].kind==='rule')pending.splice(i,1);
  }
  const knownPack = rules.length>0&&jurisdictions.some(row => Array.isArray(row.packs) && row.packs.indexOf(PACK_FILE) !== -1);
  const packs = knownPack ? [{
    file: PACK_FILE,
    jurisdiction: 'SI',
    version: PACK_VERSION,
    sha256: PACK_SHA256,
    rules
  }] : [];
  return deepFreeze({
    schemaVersion: SCHEMA_VERSION,
    approvalMode: 'git_only',
    release: knownPack?release.current:null,
    approverRoles: ['owner', 'ceo'],
    requires2FA: true,
    liveActivationAllowed: false,
    accountantReadOnly: true,
    jurisdictions,
    packs,
    rules,
    pending,
    endpoints: {
      read: ['GET /legal/compliance', 'GET /finance/v5/legal/compliance'],
      verify: ['POST /finance/v5/legal/snapshot/verify'],
      activate: []
    }
  });
}

function canReadCompliance(user) {
  const roles = user && Array.isArray(user.roles) ? user.roles : [];
  for (let i = 0; i < roles.length; i++) {
    if (typeof roles[i] === 'string' && COMPLIANCE_READ_ROLES.has(roles[i])) return true;
  }
  return false;
}

module.exports = {
  PACK_VERSION,
  PACK_SHA256,
  canonicalJson,
  createSnapshot,
  snapshot,
  verifySnapshot,
  verifyDocumentSnapshot,
  verify,
  createDocumentSnapshot,
  diffRulePacks,
  getComplianceOverview,
  canReadCompliance
};
