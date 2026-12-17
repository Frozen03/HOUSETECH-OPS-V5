'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createRegistry} = require('../server/legal/registry');
const jurisdictions = require('../server/legal/jurisdictions.json');
const si2026 = require('../server/legal/si-2026.json');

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

test('si-2026.json loads as approved national rules and keeps 2027 and cross-border in draft', () => {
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

