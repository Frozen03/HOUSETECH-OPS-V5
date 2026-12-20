'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const registry = require('../server/legal/registry');
const engine = require('../server/legal/engine');
const advisory = require('../server/legal/advisory');
const check = require('../server/legal/document-check');
const review = require('../server/legal/payroll-review');
const snap = require('../server/legal/snapshot');
const jurisdictions = require('../server/legal/jurisdictions.json');
const siPack = require('../server/legal/si-2026.json');

const DATE = '2026-06-15';
const CAPTURED = '2026-06-15T00:00:00.000Z';
const TENANT = 'company policy only; never override statutory rules';
const CHARGING_RULES = ['SI-vat-rates-2026', 'SI-vat-reduced-95-social-2026', 'SI-vat-reduced-95-private-2026'];

function invoice(overrides) {
  return Object.assign({
    jurisdiction: 'SI',
    date: DATE,
    documentKind: 'invoice',
    regime: 'STANDARD',
    rateBps: 2200,
    netCents: 10000
  }, overrides || {});
}

function profiles() {
  return new Map([
    ['company-si-a', {jurisdiction: 'SI', currency: 'EUR', language: 'sl'}],
    ['company-at-b', {jurisdiction: 'AT', currency: 'EUR', language: 'de'}],
    ['company-si-usd-c', {jurisdiction: 'SI', currency: 'USD', language: 'en'}]
  ]);
}

function policy(extra) {
  return {
    version: 1,
    fallback: 'deny-unverified',
    tenantOverrides: TENANT,
    jurisdictions: Object.assign({
      SI: {currency: 'EUR', language: 'sl', status: 'active', packs: ['si-2026.json']}
    }, extra || {})
  };
}

function codes(result) {
  return result.blockers.map(item => item.code);
}

function chargingRules(value) {
  return CHARGING_RULES.filter(id => JSON.stringify(value).includes(id));
}

test('registry lists Slovenia first and confines pack files to server/legal', () => {
  const listed = registry.listJurisdictions();
  assert.equal(listed[0].code, 'SI');
  assert.equal(listed[0].status, 'active');
  assert.equal(listed[0].priority, 1);
  assert.equal(listed[0].defaultCurrency, 'EUR');
  assert.equal(listed[0].defaultLanguage, 'sl');
  assert.equal(listed[0].packFile, 'si-2026.json');
  assert.equal(Object.isFrozen(listed), true);
  for (let i = 1; i < listed.length; i++) assert.ok(listed[i].priority >= listed[i - 1].priority);
  assert.deepEqual(listed.map(item => item.code), ['SI', 'AT', 'HR', 'IT', 'DE']);
  assert.equal(listed.find(item => item.code === 'AT').status, 'unsupported');
  assert.equal(listed.find(item => item.code === 'IT').status, 'unsupported');
  assert.equal(listed.find(item => item.code === 'IT').packFile, null);

  const loaded = registry.loadPackForJurisdiction('SI');
  assert.equal(loaded.ok, true);
  assert.equal(loaded.supported, true);
  assert.deepEqual(loaded.pack, siPack);
  assert.equal(loaded.rules, loaded.pack);
  assert.equal(Object.isFrozen(loaded), true);
  assert.equal(Object.isFrozen(loaded.pack), true);
  assert.equal(Object.isFrozen(loaded.pack[0]), true);
  assert.throws(() => { loaded.pack.push({id: 'x'}); }, TypeError);
  assert.throws(() => { loaded.ok = false; }, TypeError);
  assert.equal(registry.loadPackFile('si-2026.json').ok, true);

  const originalRead = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (...args) => {
    reads += 1;
    return originalRead.apply(fs, args);
  };
  try {
    const planned = registry.loadDeclaredPack({
      code: 'IT',
      status: 'planned',
      supported: false,
      packFile: 'si-2026.json',
      defaultCurrency: 'EUR',
      defaultLanguage: 'it'
    });
    assert.equal(planned.ok, false);
    assert.equal(planned.supported, false);
    assert.equal(planned.pack, null);
    assert.deepEqual(planned.rules, []);
    assert.equal(planned.reason, 'unsupported-jurisdiction');
    assert.equal(planned.canIssue, false);
    for (const name of ['../si-2026.json', '..\\si-2026.json', '/etc/passwd', 'C:\\si-2026.json', 'nested/si-2026.json', 'si-2026.json/../../package.json', 'si-2026.JSON', '.json', '']) {
      const rejected = registry.loadPackFile(name);
      assert.equal(rejected.ok, false, name);
      assert.equal(rejected.pack, null, name);
      assert.deepEqual(rejected.rules, [], name);
      assert.equal(rejected.reason, 'unsafe-pack-file', name);
      assert.equal(chargingRules(rejected).length, 0, name);
    }
    assert.equal(reads, 0);
  } finally {
    fs.readFileSync = originalRead;
  }

  assert.equal(registry.isSafePackBasename('si-2026.json'), true);
  assert.equal(registry.isSafePackBasename('../si-2026.json'), false);
  assert.throws(() => registry.createRegistry([], policy({
    AT: {status: 'active', currency: 'EUR', language: 'de', packs: ['../si-2026.json']}
  })), /pack/);
  assert.throws(() => registry.createRegistry([], policy({
    AT: {status: 'planned', code: 'AT', packFile: 'si-2026.json', defaultCurrency: 'EUR', defaultLanguage: 'de', priority: 2}
  })), /packFile/);
  const closed = registry.createRegistry(siPack, policy({
    ZZ: {status: 'planned', code: 'ZZ', name: 'Nowhere', defaultCurrency: 'EUR', defaultLanguage: 'en', packFile: null, priority: 9}
  }));
  assert.deepEqual(closed.getJurisdiction('ZZ'), {supported: false});
  const resolved = closed.resolve({jurisdiction: 'ZZ', topic: 'vat-standard', date: DATE});
  assert.equal(resolved.canIssue, false);
  assert.deepEqual(resolved.issues, ['unsupported-jurisdiction']);
  assert.deepEqual(resolved.records, []);
});

test('unsupported countries never receive the Slovenian pack', () => {
  for (const code of ['AT', 'HR', 'IT', 'DE', 'CH', 'US', 'si', 'EU', '', '__proto__']) {
    const loaded = registry.loadPackForJurisdiction(code);
    assert.equal(loaded.ok, false, code);
    assert.equal(loaded.supported, false, code);
    assert.equal(loaded.pack, null, code);
    assert.deepEqual(loaded.rules, [], code);
    assert.equal(loaded.canIssue, false, code);
    assert.equal(loaded.requiresReview, true, code);
    assert.equal(loaded.reason, 'unsupported-jurisdiction', code);
    assert.equal(chargingRules(loaded).length, 0, code);
    assert.notStrictEqual(loaded.rules, registry.loadPackForJurisdiction('SI').rules);
  }
  assert.equal(registry.loadPackForJurisdiction(null).ok, false);
  assert.equal(registry.loadPackForJurisdiction(undefined).pack, null);
  assert.equal(registry.loadPackForJurisdiction('SI').rules, registry.loadPackForJurisdiction('SI').pack);

  const slovenian = registry.loadPackForJurisdiction('SI');
  for (const code of ['AT', 'HR', 'IT', 'DE', 'CH']) {
    const scope = registry.resolveLegalScope({
      jurisdiction: code,
      taxJurisdiction: code,
      currency: 'EUR',
      language: 'sl',
      companyId: 'company-at-b'
    });
    assert.equal(scope.ok, false, code);
    assert.equal(scope.supported, false, code);
    assert.equal(scope.jurisdiction, code.length === 2 ? code : scope.jurisdiction, code);
    assert.equal(scope.taxJurisdiction, scope.jurisdiction, code);
    assert.equal(scope.language, 'sl', code);
    assert.equal(scope.currency, 'EUR', code);
    assert.equal(scope.pack, null, code);
    assert.deepEqual(scope.rules, [], code);
    assert.equal(scope.reason, 'unsupported-jurisdiction', code);
    assert.equal(scope.canIssue, false, code);
    assert.notStrictEqual(scope.rules, slovenian.rules);
    assert.equal(chargingRules(scope).length, 0, code);

    const evaluated = engine.evaluateTaxRule(invoice({
      jurisdiction: code,
      language: 'sl',
      currency: 'EUR',
      companyId: 'company-at-b'
    }));
    assert.deepEqual(evaluated.issues, ['unsupported-jurisdiction'], code);
    assert.equal(evaluated.canIssue, false, code);
    assert.equal(evaluated.requiresReview, true, code);
    assert.equal(evaluated.clauseText, '', code);
    assert.equal(evaluated.ruleId, null, code);
    assert.equal(evaluated.netCents, null, code);
    assert.deepEqual(evaluated.sources, [], code);
    assert.equal(chargingRules(evaluated).length, 0, code);

    const advice = advisory.legalContext('invoice', {
      jurisdiction: code,
      language: 'sl',
      currency: 'EUR',
      companyId: 'company-at-b',
      date: DATE
    });
    assert.equal(advice.canIssue, false, code);
    assert.deepEqual(advice.citations, [], code);
    assert.equal(chargingRules(advice).length, 0, code);
    const hits = advisory.searchOfficialSources({
      query: '22 %',
      jurisdiction: code,
      language: 'sl',
      currency: 'EUR',
      date: DATE
    });
    assert.equal(hits.length, 1, code);
    assert.equal(hits[0].ruleId, null, code);
    assert.equal(chargingRules(hits).length, 0, code);

    const checked = check.checkDocument(invoice({
      jurisdiction: code,
      language: 'sl',
      currency: 'EUR',
      companyId: 'company-at-b'
    }));
    assert.equal(checked.canIssue, false, code);
    assert.equal(checked.currency, 'EUR', code);
    assert.equal(checked.language, 'sl', code);
    assert.equal(checked.companyId, 'company-at-b', code);
    assert.ok(codes(checked).includes('unsupported-jurisdiction'), code);
    assert.equal(checked.totals.vatCents, 0, code);
    assert.equal(checked.totals.netCents, 0, code);
    assert.equal(chargingRules(checked.legalClauses).length, 0, code);
    assert.equal(checked.advisory.canIssue, false, code);

    const payroll = review.reviewPayroll({
      kind: 'settlement',
      date: DATE,
      jurisdiction: code,
      currency: 'EUR',
      language: 'sl',
      companyId: 'company-at-b'
    });
    assert.equal(payroll.canIssue, false, code);
    assert.equal(payroll.jurisdiction, code.length === 2 && jurisdictions.jurisdictions[code] ? code : payroll.jurisdiction, code);
    assert.ok(codes(payroll).includes('jurisdiction-unapproved'), code);
    assert.equal(payroll.currency, 'EUR', code);
    assert.equal(payroll.language, 'sl', code);
    assert.equal(payroll.advisory.canIssue, false, code);
    assert.equal(chargingRules(payroll).length, 0, code);
  }
});

test('currency, language, tax jurisdiction and company stay separate', () => {
  const english = registry.resolveLegalScope({
    companyId: 'company-si-a',
    jurisdiction: 'SI',
    currency: 'EUR',
    language: 'en'
  });
  assert.equal(english.ok, true);
  assert.equal(english.supported, true);
  assert.equal(english.taxJurisdiction, 'SI');
  assert.equal(english.language, 'en');
  assert.equal(english.currency, 'EUR');
  assert.equal(english.requiresReview, false);
  assert.ok(english.rules.some(rule => rule.id === 'SI-vat-rates-2026'));
  const englishTax = engine.evaluateTaxRule(invoice({companyId: 'company-si-a', language: 'en', currency: 'EUR'}));
  assert.equal(englishTax.canIssue, true);
  assert.equal(englishTax.jurisdiction, 'SI');
  assert.equal(englishTax.vatCents, 2200);
  assert.equal(englishTax.ruleId.includes('SI-vat-rates-2026'), true);
  const englishDoc = check.checkDocument(invoice({companyId: 'company-si-a', language: 'en', currency: 'EUR'}));
  assert.equal(englishDoc.canIssue, true);
  assert.equal(englishDoc.jurisdiction, 'SI');
  assert.equal(englishDoc.language, 'en');
  assert.equal(englishDoc.currency, 'EUR');
  assert.equal(codes(englishDoc).includes('non-eur-currency-unverified'), false);
  assert.equal(englishDoc.legalClauses.some(clause => clause.ruleId === 'SI-vat-rates-2026'), true);

  for (const currency of ['USD', 'CHF']) {
    const foreignCurrency = registry.resolveLegalScope({
      companyId: 'company-si-usd-c',
      jurisdiction: 'SI',
      currency,
      language: 'en'
    });
    assert.equal(foreignCurrency.supported, true, currency);
    assert.equal(foreignCurrency.taxJurisdiction, 'SI', currency);
    assert.equal(foreignCurrency.currency, currency, currency);
    assert.equal(foreignCurrency.ok, false, currency);
    assert.equal(foreignCurrency.canIssue, false, currency);
    assert.equal(foreignCurrency.requiresReview, true, currency);
    assert.equal(foreignCurrency.reason, 'non-eur-currency-unverified', currency);
    assert.ok(foreignCurrency.blockers.includes('non-eur-currency-unverified'), currency);
    assert.ok(foreignCurrency.rules.some(rule => rule.id === 'SI-vat-rates-2026'), currency);
    const evaluated = engine.evaluateTaxRule(invoice({currency, language: 'en', companyId: 'company-si-usd-c'}));
    assert.equal(evaluated.canIssue, false, currency);
    assert.equal(evaluated.jurisdiction, 'SI', currency);
    assert.ok(evaluated.issues.includes('non-eur-currency-unverified'), currency);
    const checked = check.checkDocument(invoice({currency, language: 'en', companyId: 'company-si-usd-c'}));
    assert.equal(checked.canIssue, false, currency);
    assert.equal(checked.currency, currency, currency);
    assert.equal(checked.jurisdiction, 'SI', currency);
    assert.ok(codes(checked).includes('non-eur-currency-unverified'), currency);
    assert.equal(codes(checked).includes('unsupported-jurisdiction'), false, currency);
    const payroll = review.reviewPayroll({
      kind: 'settlement',
      date: DATE,
      jurisdiction: 'SI',
      currency,
      language: 'en',
      companyId: 'company-si-usd-c'
    });
    assert.equal(payroll.canIssue, false, currency);
    assert.equal(payroll.currency, currency, currency);
    assert.equal(payroll.jurisdiction, 'SI', currency);
    assert.ok(codes(payroll).includes('non-eur-currency-unverified'), currency);
  }

  const austrian = registry.resolveLegalScope({
    companyId: 'company-at-b',
    taxJurisdiction: 'AT',
    currency: 'EUR',
    language: 'sl'
  });
  assert.equal(austrian.supported, false);
  assert.equal(austrian.taxJurisdiction, 'AT');
  assert.equal(austrian.language, 'sl');
  assert.equal(austrian.currency, 'EUR');
  assert.equal(austrian.pack, null);
  assert.deepEqual(austrian.rules, []);
  assert.equal(austrian.reason, 'unsupported-jurisdiction');
  assert.equal(chargingRules(austrian).length, 0);

  const plain = check.checkDocument(invoice());
  assert.equal(plain.canIssue, true);
  assert.equal(Object.hasOwn(plain, 'currency'), false);
  assert.equal(Object.hasOwn(plain, 'language'), false);
  assert.equal(Object.hasOwn(plain, 'companyId'), false);
  const plainSnap = snap.createDocumentSnapshot(invoice(), plain, {capturedAt: CAPTURED});
  const plainBody = JSON.parse(plainSnap.payload);
  assert.equal(Object.hasOwn(plainBody, 'companyId'), false);
  assert.equal(Object.hasOwn(plainBody, 'currency'), false);
  assert.equal(Object.hasOwn(plainBody, 'language'), false);
  assert.equal(snap.verifySnapshot(plainSnap).valid, true);
});

test('companies stay isolated across scope, documents, payroll and snapshots', () => {
  const companyProfiles = profiles();
  const slovenian = {jurisdiction: 'SI', currency: 'EUR', language: 'sl'};
  companyProfiles.set('company-si-a', slovenian);
  const first = registry.resolveLegalScope({companyId: 'company-si-a', companyProfiles});
  slovenian.currency = 'CHF';
  slovenian.jurisdiction = 'AT';
  slovenian.language = 'de';
  assert.equal(first.companyId, 'company-si-a');
  assert.equal(first.jurisdiction, 'SI');
  assert.equal(first.currency, 'EUR');
  assert.equal(first.language, 'sl');
  assert.equal(first.supported, true);
  assert.throws(() => { first.currency = 'USD'; }, TypeError);
  assert.throws(() => { first.rules[0].summary = 'changed'; }, TypeError);
  const afterMutation = registry.resolveLegalScope({companyId: 'company-si-a', companyProfiles});
  assert.equal(afterMutation.jurisdiction, 'AT');
  assert.equal(afterMutation.supported, false);
  assert.equal(afterMutation.rules.length, 0);
  assert.equal(first.currency, 'EUR');
  companyProfiles.set('company-si-a', {jurisdiction: 'SI', currency: 'EUR', language: 'sl'});

  const fresh = profiles();
  const scopeA = registry.resolveLegalScope({companyId: 'company-si-a', language: 'en', companyProfiles: fresh});
  const scopeB = registry.resolveLegalScope({companyId: 'company-at-b', language: 'sl', companyProfiles: fresh});
  const scopeC = registry.resolveLegalScope({companyId: 'company-si-usd-c', companyProfiles: fresh});
  const scopeA2 = registry.resolveLegalScope({companyId: 'company-si-a', language: 'en', companyProfiles: fresh});
  assert.equal(scopeA.taxJurisdiction, 'SI');
  assert.equal(scopeA.language, 'en');
  assert.equal(scopeA.currency, 'EUR');
  assert.equal(scopeA.ok, true);
  assert.equal(JSON.stringify(scopeA), JSON.stringify(scopeA2));
  assert.equal(scopeB.taxJurisdiction, 'AT');
  assert.equal(scopeB.language, 'sl');
  assert.equal(scopeB.currency, 'EUR');
  assert.equal(scopeB.supported, false);
  assert.equal(scopeB.pack, null);
  assert.equal(scopeC.taxJurisdiction, 'SI');
  assert.equal(scopeC.currency, 'USD');
  assert.equal(scopeC.language, 'en');
  assert.equal(scopeC.reason, 'non-eur-currency-unverified');
  assert.notEqual(scopeA.companyId, scopeB.companyId);
  assert.notStrictEqual(scopeA, scopeB);
  assert.notStrictEqual(scopeB.rules, scopeA.rules);

  const docA = invoice({companyId: 'company-si-a', currency: 'EUR', language: 'en'});
  const docB = invoice({companyId: 'company-at-b', jurisdiction: 'AT', currency: 'EUR', language: 'sl'});
  const docC = invoice({companyId: 'company-si-usd-c', currency: 'USD', language: 'en'});
  const checkA = check.checkDocument(docA);
  const checkB = check.checkDocument(docB);
  const checkC = check.checkDocument(docC);
  const checkA2 = check.checkDocument(docA);
  assert.equal(checkA.canIssue, true);
  assert.equal(checkA.companyId, 'company-si-a');
  assert.equal(checkA.language, 'en');
  assert.equal(checkA.currency, 'EUR');
  assert.equal(JSON.stringify(checkA), JSON.stringify(checkA2));
  assert.equal(checkB.canIssue, false);
  assert.equal(checkB.companyId, 'company-at-b');
  assert.equal(checkB.jurisdiction, 'AT');
  assert.equal(checkB.language, 'sl');
  assert.equal(chargingRules(checkB.legalClauses).length, 0);
  assert.equal(checkC.canIssue, false);
  assert.equal(checkC.currency, 'USD');
  assert.equal(checkC.jurisdiction, 'SI');
  assert.ok(codes(checkC).includes('non-eur-currency-unverified'));
  docA.companyId = 'company-at-b';
  docA.currency = 'USD';
  docA.language = 'de';
  docA.jurisdiction = 'AT';
  assert.equal(checkA.companyId, 'company-si-a');
  assert.equal(checkA.currency, 'EUR');
  assert.equal(checkA.language, 'en');
  assert.equal(checkA.canIssue, true);
  assert.throws(() => { checkA.companyId = 'company-at-b'; }, TypeError);

  const payA = review.reviewPayroll({kind: 'settlement', date: DATE, companyId: 'company-si-a', jurisdiction: 'SI', currency: 'EUR', language: 'sl'});
  const payB = review.reviewPayroll({kind: 'settlement', date: DATE, companyId: 'company-at-b', jurisdiction: 'AT', currency: 'EUR', language: 'de'});
  const payC = review.reviewPayroll({kind: 'settlement', date: DATE, companyId: 'company-si-usd-c', jurisdiction: 'SI', currency: 'USD', language: 'en'});
  const payA2 = review.reviewPayroll({kind: 'settlement', date: DATE, companyId: 'company-si-a', jurisdiction: 'SI', currency: 'EUR', language: 'sl'});
  assert.equal(payA.canIssue, true);
  assert.equal(payA.companyId, 'company-si-a');
  assert.equal(JSON.stringify(payA), JSON.stringify(payA2));
  assert.equal(payB.canIssue, false);
  assert.equal(payB.companyId, 'company-at-b');
  assert.equal(payB.jurisdiction, 'AT');
  assert.equal(payC.currency, 'USD');
  assert.equal(payC.canIssue, false);
  assert.notEqual(payA.companyId, payB.companyId);
  assert.throws(() => { payA.currency = 'USD'; }, TypeError);

  const snapA = snap.createDocumentSnapshot(invoice({companyId: 'company-si-a', currency: 'EUR', language: 'en'}), checkA, {
    capturedAt: CAPTURED,
    companyId: 'company-si-a',
    currency: 'EUR',
    language: 'en'
  });
  const snapB = snap.createDocumentSnapshot(invoice({companyId: 'company-at-b', jurisdiction: 'AT', currency: 'EUR', language: 'sl'}), checkB, {
    capturedAt: CAPTURED,
    companyId: 'company-at-b',
    currency: 'EUR',
    language: 'sl'
  });
  const snapC = snap.createDocumentSnapshot(invoice({companyId: 'company-si-usd-c', currency: 'USD', language: 'en'}), checkC, {
    capturedAt: CAPTURED
  });
  const bodyA = JSON.parse(snapA.payload);
  const bodyB = JSON.parse(snapB.payload);
  const bodyC = JSON.parse(snapC.payload);
  assert.equal(bodyA.companyId, 'company-si-a');
  assert.equal(bodyA.currency, 'EUR');
  assert.equal(bodyA.language, 'en');
  assert.equal(bodyA.jurisdiction, 'SI');
  assert.equal(bodyB.companyId, 'company-at-b');
  assert.equal(bodyB.currency, 'EUR');
  assert.equal(bodyB.language, 'sl');
  assert.equal(bodyB.jurisdiction, 'AT');
  assert.equal(chargingRules(bodyB.rules).length, 0);
  assert.equal(bodyC.companyId, 'company-si-usd-c');
  assert.equal(bodyC.currency, 'USD');
  assert.equal(bodyC.language, 'en');
  assert.notEqual(snapA.sha256, snapB.sha256);
  assert.notEqual(snapA.sha256, snapC.sha256);
  assert.equal(snap.verifySnapshot(snapA).valid, true);
  assert.equal(snap.verifySnapshot(snapB).valid, true);
  assert.equal(snap.verifySnapshot(snapC).valid, true);
  assert.equal(Object.isFrozen(snapA), true);
  assert.throws(() => { snapA.companyId = 'company-at-b'; }, TypeError);
  const replay = snap.createDocumentSnapshot(invoice({companyId: 'company-si-a', currency: 'EUR', language: 'en'}), checkA, {
    capturedAt: CAPTURED,
    companyId: 'company-si-a',
    currency: 'EUR',
    language: 'en'
  });
  assert.equal(replay.payload, snapA.payload);
  assert.equal(replay.sha256, snapA.sha256);
});

test('prototype keys are ignored and scope stays deep-frozen without network or file writes', () => {
  const polluted = JSON.parse('{"companyId":"company-si-a","jurisdiction":"SI","currency":"EUR","language":"en","__proto__":{"jurisdiction":"AT","supported":false,"polluted":true}}');
  const safe = registry.resolveLegalScope(polluted);
  assert.equal(safe.jurisdiction, 'SI');
  assert.equal(safe.language, 'en');
  assert.equal(safe.supported, true);
  assert.equal(safe.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.prototype.supported, undefined);
  const constructed = JSON.parse('{"jurisdiction":"AT","currency":"EUR","language":"sl","constructor":{"jurisdiction":"SI","supported":true}}');
  const blockedConstructor = registry.resolveLegalScope(constructed);
  assert.equal(blockedConstructor.jurisdiction, 'AT');
  assert.equal(blockedConstructor.supported, false);
  assert.equal(blockedConstructor.rules.length, 0);
  const prototypeKey = JSON.parse('{"jurisdiction":"SI","currency":"EUR","language":"sl","prototype":{"jurisdiction":"AT"}}');
  const blockedPrototype = registry.resolveLegalScope(prototypeKey);
  assert.equal(blockedPrototype.jurisdiction, 'SI');
  assert.equal(blockedPrototype.supported, true);

  const inherited = Object.create({jurisdiction: 'AT', currency: 'USD', language: 'de', supported: true});
  inherited.companyId = 'company-si-a';
  const fromPrototype = registry.resolveLegalScope(inherited);
  assert.equal(fromPrototype.supported, false);
  assert.equal(fromPrototype.jurisdiction, null);
  assert.equal(fromPrototype.currency, null);
  assert.equal(fromPrototype.pack, null);
  const ownTax = Object.create({currency: 'USD', language: 'de'});
  ownTax.jurisdiction = 'SI';
  const explicit = registry.resolveLegalScope(ownTax);
  assert.equal(explicit.jurisdiction, 'SI');
  assert.equal(explicit.currency, 'EUR');
  assert.equal(explicit.language, 'sl');
  assert.equal(explicit.requiresReview, false);

  const profilesWithProto = JSON.parse('{"__proto__":{"jurisdiction":"SI","polluted":true},"company-at-b":{"jurisdiction":"AT","currency":"EUR","language":"de"}}');
  const fromMap = registry.resolveLegalScope({companyId: 'company-at-b', companyProfiles: profilesWithProto, language: 'sl'});
  assert.equal(fromMap.jurisdiction, 'AT');
  assert.equal(fromMap.language, 'sl');
  assert.equal(fromMap.supported, false);
  assert.equal(Object.prototype.polluted, undefined);

  const source = fs.readFileSync(path.join(__dirname, '../server/legal/registry.js'), 'utf8');
  assert.equal(/\bfetch\s*\(|https?\.request|require\(['"]https?['"]\)|require\(['"]node:https?['"]\)|require\(['"]net['"]\)/.test(source), false);
  const writes = [];
  const originals = {
    writeFileSync: fs.writeFileSync,
    appendFileSync: fs.appendFileSync,
    mkdirSync: fs.mkdirSync,
    rmSync: fs.rmSync
  };
  for (const name of Object.keys(originals)) {
    fs[name] = () => {
      writes.push(name);
      throw new Error(name);
    };
  }
  const previousFetch = global.fetch;
  global.fetch = () => {
    writes.push('fetch');
    return Promise.reject(new Error('network'));
  };
  try {
    registry.loadPackForJurisdiction('SI');
    registry.loadPackForJurisdiction('DE');
    registry.resolveLegalScope({companyId: 'company-si-a', jurisdiction: 'SI', currency: 'EUR', language: 'en'});
    registry.resolveLegalScope({companyId: 'company-at-b', jurisdiction: 'AT', currency: 'EUR', language: 'sl'});
    check.checkDocument(invoice({companyId: 'company-si-a', currency: 'EUR', language: 'en'}));
    review.reviewPayroll({kind: 'settlement', date: DATE, jurisdiction: 'HR', currency: 'EUR', language: 'sl', companyId: 'company-at-b'});
    snap.createDocumentSnapshot(invoice(), check.checkDocument(invoice()), {capturedAt: CAPTURED});
    assert.equal(snap.getComplianceOverview().jurisdictions[0].code, 'SI');
  } finally {
    for (const name of Object.keys(originals)) fs[name] = originals[name];
    if (previousFetch === undefined) delete global.fetch;
    else global.fetch = previousFetch;
  }
  assert.deepEqual(writes, []);
});

test('compliance overview publishes currency, language and pack file status', () => {
  const overview = snap.getComplianceOverview();
  assert.equal(overview.jurisdictions[0].code, 'SI');
  assert.equal(overview.jurisdictions[0].defaultCurrency, 'EUR');
  assert.equal(overview.jurisdictions[0].defaultLanguage, 'sl');
  assert.equal(overview.jurisdictions[0].packFile, 'si-2026.json');
  assert.equal(overview.jurisdictions[0].packFileStatus, 'loaded');
  assert.equal(overview.jurisdictions[0].priority, 1);
  const expectedLanguage = {AT: 'de', HR: 'hr', IT: 'it', DE: 'de'};
  for (const code of Object.keys(expectedLanguage)) {
    const row = overview.jurisdictions.find(item => item.code === code);
    assert.equal(row.defaultCurrency, 'EUR', code);
    assert.equal(row.defaultLanguage, expectedLanguage[code], code);
    assert.equal(row.packFile, null, code);
    assert.equal(row.packFileStatus, 'absent', code);
    assert.equal(row.supported, false, code);
  }
  assert.equal(Object.isFrozen(overview), true);
  assert.equal(overview.packs[0].file, 'si-2026.json');
  assert.equal(overview.packs[0].sha256, snap.PACK_SHA256);
});
