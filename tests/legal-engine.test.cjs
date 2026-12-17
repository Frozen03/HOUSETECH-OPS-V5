'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {createRegistry} = require('../server/legal/registry');
const jurisdictions = require('../server/legal/jurisdictions.json');
const si2026 = require('../server/legal/si-2026.json');
const engine = require('../server/legal/engine');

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

const TENANT = 'company policy only; never override statutory rules';
const SOURCE = 'https://pisrs.si/pregledPredpisa?id=ZAKO4701';
const GUIDANCE = 'https://www.fu.gov.si/poslovni_dogodki_podjetja/izdajanje_racunov/';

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

function record(overrides) {
  return Object.assign({
    id: 'SI-vat-rates-2026',
    jurisdiction: 'SI',
    topic: 'vat-standard',
    article: 'ZDDV-1 čl. 41',
    summary: 'Splošna stopnja DDV je 22 %.',
    sourceUrl: SOURCE,
    verifiedOn: '2026-12-17',
    validFrom: '2026-01-01',
    validUntil: '2026-12-31',
    priority: 'NATIONAL',
    status: 'approved'
  }, overrides || {});
}

function registry(entries, extraJurisdictions) {
  return createRegistry(entries, policy(extraJurisdictions));
}

test('jurisdictions.json publishes the deny-unverified policy and SI-only active pack', () => {
  assert.equal(jurisdictions.version, 1);
  assert.equal(jurisdictions.fallback, 'deny-unverified');
  assert.equal(jurisdictions.tenantOverrides, TENANT);
  assert.deepEqual(jurisdictions.jurisdictions.SI, {
    currency: 'EUR',
    language: 'sl',
    status: 'active',
    packs: ['si-2026.json']
  });
  for (const code of ['AT', 'DE', 'HR', 'IT']) {
    assert.deepEqual(jurisdictions.jurisdictions[code], {status: 'unsupported'});
  }
  const loaded = createRegistry([], jurisdictions);
  const si = loaded.getJurisdiction('SI');
  assert.equal(si.supported, true);
  assert.equal(si.currency, 'EUR');
  assert.equal(si.language, 'sl');
  assert.deepEqual(si.packs, ['si-2026.json']);
  assert.equal(Object.isFrozen(si), true);
  assert.equal(Object.isFrozen(si.packs), true);
  assert.throws(() => { si.currency = 'USD'; }, TypeError);
  assert.throws(() => { si.packs.push('other.json'); }, TypeError);
  for (const code of ['AT', 'DE', 'HR', 'IT', 'US', 'si', 'eu', 'constructor', 'toString', '__proto__']) {
    assert.deepEqual(loaded.getJurisdiction(code), {supported: false});
  }
});

test('isValidIsoDate accepts real calendar dates and rejects impossible ones', () => {
  const legal = registry([record()]);
  const valid = legal.isValidIsoDate;
  assert.equal(valid('2026-01-01'), true);
  assert.equal(valid('2026-12-31'), true);
  assert.equal(valid('2024-02-29'), true);
  assert.equal(valid('2000-02-29'), true);
  assert.equal(valid('2026-02-28'), true);
  assert.equal(valid('2026-02-30'), false);
  assert.equal(valid('2026-02-29'), false);
  assert.equal(valid('1900-02-29'), false);
  assert.equal(valid('2026-13-01'), false);
  assert.equal(valid('2026-00-10'), false);
  assert.equal(valid('2026-04-31'), false);
  assert.equal(valid('2026-11-31'), false);
  assert.equal(valid('2026-1-01'), false);
  assert.equal(valid('2026-01-1'), false);
  assert.equal(valid('2026/01/01'), false);
  assert.equal(valid('2026-01-01T00:00:00'), false);
  assert.equal(valid(' 2026-01-01'), false);
  assert.equal(valid('2026-01-01 '), false);
  assert.equal(valid(''), false);
  assert.equal(valid(20260101), false);
  assert.equal(valid(null), false);
  assert.equal(valid(undefined), false);
  assert.equal(valid(['2026-01-01']), false);
});

test('schema rejects malformed records and keeps loaded records frozen', () => {
  const legal = registry([record({guidanceUrl: GUIDANCE, clauseText: 'Klavzula.'})]);
  const stored = legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'})[0];
  assert.equal(Object.isFrozen(stored), true);
  assert.equal(stored.guidanceUrl, GUIDANCE);
  assert.throws(() => { stored.summary = 'spremenjeno'; }, TypeError);
  const source = record();
  const snapshot = registry([source]);
  source.summary = 'spremenjeno po vpisu';
  source.id = 'DRUGO';
  assert.equal(snapshot.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'})[0].summary, 'Splošna stopnja DDV je 22 %.');

  const bad = (overrides, field) => {
    assert.throws(() => registry([record(overrides)]), new RegExp(field));
  };
  bad({id: ''}, 'id');
  bad({id: '  '}, 'id');
  bad({jurisdiction: 'si'}, 'jurisdiction');
  bad({jurisdiction: ''}, 'jurisdiction');
  bad({topic: ''}, 'topic');
  bad({article: ''}, 'article');
  bad({summary: ''}, 'summary');
  bad({sourceUrl: 'http://pisrs.si/pregledPredpisa?id=ZAKO4701'}, 'sourceUrl');
  bad({sourceUrl: 'https://evil.example/pisrs.si'}, 'sourceUrl');
  bad({sourceUrl: 'https://pisrs.si.evil.com/zakon'}, 'sourceUrl');
  bad({sourceUrl: 'https://user@pisrs.si/zakon'}, 'sourceUrl');
  bad({sourceUrl: 'https://notpisrs.si/zakon'}, 'sourceUrl');
  bad({guidanceUrl: 'http://www.fu.gov.si/racun'}, 'guidanceUrl');
  bad({verifiedOn: '2026-02-30'}, 'verifiedOn');
  bad({validFrom: '2026-13-01'}, 'validFrom');
  bad({validUntil: '2025-12-31'}, 'validUntil');
  bad({validUntil: '2026-02-30'}, 'validUntil');
  bad({priority: 'LOCAL'}, 'priority');
  bad({status: 'active'}, 'status');
  bad({clauseText: 41}, 'clauseText');
  bad({extra: true}, 'extra');
  const polluted = JSON.parse('{"__proto__":{"polluted":true}}');
  Object.assign(polluted, record());
  assert.throws(() => registry([polluted]), /__proto__/);
  assert.equal(Object.prototype.polluted, undefined);
  const inherited = Object.create(record());
  assert.throws(() => registry([inherited]), /id/);
  assert.throws(() => createRegistry({}, policy()), /entries/);
  assert.throws(() => createRegistry([], Object.assign(policy(), {fallback: 'si'})), /fallback/);
});

test('find and resolve stay inside the active jurisdiction and the date window', () => {
  const eu = record({
    id: 'EU-vat-directive',
    jurisdiction: 'EU',
    priority: 'EU',
    sourceUrl: 'https://eur-lex.europa.eu/legal-content/SL/TXT/?uri=CELEX:32006L0112',
    summary: 'Direktiva o DDV.'
  });
  const foreign = record({id: 'DE-vat', jurisdiction: 'DE', summary: 'Nemško pravilo.'});
  const draft = record({id: 'SI-draft', status: 'draft', summary: 'Osnutek.'});
  const retired = record({id: 'SI-old', status: 'deprecated', summary: 'Ne velja več.'});
  const open = record({id: 'SI-open'});
  delete open.validUntil;
  const legal = registry([record(), eu, foreign, draft, retired, open]);

  const onDay = legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-01-01'});
  assert.deepEqual(onDay.map(item => item.id), ['SI-vat-rates-2026', 'EU-vat-directive', 'SI-open']);
  const lastDay = legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-12-31'});
  assert.ok(lastDay.some(item => item.id === 'SI-vat-rates-2026'));
  assert.deepEqual(legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2025-12-31'}), []);
  assert.deepEqual(legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2027-01-01'}).map(item => item.id), ['SI-open']);
  assert.deepEqual(legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-02-30'}), []);
  assert.deepEqual(legal.find({jurisdiction: 'AT', topic: 'vat-standard', date: '2026-06-01'}), []);
  assert.deepEqual(legal.find({jurisdiction: 'DE', topic: 'vat-standard', date: '2026-06-01'}), []);
  assert.deepEqual(legal.find({jurisdiction: 'si', topic: 'vat-standard', date: '2026-06-01'}), []);

  const withDrafts = legal.find({
    jurisdiction: 'SI',
    topic: 'vat-standard',
    date: '2026-06-01',
    approvedOnly: false
  });
  assert.ok(withDrafts.some(item => item.id === 'SI-draft'));
  assert.ok(withDrafts.some(item => item.id === 'SI-old'));
  const inheritedFlag = Object.create({approvedOnly: false});
  inheritedFlag.jurisdiction = 'SI';
  inheritedFlag.topic = 'vat-standard';
  inheritedFlag.date = '2026-06-01';
  assert.equal(legal.find(inheritedFlag).some(item => item.status !== 'approved'), false);

  const resolved = legal.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(resolved.ok, true);
  assert.equal(resolved.canIssue, true);
  assert.equal(resolved.requiresReview, false);
  assert.deepEqual(resolved.issues, []);
  assert.deepEqual(resolved.conflicts, []);
  assert.equal(resolved.records[0].id, 'EU-vat-directive');
  assert.equal(resolved.records[0].priority, 'EU');
  assert.throws(() => { resolved.canIssue = false; }, TypeError);

  const nationalOnly = registry([record(), draft]);
  const national = nationalOnly.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(national.canIssue, true);
  assert.equal(national.records[0].id, 'SI-vat-rates-2026');
  const byId = nationalOnly.resolve({
    jurisdiction: 'SI',
    topic: 'vat-standard',
    date: '2026-06-01',
    ruleId: 'SI-draft'
  });
  assert.equal(byId.canIssue, false);
  assert.deepEqual(byId.issues, ['unapproved-rule']);
});

test('resolve fails closed on gaps, drafts, conflicts, unsupported countries and company policy', () => {
  const national = record();
  const second = record({id: 'SI-vat-rates-b', summary: 'Drugo nacionalno pravilo.'});
  const company = record({id: 'CO-vat', priority: 'COMPANY', summary: 'Interna politika.'});
  const draft = record({id: 'SI-2027', status: 'draft', validFrom: '2027-01-01', validUntil: '2027-12-31'});
  const legal = registry([national, second, company, draft]);

  const conflict = legal.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(conflict.ok, false);
  assert.equal(conflict.canIssue, false);
  assert.equal(conflict.requiresReview, true);
  assert.deepEqual(conflict.issues, ['conflict']);
  assert.deepEqual(conflict.conflicts.map(item => item.id), ['SI-vat-rates-2026', 'SI-vat-rates-b']);

  const companyOnly = registry([company]);
  const blocked = companyOnly.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(blocked.canIssue, false);
  assert.deepEqual(blocked.issues, ['company-cannot-issue']);
  assert.equal(blocked.records[0].priority, 'COMPANY');

  const companyLoses = registry([national, company]);
  const statutory = companyLoses.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(statutory.canIssue, true);
  assert.equal(statutory.records.length, 1);
  assert.equal(statutory.records[0].priority, 'NATIONAL');

  const pending = legal.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2027-06-01'});
  assert.equal(pending.canIssue, false);
  assert.deepEqual(pending.issues, ['unapproved-rule']);

  const deprecated = registry([record({status: 'deprecated'})]);
  assert.deepEqual(
    deprecated.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'}).issues,
    ['unapproved-rule']
  );
  const missing = registry([national]);
  assert.deepEqual(
    missing.resolve({jurisdiction: 'SI', topic: 'vat-other', date: '2026-06-01'}).issues,
    ['missing-approved-rule']
  );
  assert.deepEqual(
    missing.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-02-30'}).issues,
    ['invalid-date']
  );
  for (const code of ['AT', 'DE', 'HR', 'IT', 'FR', 'si']) {
    const result = missing.resolve({jurisdiction: code, topic: 'vat-standard', date: '2026-06-01'});
    assert.equal(result.canIssue, false);
    assert.deepEqual(result.issues, ['unsupported-jurisdiction']);
    assert.equal(result.records.length, 0);
  }

  const inherited = Object.create({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  const ignored = missing.resolve(inherited);
  assert.equal(ignored.canIssue, false);
  assert.deepEqual(ignored.issues, ['invalid-date']);
  assert.equal(Object.prototype.polluted, undefined);
});

test('si-2026.json loads approved national rules and keeps 2027, cross-border and 94. člen in draft', () => {
  const legal = createRegistry(si2026, jurisdictions);
  const byId = new Map(si2026.map(entry => [entry.id, entry]));
  const expectedIds = [
    'SI-vat-rates-2026',
    'SI-vat-reduced-95-social-2026',
    'SI-vat-reduced-95-private-2026',
    'SI-vat-5-locked-2026',
    'SI-reverse-charge-76a-2026',
    'SI-rounding-139-2026',
    'SI-invoice-fields-82-2026',
    'SI-advance-33-2026',
    'SI-credit-note-39-2026',
    'SI-small-business-94-2026',
    'SI-cross-border-draft-2026',
    'SI-2027-pending'
  ];
  assert.deepEqual(si2026.map(entry => entry.id), expectedIds);
  for (const entry of si2026) {
    assert.equal(entry.jurisdiction, 'SI');
    assert.equal(entry.priority, 'NATIONAL');
    assert.equal(entry.verifiedOn, '2026-12-17');
    for (const url of [entry.sourceUrl, entry.guidanceUrl].filter(Boolean)) {
      const parsed = new URL(url);
      assert.equal(parsed.protocol, 'https:');
      assert.equal(OFFICIAL_HOSTS.has(parsed.hostname), true);
      assert.equal(url.includes('http://'), false);
    }
  }

  assert.equal(byId.get('SI-vat-rates-2026').topic, 'vat-standard');
  assert.equal(byId.get('SI-vat-rates-2026').status, 'approved');
  assert.match(byId.get('SI-vat-rates-2026').summary, /22 %/);
  assert.match(byId.get('SI-vat-rates-2026').summary, /9,5 %/);
  assert.match(byId.get('SI-vat-rates-2026').summary, /5 %/);
  assert.match(byId.get('SI-vat-reduced-95-social-2026').clauseText, /54\. člen/);
  assert.match(byId.get('SI-vat-reduced-95-social-2026').clauseText, /Prilog[oa] I/);
  assert.match(byId.get('SI-vat-reduced-95-social-2026').clauseText, /120 m²/);
  assert.match(byId.get('SI-vat-reduced-95-social-2026').clauseText, /250 m²/);
  assert.match(byId.get('SI-vat-reduced-95-private-2026').clauseText, /54\.a člen/);
  assert.match(byId.get('SI-vat-reduced-95-private-2026').clauseText, /50 %/);
  assert.match(byId.get('SI-vat-5-locked-2026').summary, /elektroinštalacije/);
  assert.equal(
    byId.get('SI-reverse-charge-76a-2026').clauseText,
    'Obrnjena davčna obveznost – DDV ni obračunan na podlagi 76.a člena ZDDV-1.'
  );
  assert.equal(
    byId.get('SI-small-business-94-2026').clauseText,
    'DDV ni obračunan na podlagi 1. odstavka 94. člena ZDDV-1.'
  );
  assert.equal(byId.get('SI-small-business-94-2026').status, 'draft');
  assert.equal(byId.get('SI-small-business-94-2026').topic, 'vat-exempt-94');
  const exemptRule = legal.resolve({jurisdiction: 'SI', topic: 'vat-exempt-94', date: '2026-06-01'});
  assert.equal(exemptRule.ok, false);
  assert.equal(exemptRule.canIssue, false);
  assert.equal(exemptRule.requiresReview, true);
  assert.deepEqual(exemptRule.issues, ['unapproved-rule']);
  assert.equal(exemptRule.records[0].id, 'SI-small-business-94-2026');
  assert.equal(exemptRule.records[0].status, 'draft');
  assert.equal(
    si2026.filter(entry => entry.topic === 'vat-exempt-94' && entry.status === 'approved').length,
    0
  );
  assert.match(byId.get('SI-rounding-139-2026').article, /139/);
  assert.equal(byId.get('SI-cross-border-draft-2026').status, 'draft');
  assert.equal(byId.get('SI-cross-border-draft-2026').topic, 'vat-cross-border');
  assert.equal(byId.get('SI-2027-pending').status, 'draft');
  assert.equal(byId.get('SI-2027-pending').validFrom, '2027-01-01');
  assert.equal(byId.get('SI-2027-pending').validUntil, '2027-12-31');

  const rates = legal.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2026-06-01'});
  assert.equal(rates.canIssue, true);
  assert.equal(rates.records[0].id, 'SI-vat-rates-2026');
  assert.equal(Object.isFrozen(rates.records[0]), true);

  const cross = legal.resolve({jurisdiction: 'SI', topic: 'vat-cross-border', date: '2026-06-01'});
  assert.equal(cross.ok, false);
  assert.equal(cross.canIssue, false);
  assert.equal(cross.requiresReview, true);
  assert.deepEqual(cross.issues, ['unapproved-rule']);
  assert.equal(cross.records[0].status, 'draft');

  const nextYear = legal.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: '2027-06-01'});
  assert.equal(nextYear.canIssue, false);
  assert.deepEqual(nextYear.issues, ['unapproved-rule']);
  assert.equal(nextYear.records[0].id, 'SI-2027-pending');
  assert.equal(
    legal.find({jurisdiction: 'SI', topic: 'vat-standard', date: '2027-06-01'}).length,
    0
  );

  const social = legal.resolve({jurisdiction: 'SI', topic: 'vat-reduced-95-social', date: '2026-12-31'});
  assert.equal(social.canIssue, true);
  assert.equal(social.records[0].id, 'SI-vat-reduced-95-social-2026');
  const reverse = legal.resolve({jurisdiction: 'SI', topic: 'vat-reverse-charge-76a', date: '2026-01-01'});
  assert.equal(reverse.records[0].id, 'SI-reverse-charge-76a-2026');
  assert.equal(reverse.canIssue, true);
});

const packClause = id => si2026.find(entry => entry.id === id).clauseText;

function invoice(overrides) {
  return Object.assign({
    jurisdiction: 'SI',
    date: '2026-06-15',
    documentKind: 'invoice',
    regime: 'STANDARD',
    rateBps: 2200,
    netCents: 10000
  }, overrides || {});
}

const reverseContext = {
  customerCountry: 'SI',
  customerVatId: 'SI12345678',
  fursStatus: 'regular-si',
  propertyAddress: 'Slovenska cesta 1, Ljubljana',
  supplyType: 'install_with_material'
};

function socialContext(overrides) {
  return Object.assign({
    customerCountry: 'SI',
    isInvestor: true,
    isSubcontractor: false,
    permanentResidence: true,
    buildingType: 'flat',
    areaM2: 80,
    workType: 'new_build'
  }, overrides || {});
}

test('calculateVat rounds half-up away from zero with BigInt cents', () => {
  assert.equal(engine.RULE_VERSION, 'SI-2026');
  assert.deepEqual(engine.REGIMES, [
    'STANDARD', 'REDUCED_95', 'REDUCED_5', 'REVERSE_CHARGE_76A', 'EXEMPT', 'OUT_OF_SCOPE'
  ]);
  assert.deepEqual(engine.DOCUMENT_KINDS, ['invoice', 'advance', 'credit_note', 'proforma']);
  assert.equal(Object.isFrozen(engine.REGIMES), true);
  assert.equal(Object.isFrozen(engine.DOCUMENT_KINDS), true);
  assert.throws(() => { engine.REGIMES.push('LOCAL'); }, TypeError);

  assert.deepEqual(engine.calculateVat(10000, 2200), {netCents: 10000, rateBasisPoints: 2200, vatCents: 2200, grossCents: 12200});
  assert.deepEqual(engine.calculateVat(10000, 950), {netCents: 10000, rateBasisPoints: 950, vatCents: 950, grossCents: 10950});
  assert.deepEqual(engine.calculateVat(25, 2200), {netCents: 25, rateBasisPoints: 2200, vatCents: 6, grossCents: 31});
  assert.deepEqual(engine.calculateVat(-25, 2200), {netCents: -25, rateBasisPoints: 2200, vatCents: -6, grossCents: -31});
  assert.equal(engine.calculateVat(1, 5000).vatCents, 1);
  assert.equal(engine.calculateVat(-1, 5000).vatCents, -1);
  assert.equal(engine.calculateVat(1, 2200).vatCents, 0);
  assert.equal(engine.calculateVat(0, 2200).vatCents, 0);
  assert.equal(engine.calculateVat(80, 10000).vatCents, 80);
  assert.equal(engine.calculateVat(-80, 0).vatCents, 0);
  assert.equal(engine.calculateVat(100, 950).vatCents, 10);
  for (const net of [1, 25, 101, 999]) {
    for (const rate of [0, 500, 950, 2200, 10000]) {
      const positive = engine.calculateVat(net, rate);
      const negative = engine.calculateVat(-net, rate);
      assert.equal(negative.vatCents, positive.vatCents === 0 ? 0 : -positive.vatCents);
      assert.equal(negative.grossCents, positive.grossCents === 0 ? 0 : -positive.grossCents);
    }
  }
  assert.equal(engine.calculateVat(-0, 2200).vatCents, 0);
  assert.equal(engine.calculateVat(-0, 2200).grossCents, 0);
  for (const net of [1.5, NaN, Infinity, -Infinity, '100', null, undefined, 1n]) {
    assert.throws(() => engine.calculateVat(net, 2200), TypeError);
  }
  for (const rate of [10001, -1, 22.5, 2200.5, NaN, '2200']) {
    assert.throws(() => engine.calculateVat(100, rate), TypeError);
  }
  const source = fs.readFileSync(path.join(__dirname, '../server/legal/engine.js'), 'utf8');
  assert.equal(/fetch\s*\(|axios|http\.request|https\.request|net\.connect/.test(source), false);
});

test('calculateGroupedTotals rounds each rate bucket once and keeps reverse charge informative', () => {
  const split = engine.calculateGroupedTotals([
    {regime: 'STANDARD', rateBps: 2200, netCents: 25},
    {regime: 'standard', rateBps: 2200, netCents: 25},
    {regime: 'REDUCED_95', rateBps: 950, netCents: 100}
  ]);
  assert.equal(engine.calculateVat(25, 2200).vatCents * 2, 12);
  assert.equal(split.vatCents, 21);
  assert.deepEqual(split.buckets.map(bucket => ({
    regime: bucket.regime,
    rateBps: bucket.rateBps,
    netCents: bucket.netCents,
    vatCents: bucket.vatCents
  })), [
    {regime: 'REDUCED_95', rateBps: 950, netCents: 100, vatCents: 10},
    {regime: 'STANDARD', rateBps: 2200, netCents: 50, vatCents: 11}
  ]);
  assert.equal(split.netCents, 150);
  assert.equal(split.grossCents, 171);
  assert.equal(split.informativeVatCents, 0);

  const credit = engine.calculateGroupedTotals([
    {regime: 'STANDARD', rateBps: 2200, netCents: -25},
    {regime: 'STANDARD', rateBps: 2200, netCents: -25}
  ]);
  assert.equal(credit.netCents, -50);
  assert.equal(credit.vatCents, -11);
  assert.equal(credit.grossCents, -61);

  const mixedSign = engine.calculateGroupedTotals([
    {regime: 'STANDARD', rateBps: 2200, netCents: 25},
    {regime: 'STANDARD', rateBps: 2200, netCents: -50}
  ]);
  assert.equal(mixedSign.netCents, -25);
  assert.equal(mixedSign.vatCents, -6);

  const reverse = engine.calculateGroupedTotals([
    {regime: 'reverse', rateBps: 2200, netCents: 10000},
    {regime: 'EXEMPT', rateBps: 0, netCents: 500}
  ]);
  assert.equal(reverse.vatCents, 0);
  assert.equal(reverse.informativeVatCents, 2200);
  assert.equal(reverse.grossCents, 10500);
  assert.equal(reverse.buckets[1].regime, 'REVERSE_CHARGE_76A');
  assert.equal(reverse.buckets[1].vatCents, 0);
  assert.equal(reverse.buckets[1].informativeVatCents, 2200);
  assert.deepEqual(engine.calculateGroupedTotals([]), {
    netCents: 0, vatCents: 0, grossCents: 0, informativeVatCents: 0, buckets: []
  });

  const lines = [{regime: 'STANDARD', rateBps: 2200, netCents: 25}];
  const before = JSON.parse(JSON.stringify(lines));
  engine.calculateGroupedTotals(lines);
  assert.deepEqual(lines, before);
  assert.throws(() => engine.calculateGroupedTotals([{regime: '__proto__', rateBps: 2200, netCents: 100}]), TypeError);
  assert.equal(Object.prototype.polluted, undefined);
  const inherited = Object.create({regime: 'STANDARD', rateBps: 2200, netCents: 100});
  assert.throws(() => engine.calculateGroupedTotals([inherited]), TypeError);
  assert.throws(() => engine.calculateGroupedTotals({length: 1}), TypeError);
});

test('standard and proforma issue only inside an approved SI rule, and exempt fails closed', () => {
  const standard = engine.evaluateTaxRule(invoice());
  assert.equal(standard.ok, true);
  assert.equal(standard.canIssue, true);
  assert.equal(standard.requiresReview, false);
  assert.equal(standard.ruleId, 'SI-vat-rates-2026');
  assert.equal(standard.ruleVersion, 'SI-2026');
  assert.equal(standard.vatCents, 2200);
  assert.equal(standard.grossCents, 12200);
  assert.equal(standard.informativeVatCents, 0);
  assert.equal(standard.clauseText, packClause('SI-vat-rates-2026'));
  assert.equal(standard.buckets.length, 1);
  assert.ok(standard.sources.every(url => url.startsWith('https://')));
  assert.throws(() => { standard.canIssue = false; }, TypeError);

  const aliased = engine.evaluateTaxRule(invoice({regime: 'standard', documentKind: 'proforma'}));
  assert.equal(aliased.canIssue, true);
  assert.equal(aliased.documentKind, 'proforma');
  assert.equal(aliased.regime, 'STANDARD');
  assert.deepEqual(engine.review(invoice()), standard);

  const exempt = engine.evaluateTaxRule(invoice({regime: 'exempt', rateBps: 0, netCents: 5000}));
  assert.equal(exempt.ok, false);
  assert.equal(exempt.canIssue, false);
  assert.equal(exempt.requiresReview, true);
  assert.equal(exempt.regime, 'EXEMPT');
  assert.equal(exempt.vatCents, 0);
  assert.equal(exempt.grossCents, 5000);
  assert.equal(exempt.informativeVatCents, 0);
  assert.deepEqual(exempt.issues, ['unapproved-rule']);
  assert.equal(exempt.clauseText, 'DDV ni obračunan na podlagi 1. odstavka 94. člena ZDDV-1.');
  assert.equal(exempt.ruleId, 'SI-small-business-94-2026');
  assert.equal(engine.evaluateTaxRule(invoice({regime: 'EXEMPT', rateBps: 2200})).canIssue, false);
  assert.ok(engine.evaluateTaxRule(invoice({regime: 'EXEMPT', rateBps: 2200})).issues.includes('rate-regime-mismatch'));

  const outside = engine.evaluateTaxRule(invoice({regime: 'OUT_OF_SCOPE', rateBps: 0}));
  assert.equal(outside.canIssue, false);
  assert.ok(outside.issues.includes('out-of-scope-unverified'));
  assert.equal(engine.evaluateTaxRule(invoice({regime: 'OUT_OF_SCOPE', rateBps: 2200})).canIssue, false);

  const mismatch = engine.evaluateTaxRule(invoice({rateBps: 950}));
  assert.equal(mismatch.canIssue, false);
  assert.deepEqual(mismatch.issues, ['rate-regime-mismatch']);
  assert.equal(engine.evaluateTaxRule(invoice({date: '2027-06-15'})).canIssue, false);
  assert.ok(engine.evaluateTaxRule(invoice({date: '2027-06-15'})).issues.includes('unapproved-rule'));
  assert.equal(engine.evaluateTaxRule(invoice({date: '2026-02-30'})).canIssue, false);
  assert.deepEqual(engine.evaluateTaxRule(invoice({date: '2026-02-30'})).issues, ['invalid-date']);
  for (const code of ['AT', 'DE', 'HR', 'IT', 'si', 'constructor']) {
    const foreign = engine.evaluateTaxRule(invoice({jurisdiction: code}));
    assert.equal(foreign.canIssue, false);
    assert.deepEqual(foreign.issues, ['unsupported-jurisdiction']);
    assert.equal(foreign.clauseText, '');
  }
  const abroad = engine.evaluateTaxRule(invoice({context: {customerCountry: 'DE'}}));
  assert.equal(abroad.canIssue, false);
  assert.ok(abroad.issues.includes('customer-country'));
  assert.equal(engine.evaluateTaxRule(invoice({context: {customerCountry: 'SI'}})).canIssue, true);
  assert.equal(engine.evaluateTaxRule(invoice({regime: 'nope', netCents: 1.2})).canIssue, false);
});

test('reverse charge issues only for two regular SI taxpayers and an in-scope supply', () => {
  const issued = engine.evaluateTaxRule(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10000,
    context: reverseContext
  }));
  assert.equal(issued.canIssue, true);
  assert.equal(issued.vatCents, 0);
  assert.equal(issued.grossCents, 10000);
  assert.equal(issued.informativeVatCents, 2200);
  assert.equal(issued.clauseText, 'Obrnjena davčna obveznost – DDV ni obračunan na podlagi 76.a člena ZDDV-1.');
  assert.equal(issued.ruleId, 'SI-reverse-charge-76a-2026');
  assert.equal(issued.buckets[0].informativeVatCents, 2200);

  const basic = engine.evaluateTaxRule(invoice({
    regime: 'reverse',
    rateBps: 950,
    netCents: 10000,
    context: Object.assign({}, reverseContext, {supplyType: 'basic_programming'})
  }));
  assert.equal(basic.canIssue, true);
  assert.equal(basic.vatCents, 0);
  assert.equal(basic.informativeVatCents, 950);
  assert.equal(basic.regime, 'REVERSE_CHARGE_76A');

  for (const fursStatus of ['P', 'atypical', 'unverified', undefined]) {
    const rejected = engine.evaluateTaxRule(invoice({
      regime: 'reverse',
      context: Object.assign({}, reverseContext, {fursStatus})
    }));
    assert.equal(rejected.canIssue, false);
    assert.ok(rejected.issues.includes('reverse-charge-furs-status'));
  }
  const supplyOnly = engine.evaluateTaxRule(invoice({
    regime: 'reverse',
    context: Object.assign({}, reverseContext, {supplyType: 'supply_only'})
  }));
  assert.equal(supplyOnly.canIssue, false);
  assert.equal(supplyOnly.requiresReview, true);
  assert.ok(supplyOnly.issues.includes('reverse-charge-supply-only'));
  assert.equal(supplyOnly.vatCents, 0);
  assert.equal(supplyOnly.informativeVatCents, 2200);

  const advanced = engine.evaluateTaxRule(invoice({
    regime: 'reverse',
    context: Object.assign({}, reverseContext, {supplyType: 'advanced_programming'})
  }));
  assert.equal(advanced.canIssue, false);
  assert.ok(advanced.issues.includes('reverse-charge-advanced-programming'));

  for (const customerVatId of ['SI1234567', 'SI123456789', 'si12345678', 'ATU12345678', '']) {
    const rejected = engine.evaluateTaxRule(invoice({
      regime: 'reverse',
      context: Object.assign({}, reverseContext, {customerVatId})
    }));
    assert.equal(rejected.canIssue, false);
    assert.ok(rejected.issues.includes('reverse-charge-vat-id'));
  }
  const noAddress = engine.evaluateTaxRule(invoice({
    regime: 'reverse',
    context: Object.assign({}, reverseContext, {propertyAddress: '   '})
  }));
  assert.equal(noAddress.canIssue, false);
  assert.ok(noAddress.issues.includes('reverse-charge-property'));
  assert.equal(engine.evaluateTaxRule(invoice({regime: 'reverse', rateBps: 500, context: reverseContext})).canIssue, false);

  const inherited = Object.create({
    customerVatId: 'SI12345678',
    fursStatus: 'regular-si',
    propertyAddress: 'Slovenska cesta 1',
    supplyType: 'install_with_material'
  });
  const hidden = engine.evaluateTaxRule(invoice({regime: 'reverse', context: inherited}));
  assert.equal(hidden.canIssue, false);
  assert.ok(hidden.issues.includes('reverse-charge-vat-id'));
  assert.ok(hidden.issues.includes('reverse-charge-furs-status'));
});

test('9.5 percent social housing can issue and private housing stays inside renovation and 50 percent material', () => {
  const social = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    netCents: 10000,
    context: socialContext()
  }));
  assert.equal(social.canIssue, true);
  assert.equal(social.vatCents, 950);
  assert.equal(social.grossCents, 10950);
  assert.equal(social.ruleId, 'SI-vat-reduced-95-social-2026');
  assert.equal(social.clauseText, packClause('SI-vat-reduced-95-social-2026'));
  assert.equal(Object.prototype.hasOwnProperty.call(socialContext(), 'customerDeclaration'), false);

  const boundary = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({buildingType: 'house', areaM2: 250, workType: 'renovation'})
  }));
  assert.equal(boundary.canIssue, true);
  assert.equal(boundary.ruleId, 'SI-vat-reduced-95-social-2026');

  const privateOk = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({areaM2: 121, workType: 'renovation', materialSharePct: 50})
  }));
  assert.equal(privateOk.canIssue, true);
  assert.equal(privateOk.ruleId, 'SI-vat-reduced-95-private-2026');
  assert.equal(privateOk.clauseText, packClause('SI-vat-reduced-95-private-2026'));

  const zeroMaterial = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({buildingType: 'house', areaM2: 251, workType: 'renovation', materialSharePct: 0})
  }));
  assert.equal(zeroMaterial.canIssue, true);

  const tooMuchMaterial = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({areaM2: 121, workType: 'renovation', materialSharePct: 50.01})
  }));
  assert.equal(tooMuchMaterial.canIssue, false);
  assert.ok(tooMuchMaterial.issues.includes('reduced-95-material-share'));

  const newPrivate = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({areaM2: 180, workType: 'new_build', materialSharePct: 10})
  }));
  assert.equal(newPrivate.canIssue, false);
  assert.ok(newPrivate.issues.includes('reduced-95-private-new-build'));

  const subcontractor = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({isSubcontractor: true, isInvestor: true})
  }));
  assert.equal(subcontractor.canIssue, false);
  assert.ok(subcontractor.issues.includes('reduced-95-subcontractor'));
  const notInvestor = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({isInvestor: false})
  }));
  assert.equal(notInvestor.canIssue, false);
  assert.ok(notInvestor.issues.includes('reduced-95-not-investor'));

  const goods = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({supplyType: 'supply_only'})
  }));
  assert.equal(goods.canIssue, false);
  assert.ok(goods.issues.includes('reduced-95-supply-only'));

  for (const context of [
    socialContext({permanentResidence: false}),
    socialContext({buildingType: 'apartment'}),
    socialContext({areaM2: 0}),
    socialContext({areaM2: Infinity}),
    socialContext({areaM2: '80'}),
    socialContext({workType: 'repair'}),
    socialContext({areaM2: 140, workType: 'renovation', materialSharePct: NaN}),
    socialContext({areaM2: 140, workType: 'renovation', materialSharePct: '40'})
  ]) {
    assert.equal(engine.evaluateTaxRule(invoice({regime: 'REDUCED_95', rateBps: 950, context})).canIssue, false);
  }
  assert.equal(engine.evaluateTaxRule(invoice({regime: 'REDUCED_95', rateBps: 2200, context: socialContext()})).canIssue, false);
});

test('locked 5 percent, advances, credit notes, grouped lines and prototype keys stay fail-closed', () => {
  const reduced5 = engine.evaluateTaxRule(invoice({regime: 'REDUCED_5', rateBps: 500, netCents: 10000}));
  assert.equal(reduced5.ok, false);
  assert.equal(reduced5.canIssue, false);
  assert.equal(reduced5.requiresReview, true);
  assert.ok(reduced5.issues.includes('reduced-5-locked'));
  assert.equal(reduced5.ruleId, 'SI-vat-5-locked-2026');
  assert.equal(reduced5.vatCents, 500);

  const advance = engine.evaluateTaxRule(invoice({
    documentKind: 'advance',
    context: {paymentReceivedDate: '2026-03-01'}
  }));
  assert.equal(advance.canIssue, true);
  assert.equal(advance.documentKind, 'advance');
  const unpaid = engine.evaluateTaxRule(invoice({documentKind: 'advance', context: {}}));
  assert.equal(unpaid.canIssue, false);
  assert.ok(unpaid.issues.includes('advance-payment-date'));
  const badPaid = engine.evaluateTaxRule(invoice({
    documentKind: 'advance',
    context: {paymentReceivedDate: '2026-02-30'}
  }));
  assert.equal(badPaid.canIssue, false);
  const nextYearAdvance = engine.evaluateTaxRule(invoice({
    documentKind: 'advance',
    date: '2026-12-20',
    context: {paymentReceivedDate: '2027-01-15'}
  }));
  assert.equal(nextYearAdvance.canIssue, false);
  assert.ok(nextYearAdvance.issues.includes('unapproved-rule'));

  const credit = engine.evaluateTaxRule(invoice({
    documentKind: 'credit_note',
    netCents: -4000,
    context: {originalDocNumber: 'RA-2026-001', originalRuleVersion: 'SI-2026'}
  }));
  assert.equal(credit.canIssue, true);
  assert.equal(credit.vatCents, -880);
  assert.equal(credit.grossCents, -4880);
  assert.equal(credit.ruleId, 'SI-vat-rates-2026');
  const missingOriginal = engine.evaluateTaxRule(invoice({
    documentKind: 'credit_note',
    netCents: -4000,
    context: {originalDocNumber: 'RA-2026-001'}
  }));
  assert.equal(missingOriginal.canIssue, false);
  assert.ok(missingOriginal.issues.includes('credit-note-original'));

  const grouped = engine.evaluateTaxRule(invoice({
    netCents: 999999,
    lines: [
      {regime: 'STANDARD', rateBps: 2200, netCents: 25},
      {regime: 'STANDARD', rateBps: 2200, netCents: 25}
    ]
  }));
  assert.equal(grouped.canIssue, true);
  assert.equal(grouped.netCents, 50);
  assert.equal(grouped.vatCents, 11);
  assert.equal(grouped.buckets.length, 1);

  const mixed = engine.evaluateTaxRule(invoice({
    lines: [
      {regime: 'STANDARD', rateBps: 2200, netCents: 10000},
      {regime: 'reverse', rateBps: 2200, netCents: 10000},
      {regime: 'REDUCED_95', rateBps: 950, netCents: 10000}
    ],
    context: Object.assign({}, reverseContext, socialContext())
  }));
  assert.equal(mixed.canIssue, true);
  assert.equal(mixed.regime, null);
  assert.equal(mixed.netCents, 30000);
  assert.equal(mixed.vatCents, 2200 + 950);
  assert.equal(mixed.informativeVatCents, 2200);
  assert.equal(mixed.grossCents, 10000 + 2200 + 10000 + 10000 + 950);
  assert.ok(mixed.ruleId.split(',').includes('SI-reverse-charge-76a-2026'));
  assert.ok(mixed.ruleId.split(',').includes('SI-vat-reduced-95-social-2026'));

  const creditLines = engine.evaluateTaxRule(invoice({
    documentKind: 'credit_note',
    lines: [
      {regime: 'STANDARD', rateBps: 2200, netCents: -25},
      {regime: 'STANDARD', rateBps: 2200, netCents: -25}
    ],
    context: {originalDocNumber: 'RA-2026-001', originalRuleVersion: engine.RULE_VERSION}
  }));
  assert.equal(creditLines.canIssue, true);
  assert.equal(creditLines.vatCents, -11);

  const lockedLine = engine.evaluateTaxRule(invoice({
    lines: [
      {regime: 'STANDARD', rateBps: 2200, netCents: 1000},
      {regime: 'REDUCED_5', rateBps: 500, netCents: 1000}
    ]
  }));
  assert.equal(lockedLine.canIssue, false);
  assert.ok(lockedLine.issues.includes('reduced-5-locked'));

  const inherited = Object.create({
    jurisdiction: 'SI',
    date: '2026-06-15',
    regime: 'STANDARD',
    rateBps: 2200,
    netCents: 1000
  });
  assert.equal(engine.evaluateTaxRule(inherited).canIssue, false);
  const evil = JSON.parse('{"jurisdiction":"SI","date":"2026-06-15","regime":"STANDARD","rateBps":2200,"netCents":1000,"__proto__":{"canIssue":true}}');
  assert.equal(engine.evaluateTaxRule(evil).canIssue, true);
  assert.equal(Object.prototype.canIssue, undefined);
  assert.equal(engine.evaluateTaxRule(invoice({documentKind: 'INVOICE'})).canIssue, false);
  assert.equal(engine.evaluateTaxRule(invoice({lines: []})).canIssue, false);
  assert.equal(engine.evaluateTaxRule(null).canIssue, false);
});
