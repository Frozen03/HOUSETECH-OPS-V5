'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const advisory = require('../server/legal/advisory');
const engine = require('../server/legal/engine');
const {review, assertReview, reviewWithLegal} = require('../server/review-core');

const DATE = '2026-06-15';
const validDate = value => value === DATE;
const HIT_KEYS = ['article', 'excerpt', 'requiresReview', 'ruleId', 'source', 'sourceUrl', 'status', 'topic', 'uncertainty', 'validFrom', 'validUntil'];
const CONTEXT_KEYS = ['canIssue', 'citations', 'excerpt', 'ok', 'requiresReview', 'ruleVersion', 'source', 'sources', 'uncertainty'];
const CITATION_KEYS = ['article', 'excerpt', 'ruleId', 'source', 'sourceUrl', 'status'];

const reverseContext = {
  customerCountry: 'SI',
  customerVatId: 'SI12345678',
  fursStatus: 'regular-si',
  propertyAddress: 'Slovenska cesta 1, Ljubljana',
  supplyType: 'install_with_material'
};

function socialContext() {
  return {
    customerCountry: 'SI',
    isInvestor: true,
    isSubcontractor: false,
    permanentResidence: true,
    buildingType: 'flat',
    areaM2: 80,
    workType: 'new_build'
  };
}

function receivedRow(overrides) {
  return Object.assign({
    supplier: 'Test',
    no: '1',
    date: DATE,
    net: 100,
    vatAmount: 22,
    amount: 122
  }, overrides || {});
}

function assertCited(hit) {
  assert.equal(typeof hit, 'object');
  assert.deepEqual(Object.keys(hit).sort(), HIT_KEYS);
  assert.equal(typeof hit.ruleId, 'string');
  assert.equal(typeof hit.topic, 'string');
  assert.equal(typeof hit.article, 'string');
  assert.equal(typeof hit.source, 'string');
  assert.equal(hit.source.includes(hit.article), true);
  assert.equal(hit.source.includes(' — '), true);
  assert.equal(hit.source.includes(hit.sourceUrl), true);
  assert.equal(hit.sourceUrl.startsWith('https://'), true);
  assert.equal(typeof hit.excerpt, 'string');
  assert.equal(hit.excerpt.length > 0, true);
  assert.equal(typeof hit.uncertainty, 'string');
  assert.equal(typeof hit.requiresReview, 'boolean');
  assert.equal(hit.requiresReview, hit.uncertainty !== '');
  assert.equal(Object.isFrozen(hit), true);
}

function assertClosed(result, pattern) {
  assert.equal(result.ok, false);
  assert.equal(result.canIssue, false);
  assert.equal(result.requiresReview, true);
  assert.equal(result.ruleVersion, 'SI-2026');
  assert.equal(typeof result.uncertainty, 'string');
  assert.equal(result.uncertainty.length > 0, true);
  assert.match(result.uncertainty, pattern);
  assert.equal(Object.isFrozen(result), true);
}

test('local search cites 22 percent, 9.5 percent, 76.a, advance and credit notes', () => {
  assert.equal(advisory.RULE_VERSION, 'SI-2026');
  assert.equal(advisory.RULE_VERSION, engine.RULE_VERSION);

  const standard = advisory.searchOfficialSources({query: '22 %', date: DATE, jurisdiction: 'SI'});
  assert.equal(standard.length >= 1, true);
  standard.forEach(assertCited);
  assert.equal(standard.some(hit => hit.ruleId === 'SI-vat-rates-2026'), true);
  const rates = standard.find(hit => hit.ruleId === 'SI-vat-rates-2026');
  assert.match(rates.excerpt, /22 %/);
  assert.match(rates.source, /ZDDV-1 čl\. 41 — https:\/\/pisrs\.si\//);
  assert.equal(rates.status, 'approved');
  assert.equal(rates.requiresReview, false);
  assert.equal(rates.uncertainty, '');
  assert.equal(standard.some(hit => hit.ruleId === 'SI-2027-pending'), false);

  for (const query of ['9.5 %', '9,5 %', '9.5%']) {
    const reduced = advisory.searchOfficialSources({query, date: DATE});
    reduced.forEach(assertCited);
    assert.equal(reduced.some(hit => hit.ruleId === 'SI-vat-reduced-95-social-2026'), true, query);
    assert.equal(reduced.some(hit => hit.ruleId === 'SI-vat-reduced-95-private-2026'), true, query);
    reduced.filter(hit => hit.topic.startsWith('vat-reduced-95')).forEach(hit => {
      assert.match(hit.excerpt, /9,5 %/);
      assert.equal(hit.requiresReview, false);
      assert.equal(hit.uncertainty, '');
    });
  }

  const reverse = advisory.searchOfficialSources({query: '76.a', date: DATE});
  assert.equal(reverse.some(hit => hit.ruleId === 'SI-reverse-charge-76a-2026'), true);
  const reverseHit = reverse.find(hit => hit.ruleId === 'SI-reverse-charge-76a-2026');
  assert.match(reverseHit.source, /ZDDV-1 čl\. 76\.a/);
  assert.match(reverseHit.source, /https:\/\/pisrs\.si\//);
  assert.match(reverseHit.excerpt, /76\.a/);
  assert.equal(reverseHit.requiresReview, false);
  assert.equal(reverseHit.uncertainty, '');

  const advance = advisory.searchOfficialSources({query: 'advance', topic: 'advance', date: DATE});
  assert.equal(advance.length, 1);
  assert.equal(advance[0].ruleId, 'SI-advance-33-2026');
  assert.match(advance[0].article, /33/);
  assert.match(advance[0].excerpt, /predplačil/i);
  assert.equal(advance[0].requiresReview, false);

  const credit = advisory.searchOfficialSources({query: 'credit_note', date: DATE});
  assert.equal(credit.length, 1);
  assert.equal(credit[0].ruleId, 'SI-credit-note-39-2026');
  assert.equal(credit[0].topic, 'credit-note');
  assert.match(credit[0].excerpt, /39/);
  assert.equal(credit[0].requiresReview, false);
  assert.equal(credit[0].uncertainty, '');

  const again = advisory.searchOfficialSources({query: '9,5 %', date: DATE, limit: 1});
  assert.equal(again.length, 1);
  assert.equal(again[0].ruleId, 'SI-vat-rates-2026');
  assert.deepEqual(
    advisory.searchOfficialSources({query: '22 %', date: DATE}).map(hit => hit.ruleId),
    advisory.searchOfficialSources({query: '22 %', date: DATE}).map(hit => hit.ruleId)
  );
});

test('legalContext maps approved kinds to official SI-2026 citations', () => {
  const vat = advisory.legalContext('vat', {jurisdiction: 'SI', date: DATE});
  assert.deepEqual(Object.keys(vat).sort(), CONTEXT_KEYS);
  assert.equal(vat.ok, true);
  assert.equal(vat.canIssue, true);
  assert.equal(vat.requiresReview, false);
  assert.equal(vat.uncertainty, '');
  assert.equal(vat.ruleVersion, 'SI-2026');
  assert.match(vat.source, /ZDDV-1 čl\. 41 — https:\/\/pisrs\.si\//);
  assert.match(vat.excerpt, /22 %/);
  assert.equal(vat.sources.length > 0, true);
  vat.sources.forEach(url => {
    assert.equal(url.startsWith('https://'), true);
    assert.equal(new URL(url).protocol, 'https:');
  });
  assert.equal(vat.citations.length >= 1, true);
  assert.deepEqual(Object.keys(vat.citations[0]).sort(), CITATION_KEYS);
  assert.equal(vat.citations[0].ruleId, 'SI-vat-rates-2026');
  assert.equal(vat.citations[0].status, 'approved');
  assert.throws(() => { vat.canIssue = false; }, TypeError);
  assert.throws(() => { vat.citations.push({}); }, TypeError);

  const invoice = advisory.legalContext('invoice', {date: DATE});
  assert.equal(invoice.canIssue, true);
  assert.equal(invoice.uncertainty, '');
  assert.equal(invoice.ruleId, undefined);
  assert.match(invoice.source, /41/);

  const proforma = advisory.legalContext('proforma', {date: DATE, jurisdiction: 'SI'});
  assert.equal(proforma.canIssue, true);
  assert.equal(proforma.requiresReview, false);
  assert.match(proforma.source, /https:\/\/pisrs\.si\//);

  const social = advisory.legalContext('reduced_95', {date: DATE, jurisdiction: 'SI', context: socialContext()});
  assert.equal(social.canIssue, true);
  assert.equal(social.requiresReview, false);
  assert.equal(social.uncertainty, '');
  assert.equal(social.citations[0].ruleId, 'SI-vat-reduced-95-social-2026');
  assert.match(social.excerpt, /9,5 %/);
  assert.match(social.source, /54/);

  const reverse = advisory.legalContext('reverse_charge', {date: DATE, context: reverseContext});
  assert.equal(reverse.canIssue, true);
  assert.equal(reverse.requiresReview, false);
  assert.equal(reverse.uncertainty, '');
  assert.match(reverse.source, /ZDDV-1 čl\. 76\.a/);
  assert.match(reverse.source, /https:\/\/pisrs\.si\//);
  assert.match(reverse.excerpt, /76\.a/);
  assert.equal(reverse.citations[0].status, 'approved');

  const advance = advisory.legalContext('advance', {
    date: DATE,
    context: {paymentReceivedDate: '2026-03-01'}
  });
  assert.equal(advance.canIssue, true);
  assert.equal(advance.requiresReview, false);
  assert.equal(advance.uncertainty, '');
  assert.match(advance.source, /ZDDV-1 čl\. 33\(5\) in 33\.a — https:\/\/pisrs\.si\//);
  assert.match(advance.excerpt, /predplačil/i);

  const credit = advisory.legalContext('credit_note', {
    date: DATE,
    context: {originalDocNumber: 'RA-2026-001', originalRuleVersion: 'SI-2026'}
  });
  assert.equal(credit.canIssue, true);
  assert.equal(credit.requiresReview, false);
  assert.equal(credit.uncertainty, '');
  assert.match(credit.source, /39/);
  assert.match(credit.excerpt, /Dobropis|39/);
});

test('reviewWithLegal keeps review issues and attaches the advisory', () => {
  const row = receivedRow();
  assert.equal(review('received', row, validDate).length, 0);
  assert.doesNotThrow(() => assertReview('received', row, validDate));
  const catalog = {name: 'Test', uom: 'm', kind: 'MATERIAL', proposedPrice: 0};
  assert.equal(review('catalog', catalog, validDate).length, 0);
  assert.throws(() => assertReview('received', {no: '1', date: DATE, net: 100, vatAmount: 22, amount: 122}, validDate), /supplier: Obvezen podatek/);

  const clean = reviewWithLegal('received', row, validDate);
  assert.equal(clean.ok, true);
  assert.equal(clean.requiresReview, false);
  assert.equal(clean.uncertainty, '');
  assert.deepEqual(clean.issues, []);
  assert.equal(clean.advisory.ok, true);
  assert.equal(clean.advisory.canIssue, true);
  assert.equal(clean.source, clean.advisory.source);
  assert.equal(clean.excerpt, clean.advisory.excerpt);
  assert.match(clean.source, /82/);
  assert.match(clean.excerpt, /82/);
  assert.equal(clean.advisory.ruleVersion, 'SI-2026');

  const bad = receivedRow({supplier: ''});
  const broken = reviewWithLegal('received', bad, validDate);
  assert.deepEqual(broken.issues, review('received', bad, validDate));
  assert.equal(broken.ok, false);
  assert.equal(broken.requiresReview, true);
  assert.match(broken.uncertainty, /supplier: Obvezen podatek/);

  const advanceOptions = {jurisdiction: 'SI', date: DATE, context: {paymentReceivedDate: '2026-03-01'}};
  const advanceAdvisory = advisory.legalContext('advance', advanceOptions);
  const advanceRow = {date: DATE, paidDate: '2026-03-01'};
  const advanceReview = review('advance', advanceRow, validDate);
  const advanceCombined = reviewWithLegal('advance', advanceRow, validDate, advanceOptions);
  assert.deepEqual(advanceCombined.issues, advanceReview);
  assert.equal(advanceCombined.advisory.canIssue, advanceAdvisory.canIssue);
  assert.equal(advanceCombined.advisory.source, advanceAdvisory.source);
  assert.equal(advanceAdvisory.canIssue, true);
  assert.equal(advanceCombined.ok, false);
  assert.equal(advanceCombined.requiresReview, true);
  assert.equal(advanceCombined.source, advanceAdvisory.source);
  assert.equal(advanceCombined.excerpt, advanceAdvisory.excerpt);

  const catalogCombined = reviewWithLegal('catalog', catalog, validDate);
  assert.equal(catalogCombined.issues.length, 0);
  assert.equal(catalogCombined.ok, false);
  assert.equal(catalogCombined.requiresReview, true);
  assert.equal(catalogCombined.advisory.canIssue, false);
  assert.match(catalogCombined.uncertainty, /Nepodprta/);
});

test('unsupported topics, jurisdictions and draft rules fail closed', () => {
  for (const kind of ['payroll', 'settlement', 'unknown', '__proto__', 'constructor', 'prototype']) {
    const result = advisory.legalContext(kind, {date: DATE, jurisdiction: 'SI'});
    assertClosed(result, kind === '__proto__' || kind === 'constructor' || kind === 'prototype' ? /Neveljavna vrsta/ : /Nepodprta vrsta/);
    assert.equal(result.source, null);
    assert.deepEqual(result.sources, []);
    assert.equal(result.excerpt, '');
  }
  for (const topic of ['payroll', 'settlement', 'unknown-topic']) {
    const hits = advisory.searchOfficialSources({topic, date: DATE});
    assert.equal(hits.length, 1);
    assert.equal(hits[0].requiresReview, true);
    assert.match(hits[0].uncertainty, /Nepodprta tema/);
    assert.equal(hits[0].excerpt, '');
  }
  for (const topic of ['__proto__', 'constructor', 'prototype']) {
    const hits = advisory.searchOfficialSources({topic, query: '22 %'});
    assert.equal(hits[0].requiresReview, true);
    assert.match(hits[0].uncertainty, /Neveljavna tema/);
    assert.equal(Object.prototype.polluted, undefined);
  }
  const polluted = JSON.parse('{"query":"22 %","date":"2026-06-15","__proto__":{"polluted":true,"canIssue":true}}');
  const safe = advisory.searchOfficialSources(polluted);
  assert.equal(safe.some(hit => hit.ruleId === 'SI-vat-rates-2026'), true);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.prototype.canIssue, undefined);
  const pollutedContext = JSON.parse('{"date":"2026-06-15","jurisdiction":"SI","__proto__":{"canIssue":true}}');
  const issued = advisory.legalContext('vat', pollutedContext);
  assert.equal(issued.canIssue, true);
  assert.equal(Object.prototype.canIssue, undefined);

  for (const code of ['AT', 'HR', 'IT']) {
    const result = advisory.legalContext('vat', {jurisdiction: code, date: DATE});
    assertClosed(result, new RegExp(code));
    assert.equal(result.source, null);
    assert.match(result.uncertainty, /Slovenij/);
    const hits = advisory.searchOfficialSources({query: '22 %', jurisdiction: code, date: DATE});
    assert.equal(hits.length, 1);
    assert.equal(hits[0].requiresReview, true);
    assert.match(hits[0].uncertainty, new RegExp(code));
    assert.equal(hits[0].ruleId, null);
    assert.equal(JSON.stringify(hits).includes('SI-vat-rates-2026'), false);
  }

  const exempt = advisory.legalContext('exempt', {date: DATE, jurisdiction: 'SI'});
  assertClosed(exempt, /94/);
  assert.equal(exempt.citations[0].ruleId, 'SI-small-business-94-2026');
  assert.equal(exempt.citations[0].status, 'draft');
  const exemptHits = advisory.searchOfficialSources({topic: 'vat-exempt-94', date: DATE});
  assert.equal(exemptHits.length, 1);
  assert.equal(exemptHits[0].status, 'draft');
  assert.equal(exemptHits[0].requiresReview, true);
  assert.match(exemptHits[0].uncertainty, /94/);

  const nextYear = advisory.legalContext('vat', {date: '2027-06-01', jurisdiction: 'SI'});
  assertClosed(nextYear, /2027/);
  assert.equal(nextYear.citations[0].ruleId, 'SI-2027-pending');
  assert.equal(nextYear.citations[0].status, 'draft');
  const nextHits = advisory.searchOfficialSources({topic: 'vat-standard', date: '2027-06-01'});
  assert.equal(nextHits.length, 1);
  assert.equal(nextHits[0].ruleId, 'SI-2027-pending');
  assert.equal(nextHits[0].requiresReview, true);
  assert.match(nextHits[0].uncertainty, /2027/);

  const border = advisory.legalContext('cross_border', {date: DATE, jurisdiction: 'SI'});
  assertClosed(border, /[Čč]ezmej/);
  assert.equal(border.citations[0].status, 'draft');
  assert.equal(border.citations[0].ruleId, 'SI-cross-border-draft-2026');

  const reduced5 = advisory.legalContext('reduced_5', {date: DATE});
  assertClosed(reduced5, /5 %/);
  assert.match(reduced5.uncertainty, /elektroinštalacij/);
  assert.equal(reduced5.citations[0].ruleId, 'SI-vat-5-locked-2026');

  const missingAdvance = advisory.legalContext('advance', {date: DATE});
  assertClosed(missingAdvance, /predplačil/i);
  const missingCredit = advisory.legalContext('credit_note', {date: DATE, context: {}});
  assertClosed(missingCredit, /izvirn/i);
  const missingReverse = advisory.legalContext('reverse_charge', {date: DATE, context: {}});
  assertClosed(missingReverse, /76\.a|DDV|nepremičnin|dobave/);
  const missingHousing = advisory.legalContext('reduced_95', {date: DATE});
  assertClosed(missingHousing, /9,5 %|investitor|bivanje|površin|vrsta/);
  const missingDate = advisory.legalContext('invoice', {jurisdiction: 'SI'});
  assertClosed(missingDate, /Manjka datum/);
  const badDate = advisory.legalContext('vat', {date: '2026-02-30'});
  assertClosed(badDate, /Neveljaven datum/);
});

test('path traversal, absolute paths and symlink escapes are blocked', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'leg05-sources-'));
  const root = path.join(base, 'sources');
  const outside = path.join(base, 'secret.txt');
  fs.mkdirSync(root);
  fs.writeFileSync(outside, 'TRAVERSAL-SECRET-MARKER');
  fs.writeFileSync(path.join(root, 'SI-vat-rates-2026.txt'), 'LOKALNI-URADNI-IZSEK 22 %');
  fs.writeFileSync(path.join(root, 'note.json'), JSON.stringify({
    ruleId: 'SI-advance-33-2026',
    excerpt: 'LOKALNI-AVANS'
  }));
  fs.writeFileSync(path.join(root, 'evil.json'), '{"__proto__":{"polluted":true},"ruleId":"SI-credit-note-39-2026","excerpt":"LOKALNI-DOBROPIS"}');
  fs.symlinkSync(outside, path.join(root, 'escape.txt'));
  fs.mkdirSync(path.join(base, 'outside-dir'));
  fs.writeFileSync(path.join(base, 'outside-dir', 'nope.txt'), 'OUTSIDE-DIR-SECRET');
  fs.symlinkSync(path.join(base, 'outside-dir'), path.join(root, 'linked-dir'));
  const linkedRoot = path.join(base, 'linked-root');
  fs.symlinkSync(root, linkedRoot);

  const local = advisory.searchOfficialSources({query: '22 %', date: DATE, sourcesDir: root});
  assert.equal(local[0].ruleId, 'SI-vat-rates-2026');
  assert.equal(local[0].excerpt, 'LOKALNI-URADNI-IZSEK 22 %');
  assert.equal(JSON.stringify(local).includes('TRAVERSAL-SECRET-MARKER'), false);
  const advance = advisory.searchOfficialSources({query: 'advance', sourcesDir: root, date: DATE});
  assert.equal(advance[0].excerpt, 'LOKALNI-AVANS');
  const credit = advisory.legalContext('credit_note', {
    date: DATE,
    sourcesDir: root,
    context: {originalDocNumber: 'RA-2026-001', originalRuleVersion: 'SI-2026'}
  });
  assert.equal(credit.canIssue, true);
  assert.equal(credit.excerpt, 'LOKALNI-DOBROPIS');
  assert.equal(Object.prototype.polluted, undefined);

  const attempts = [
    {sourcePath: '../secret.txt'},
    {sourcePath: '..\\secret.txt'},
    {sourcePath: 'foo/../../secret.txt'},
    {sourcePath: outside},
    {sourcePath: 'escape.txt'},
    {sourcePath: 'linked-dir/nope.txt'},
    {sourcePath: 'ok\0.txt'},
    {sourcesDir: root + '/../sources'},
    {sourcesDir: linkedRoot},
    {sourcesDir: root + '\0'}
  ];
  for (const attempt of attempts) {
    const input = Object.assign({query: '22 %', date: DATE, sourcesDir: root}, attempt);
    const hits = advisory.searchOfficialSources(input);
    assert.equal(hits.length, 1, JSON.stringify(attempt));
    assert.equal(hits[0].requiresReview, true, JSON.stringify(attempt));
    assert.match(hits[0].uncertainty, /ni dovoljena|ni na voljo|Pregled je obvezen/, JSON.stringify(attempt));
    assert.equal(JSON.stringify(hits).includes('TRAVERSAL-SECRET-MARKER'), false, JSON.stringify(attempt));
    assert.equal(JSON.stringify(hits).includes('OUTSIDE-DIR-SECRET'), false, JSON.stringify(attempt));
    const context = advisory.legalContext('vat', Object.assign({date: DATE, jurisdiction: 'SI'}, input));
    assert.equal(context.canIssue, false, JSON.stringify(attempt));
    assert.equal(context.requiresReview, true, JSON.stringify(attempt));
    assert.match(context.uncertainty, /ni dovoljena|ni na voljo|Pregled je obvezen/);
    assert.equal(JSON.stringify(context).includes('TRAVERSAL-SECRET-MARKER'), false);
    assert.equal(JSON.stringify(context).includes('OUTSIDE-DIR-SECRET'), false);
  }
  fs.rmSync(base, {recursive: true, force: true});
});

test('advisory does not call the network and review-core callers stay compatible', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server/legal/advisory.js'), 'utf8');
  assert.equal(/require\s*\(\s*['"]https?['"]\s*\)/.test(source), false);
  assert.equal(/require\s*\(\s*['"]node:https?['"]\s*\)/.test(source), false);
  assert.equal(/\bfetch\s*\(/.test(source), false);
  assert.equal(/https?\.request\b/.test(source), false);
  assert.equal(/\baxios\b/.test(source), false);
  assert.equal(/\bnet\.connect\b/.test(source), false);
  assert.equal(source.includes("require('http')"), false);
  assert.equal(source.includes('require("http")'), false);
  const calls = [];
  const previous = global.fetch;
  global.fetch = () => {
    calls.push('fetch');
    throw new Error('network');
  };
  try {
    advisory.searchOfficialSources({query: '22 %', date: DATE});
    const result = advisory.legalContext('invoice', {date: DATE, jurisdiction: 'SI'});
    assert.equal(result.canIssue, true);
    reviewWithLegal('received', receivedRow(), validDate);
    assert.equal(calls.length, 0);
  } finally {
    if (previous === undefined) delete global.fetch;
    else global.fetch = previous;
  }
});

test('analysis routes attach read-only legalAdvisory without dropping existing fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leg05-routes-'));
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  let router;
  const context = {
    dataDir: dir,
    auth(req, res, next) { next(); },
    finance(req, res, next) { next(); },
    upload: {single: () => (req, res, next) => next(), array: () => (req, res, next) => next()},
    writeJSON: (file, value) => fs.writeFileSync(file, JSON.stringify(value)),
    catalog: () => ({items: []}),
    materials: () => [],
    projects: () => [],
    users: () => ({}),
    settings: () => ({}),
    jobs: () => [],
    leaves: () => [],
    plannedTasks: () => [],
    todos: () => [],
    customers: () => [],
    docs: () => [],
    drive: {status: () => ({}), personal: {begin() { return {state: '', url: ''}; }}},
    storage: {status: () => ({})}
  };
  try {
    require('../server/v5-routes')({get() {}, use(route, mounted) { if (route === '/finance/v5') router = mounted; }}, context);
    assert.ok(router.stack.filter(layer => !layer.route).length >= 2);

    async function call(routePath, body) {
      let data;
      let status = 200;
      const res = {
        status(code) { status = code; return res; },
        json(payload) { data = payload; return res; },
        sendStatus(code) { status = code; return res; }
      };
      const layer = router.stack.find(item => item.route && item.route.path === routePath);
      await layer.route.stack.at(-1).handle({body, user: {email: 'owner@example.invalid', roles: ['Owner']}}, res);
      return {status, data};
    }

    const interpreted = await call('/interpret', {text: '2 kos montaža vtičnic', includeLabour: false, date: DATE});
    assert.equal(interpreted.status, 200, JSON.stringify(interpreted.data));
    assert.equal(interpreted.data.usedAI, false);
    assert.ok(Array.isArray(interpreted.data.items));
    assert.ok(Array.isArray(interpreted.data.questions));
    assert.equal(interpreted.data.legalAdvisory.ok, true);
    assert.equal(interpreted.data.legalAdvisory.canIssue, true);
    assert.equal(interpreted.data.legalAdvisory.requiresReview, false);
    assert.match(interpreted.data.legalAdvisory.source, /https:\/\/pisrs\.si\//);
    assert.equal(interpreted.data.legalAdvisory.ruleVersion, 'SI-2026');

    const plan = await call('/document-plan',{type:'proforma',text:'2 kos montaža vtičnic',date:DATE});
    assert.equal(plan.status,200);
    assert.ok(plan.data.legalAdvisory.citations[0].excerpt.includes('22 %'));
    const unknown = await call('/document-plan',{type:'offer',text:'1 kabel',jurisdiction:'???',date:DATE});
    assert.equal(unknown.data.legalAdvisory.requiresReview,true);
    const imported = await call('/documents/import', {});
    assert.equal(imported.status, 200, JSON.stringify(imported.data));
    assert.deepEqual(imported.data.items, []);
    assert.ok(Array.isArray(imported.data.proposals));
    assert.ok(Array.isArray(imported.data.errors));
    assert.equal(imported.data.legalAdvisory.requiresReview, true);
    assert.equal(imported.data.legalAdvisory.canIssue, false);
    assert.match(imported.data.legalAdvisory.uncertainty, /datum|Pregled je obvezen/);

    const preview = await call('/tax-preview', {
      date: DATE,
      items: [{description: 'Vtičnica', qty: 1, price: 10, taxCategory: 'goods'}],
      taxProfile: {country: 'SI', issuerStatus: 'regular-si', recipientStatus: 'consumer'}
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.items.length, 1);
    assert.equal(preview.data.items[0].tax.vat, 22);
    assert.equal(preview.data.legalAdvisory.canIssue, true);
    assert.equal(preview.data.legalAdvisory.requiresReview, false);

    const foreign = await call('/tax-preview', {
      date: DATE,
      items: [{description: 'Vtičnica', qty: 1, price: 10, taxCategory: 'goods'}],
      taxProfile: {country: 'AT', issuerStatus: 'regular-si', recipientStatus: 'consumer'}
    });
    assert.equal(foreign.status, 200);
    assert.equal(foreign.data.items[0].tax.vat, null);
    assert.equal(foreign.data.legalAdvisory.canIssue, false);
    assert.equal(foreign.data.legalAdvisory.requiresReview, true);
    assert.match(foreign.data.legalAdvisory.uncertainty, /AT|Nepodprta|osnutek|Čezmej|čezmej/);

    const journal = await call('/journal-analysis', {jobIds: [], date: DATE});
    assert.equal(journal.status, 200, JSON.stringify(journal.data));
    assert.deepEqual(journal.data.items, []);
    assert.equal(journal.data.legalAdvisory.canIssue, true);
    assert.equal(journal.data.legalAdvisory.ruleVersion, 'SI-2026');
  } finally {
    process.env.NODE_ENV = previous;
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('LEG-05 bundled text is searchable, cited and cannot turn an uncertain import into an approval',()=>{
  const results=advisory.searchOfficialSources({query:'delovne dni oziroma delovne ure',date:DATE});
  assert.equal(results[0].ruleId,'SI-absence-2026');
  assert.match(results[0].sourceUrl,/zavarovanec\.zzzs\.si/);
  assert.equal(results[0].requiresReview,true);
  const review=reviewWithLegal('received',receivedRow({currency:'USD'}),validDate);
  assert.equal(review.requiresReview,true);
  assert.ok(review.uncertainty);
  assert.match(reviewWithLegal('received',receivedRow(),validDate).excerpt,/»davčno osnovo«/);
});
