'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const examples = require('../server/legal/examples.json');
const engine = require('../server/legal/engine');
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

const ZAKON = 'https://pisrs.si/pregledPredpisa?id=ZAKO4701';
const PRAVILNIK = 'https://pisrs.si/pregledPredpisa?id=PRAV7542';
const DOCUMENT_KINDS = new Set(['invoice', 'advance', 'credit_note', 'proforma']);
const DECLARATION_KEYS = new Set([
  'customerDeclaration',
  'signedDeclaration',
  'declaration',
  'declarationSigned',
  'investorDeclaration',
  'signedStatement',
  'izjava',
  'podpisanaIzjava'
]);

const REQUIRED_IDS = [
  'standard-22-positive',
  'standard-22-grouped-rounding-139',
  'reduced-95-social-flat-85',
  'reduced-95-social-house-220',
  'reduced-95-private-renovation-material-45',
  'reduced-95-private-renovation-material-55',
  'reduced-95-private-new-build',
  'reduced-95-subcontractor',
  'reduced-95-not-investor',
  'reduced-95-not-permanent-residence',
  'reduced-5-locked',
  'exempt-94-fail-closed',
  'reverse-76a-install-positive',
  'reverse-76a-basic-programming',
  'reverse-76a-advanced-programming',
  'standard-22-advanced-programming',
  'reverse-76a-atypical-p',
  'advance-payment-date-present',
  'advance-payment-date-missing',
  'credit-note-negative-half-rounding',
  'credit-note-original-missing',
  'cross-border-customer-at',
  'cross-border-customer-hr',
  'cross-border-customer-it',
  'jurisdiction-at-unsupported',
  'standard-22-half',
  'renovation-50',
  'five-locked-half',
  'exempt-94-no-proof',
  'reverse-95-housing',
  'programming-alone',
  'advance-after-date',
  'credit-reduced-half'
];

const SOURCES = {
  'standard-22-half': ['ZDDV-1 čl. 41', ZAKON],
  'renovation-50': ['Pravilnik o izvajanju ZDDV-1 čl. 54.a', PRAVILNIK],
  'five-locked-half': ['ZDDV-1 čl. 41; Priloga IV', ZAKON],
  'exempt-94-no-proof': ['ZDDV-1 čl. 94', ZAKON],
  'reverse-95-housing': ['ZDDV-1 čl. 76.a', ZAKON],
  'programming-alone': ['ZDDV-1 čl. 76.a', ZAKON],
  'advance-after-date': ['ZDDV-1 čl. 33', ZAKON],
  'credit-reduced-half': ['ZDDV-1 čl. 39', ZAKON],

  'standard-22-positive': ['ZDDV-1 čl. 41', ZAKON],
  'standard-22-grouped-rounding-139': ['Pravilnik o izvajanju ZDDV-1 čl. 139', PRAVILNIK],
  'reduced-95-social-flat-85': ['Pravilnik o izvajanju ZDDV-1 čl. 54', PRAVILNIK],
  'reduced-95-social-house-220': ['Pravilnik o izvajanju ZDDV-1 čl. 54', PRAVILNIK],
  'reduced-95-private-renovation-material-45': ['Pravilnik o izvajanju ZDDV-1 čl. 54.a', PRAVILNIK],
  'reduced-95-private-renovation-material-55': ['Pravilnik o izvajanju ZDDV-1 čl. 54.a', PRAVILNIK],
  'reduced-95-private-new-build': ['Pravilnik o izvajanju ZDDV-1 čl. 54.a', PRAVILNIK],
  'reduced-95-subcontractor': ['Pravilnik o izvajanju ZDDV-1 čl. 54', PRAVILNIK],
  'reduced-95-not-investor': ['Pravilnik o izvajanju ZDDV-1 čl. 54', PRAVILNIK],
  'reduced-95-not-permanent-residence': ['Pravilnik o izvajanju ZDDV-1 čl. 54', PRAVILNIK],
  'reduced-5-locked': ['ZDDV-1 čl. 41; Priloga IV', ZAKON],
  'exempt-94-fail-closed': ['ZDDV-1 čl. 94', ZAKON],
  'reverse-76a-install-positive': ['ZDDV-1 čl. 76.a', ZAKON],
  'reverse-76a-basic-programming': ['ZDDV-1 čl. 76.a', ZAKON],
  'reverse-76a-advanced-programming': ['ZDDV-1 čl. 76.a', ZAKON],
  'standard-22-advanced-programming': ['ZDDV-1 čl. 41', ZAKON],
  'reverse-76a-atypical-p': ['ZDDV-1 čl. 76.a', ZAKON],
  'advance-payment-date-present': ['ZDDV-1 čl. 33', ZAKON],
  'advance-payment-date-missing': ['ZDDV-1 čl. 33', ZAKON],
  'credit-note-negative-half-rounding': ['ZDDV-1 čl. 39', ZAKON],
  'credit-note-original-missing': ['ZDDV-1 čl. 39', ZAKON],
  'cross-border-customer-at': ['ZDDV-1 čl. 25, 46 in 76', ZAKON],
  'cross-border-customer-hr': ['ZDDV-1 čl. 25, 46 in 76', ZAKON],
  'cross-border-customer-it': ['ZDDV-1 čl. 25, 46 in 76', ZAKON],
  'jurisdiction-at-unsupported': ['ZDDV-1 čl. 25, 46 in 76', ZAKON]
};

const EXPECTED_KEYS = [
  'buckets',
  'canIssue',
  'clauseText',
  'expectedIssues',
  'grossCents',
  'informativeVatCents',
  'netCents',
  'requiresReview',
  'vatCents'
];

function byId(id) {
  const found = examples.find(example => example.id === id);
  assert.ok(found, id);
  return found;
}

function packClause(id) {
  return si2026.find(entry => entry.id === id).clauseText;
}

function roundHalfAwayFromZero(netCents, rateBps) {
  const numerator = BigInt(netCents) * BigInt(rateBps);
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const rounded = (absolute + 5000n) / 10000n;
  return Number(negative ? -rounded : rounded);
}

function handTotals(input) {
  const lines = Array.isArray(input.lines)
    ? input.lines
    : [{regime: input.regime, rateBps: input.rateBps, netCents: input.netCents}];
  const groups = new Map();
  for (const line of lines) {
    const key = line.regime + '\0' + String(line.rateBps);
    const group = groups.get(key) || {regime: line.regime, rateBps: line.rateBps, net: 0n};
    group.net += BigInt(line.netCents);
    groups.set(key, group);
  }
  const ordered = Array.from(groups.values()).sort((left, right) => {
    if (left.regime < right.regime) return -1;
    if (left.regime > right.regime) return 1;
    return left.rateBps - right.rateBps;
  });
  let net = 0n;
  let vat = 0n;
  let gross = 0n;
  let informative = 0n;
  const buckets = [];
  for (const group of ordered) {
    const netCents = Number(group.net);
    if (group.regime === 'REVERSE_CHARGE_76A') {
      const informativeVatCents = roundHalfAwayFromZero(netCents, group.rateBps);
      buckets.push({
        regime: group.regime,
        rateBps: group.rateBps,
        netCents,
        vatCents: 0,
        grossCents: netCents,
        informativeVatCents
      });
      net += group.net;
      gross += group.net;
      informative += BigInt(informativeVatCents);
    } else {
      const vatCents = roundHalfAwayFromZero(netCents, group.rateBps);
      const grossCents = netCents + vatCents;
      buckets.push({
        regime: group.regime,
        rateBps: group.rateBps,
        netCents,
        vatCents,
        grossCents,
        informativeVatCents: 0
      });
      net += group.net;
      vat += BigInt(vatCents);
      gross += BigInt(grossCents);
    }
  }
  return {
    netCents: Number(net),
    vatCents: Number(vat),
    grossCents: Number(gross),
    informativeVatCents: Number(informative),
    buckets
  };
}

function walkKeys(value, visit) {
  if (Array.isArray(value)) {
    value.forEach(item => walkKeys(item, visit));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      visit(key);
      walkKeys(value[key], visit);
    }
  }
}

test('examples.json has unique ids, official https sources, and no issuable 94. člen or declaration', () => {
  assert.ok(Array.isArray(examples));
  assert.deepEqual(examples.map(example => example.id), REQUIRED_IDS);
  const seen = new Set();
  for (const example of examples) {
    assert.equal(seen.has(example.id), false, example.id);
    seen.add(example.id);
    assert.equal(typeof example.title, 'string', example.id);
    assert.equal(example.title.trim().length > 0, true, example.id);
    assert.deepEqual(Object.keys(example).sort(), ['expected', 'id', 'input', 'source', 'title']);
    assert.deepEqual(Object.keys(example.source).sort(), ['article', 'url']);
    assert.deepEqual(SOURCES[example.id], [example.source.article, example.source.url]);
    assert.equal(example.source.url.startsWith('https://'), true, example.id);
    const parsed = new URL(example.source.url);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.username, '');
    assert.equal(parsed.password, '');
    assert.equal(OFFICIAL_HOSTS.has(parsed.hostname), true, example.id);
    assert.equal(example.source.url.includes('http://'), false);
    assert.equal(typeof example.input, 'object');
    assert.equal(DOCUMENT_KINDS.has(example.input.documentKind), true, example.id);
    assert.deepEqual(Object.keys(example.expected).sort(), EXPECTED_KEYS);
    assert.equal(typeof example.expected.canIssue, 'boolean', example.id);
    assert.equal(example.expected.requiresReview, example.expected.canIssue !== true, example.id);
    assert.ok(Array.isArray(example.expected.expectedIssues), example.id);
    assert.ok(Array.isArray(example.expected.buckets), example.id);
    assert.equal(typeof example.expected.clauseText, 'string', example.id);
    const mentions94 = example.id.includes('94')
      || example.input.regime === 'EXEMPT'
      || example.input.regime === 'exempt'
      || /94\. člen/.test(example.source.article)
      || /94\. člen/.test(example.expected.clauseText);
    if (example.expected.canIssue) {
      assert.equal(example.expected.clauseText.length > 0, true, example.id);
      assert.equal(mentions94, false, example.id);
    }
    walkKeys(example, key => {
      assert.equal(DECLARATION_KEYS.has(key), false, example.id + '.' + key);
    });
  }
  assert.equal(JSON.stringify(examples).includes('@'), false);
  assert.equal(/customerDeclaration|signedDeclaration|podpisanaIzjava/i.test(JSON.stringify(examples)), false);

  const social = byId('reduced-95-social-flat-85');
  assert.equal(Object.prototype.hasOwnProperty.call(social.input.context, 'customerDeclaration'), false);
  assert.deepEqual(social.input.context, {
    buildingType: 'flat',
    areaM2: 85,
    permanentResidence: true,
    isInvestor: true,
    workType: 'new_build'
  });
  assert.equal(social.expected.canIssue, true);

  const house = byId('reduced-95-social-house-220');
  assert.equal(house.input.context.buildingType, 'house');
  assert.equal(house.input.context.areaM2, 220);
  assert.equal(house.input.context.workType, 'renovation');
  assert.equal(house.expected.canIssue, true);

  const exempt = byId('exempt-94-fail-closed');
  assert.equal(exempt.expected.canIssue, false);
  assert.equal(exempt.expected.requiresReview, true);
  assert.deepEqual(exempt.expected.expectedIssues, ['unapproved-rule']);
  assert.equal(examples.some(example => example.expected.canIssue && /94/.test(example.source.article + example.expected.clauseText)), false);

  const draft = si2026.find(entry => entry.id === 'SI-small-business-94-2026');
  assert.equal(draft.status, 'draft');
  assert.equal(draft.topic, 'vat-exempt-94');
  assert.equal(si2026.some(entry => entry.topic === 'vat-exempt-94' && entry.status === 'approved'), false);
  assert.equal(exempt.expected.clauseText, draft.clauseText);
});

test('stated cents match an independent half-away-from-zero calculation', () => {
  for (const example of examples) {
    if (example.expected.netCents === null) {
      assert.equal(example.id, 'jurisdiction-at-unsupported');
      assert.equal(example.expected.vatCents, 0);
      assert.equal(example.expected.grossCents, null);
      assert.equal(example.expected.informativeVatCents, 0);
      assert.deepEqual(example.expected.buckets, []);
      continue;
    }
    const money = handTotals(example.input);
    assert.equal(example.expected.netCents, money.netCents, example.id);
    assert.equal(example.expected.vatCents, money.vatCents, example.id);
    assert.equal(example.expected.grossCents, money.grossCents, example.id);
    assert.equal(example.expected.informativeVatCents, money.informativeVatCents, example.id);
    assert.deepEqual(example.expected.buckets, money.buckets, example.id);
  }

  const perLine = roundHalfAwayFromZero(1025, 2200) + roundHalfAwayFromZero(1025, 2200);
  assert.equal(roundHalfAwayFromZero(1025, 2200), 226);
  assert.equal(perLine, 452);
  assert.equal(roundHalfAwayFromZero(2050, 2200), 451);
  assert.equal(byId('standard-22-grouped-rounding-139').expected.vatCents, 451);
  assert.notEqual(perLine, byId('standard-22-grouped-rounding-139').expected.vatCents);

  assert.equal(roundHalfAwayFromZero(175, 2200), 39);
  assert.equal(roundHalfAwayFromZero(-175, 2200), -39);
  assert.equal(byId('credit-note-negative-half-rounding').expected.vatCents, -39);
  assert.equal(byId('credit-note-negative-half-rounding').expected.grossCents, -214);

  const reverse = byId('reverse-76a-install-positive').expected;
  assert.equal(reverse.vatCents, 0);
  assert.equal(reverse.grossCents, reverse.netCents);
  assert.equal(reverse.informativeVatCents, 2206);
  assert.equal(reverse.informativeVatCents, roundHalfAwayFromZero(10025, 2200));
  assert.equal(reverse.clauseText, 'Obrnjena davčna obveznost – DDV ni obračunan na podlagi 76.a člena ZDDV-1.');
  assert.equal(reverse.clauseText, packClause('SI-reverse-charge-76a-2026'));
});

test('every example matches evaluateTaxRule', () => {
  for (const example of examples) {
    const actual = engine.evaluateTaxRule(example.input);
    assert.equal(actual.canIssue, example.expected.canIssue, example.id);
    assert.equal(actual.requiresReview, example.expected.requiresReview, example.id);
    assert.equal(actual.netCents, example.expected.netCents, example.id);
    assert.equal(actual.vatCents, example.expected.vatCents, example.id);
    assert.equal(actual.grossCents, example.expected.grossCents, example.id);
    assert.equal(actual.informativeVatCents, example.expected.informativeVatCents, example.id);
    assert.equal(actual.clauseText, example.expected.clauseText, example.id);
    assert.deepEqual(actual.issues, example.expected.expectedIssues, example.id);
    assert.deepEqual(actual.buckets, example.expected.buckets, example.id);
    if (example.expected.canIssue) assert.equal(actual.clauseText.length > 0, true, example.id);
  }
});

test('positive scenarios issue under the approved SI rule for that supply', () => {
  const standard = engine.evaluateTaxRule(byId('standard-22-positive').input);
  assert.equal(standard.canIssue, true);
  assert.equal(standard.requiresReview, false);
  assert.equal(standard.vatCents, 2200);
  assert.equal(standard.grossCents, 12200);
  assert.equal(standard.informativeVatCents, 0);
  assert.equal(standard.ruleId, 'SI-vat-rates-2026');
  assert.equal(standard.clauseText, packClause('SI-vat-rates-2026'));

  const grouped = engine.evaluateTaxRule(byId('standard-22-grouped-rounding-139').input);
  assert.equal(grouped.canIssue, true);
  assert.equal(grouped.vatCents, 451);
  assert.equal(grouped.buckets.length, 1);
  assert.equal(grouped.buckets[0].netCents, 2050);

  const flat = engine.evaluateTaxRule(byId('reduced-95-social-flat-85').input);
  assert.equal(flat.canIssue, true);
  assert.equal(flat.ruleId, 'SI-vat-reduced-95-social-2026');
  assert.equal(flat.vatCents, 812);
  assert.equal(flat.grossCents, 9362);

  const house = engine.evaluateTaxRule(byId('reduced-95-social-house-220').input);
  assert.equal(house.canIssue, true);
  assert.equal(house.ruleId, 'SI-vat-reduced-95-social-2026');
  assert.equal(house.vatCents, 2097);

  const privateOk = engine.evaluateTaxRule(byId('reduced-95-private-renovation-material-45').input);
  assert.equal(privateOk.canIssue, true);
  assert.equal(privateOk.ruleId, 'SI-vat-reduced-95-private-2026');
  assert.equal(privateOk.clauseText, packClause('SI-vat-reduced-95-private-2026'));
  assert.equal(byId('reduced-95-private-renovation-material-45').input.context.materialSharePct, 45);

  const reverse = engine.evaluateTaxRule(byId('reverse-76a-install-positive').input);
  assert.equal(reverse.canIssue, true);
  assert.equal(reverse.vatCents, 0);
  assert.equal(reverse.grossCents, reverse.netCents);
  assert.equal(reverse.informativeVatCents, 2206);
  assert.equal(reverse.clauseText, 'Obrnjena davčna obveznost – DDV ni obračunan na podlagi 76.a člena ZDDV-1.');
  assert.equal(reverse.ruleId, 'SI-reverse-charge-76a-2026');
  assert.equal(byId('reverse-76a-install-positive').input.context.customerVatId, 'SI12345678');
  assert.equal(byId('reverse-76a-install-positive').input.context.fursStatus, 'regular-si');
  assert.equal(byId('reverse-76a-install-positive').input.context.propertyAddress, 'Primer ul. 1, 1000 Ljubljana');
  assert.equal(byId('reverse-76a-install-positive').input.context.supplyType, 'install_with_material');
  assert.equal(byId('reverse-76a-install-positive').input.rateBps, 2200);

  const basic = engine.evaluateTaxRule(byId('reverse-76a-basic-programming').input);
  assert.equal(basic.canIssue, true);
  assert.equal(basic.vatCents, 0);
  assert.equal(basic.grossCents, basic.netCents);
  assert.equal(basic.informativeVatCents, 14080);
  assert.equal(byId('reverse-76a-basic-programming').input.context.supplyType, 'basic_programming');

  const advancedStandard = engine.evaluateTaxRule(byId('standard-22-advanced-programming').input);
  assert.equal(advancedStandard.canIssue, true);
  assert.equal(advancedStandard.regime, 'STANDARD');
  assert.equal(advancedStandard.rateBps, 2200);
  assert.equal(advancedStandard.vatCents, 10560);
  assert.equal(advancedStandard.grossCents, 58560);
  assert.equal(byId('standard-22-advanced-programming').input.context.supplyType, 'advanced_programming');

  const advance = engine.evaluateTaxRule(byId('advance-payment-date-present').input);
  assert.equal(advance.canIssue, true);
  assert.equal(advance.documentKind, 'advance');
  assert.equal(advance.vatCents, 3300);
  assert.equal(byId('advance-payment-date-present').input.context.paymentReceivedDate, '2026-04-18');

  const credit = engine.evaluateTaxRule(byId('credit-note-negative-half-rounding').input);
  assert.equal(credit.canIssue, true);
  assert.equal(credit.documentKind, 'credit_note');
  assert.equal(credit.netCents, -175);
  assert.equal(credit.vatCents, -39);
  assert.equal(credit.grossCents, -214);
  assert.equal(credit.ruleId, 'SI-vat-rates-2026');
});

test('negative scenarios and the 94. člen exemption fail closed', () => {
  const blocked = (id, code) => {
    const actual = engine.evaluateTaxRule(byId(id).input);
    assert.equal(actual.canIssue, false, id);
    assert.equal(actual.requiresReview, true, id);
    assert.ok(actual.issues.includes(code), id + ': ' + actual.issues.join(','));
    return actual;
  };

  const material = blocked('reduced-95-private-renovation-material-55', 'reduced-95-material-share');
  assert.equal(byId('reduced-95-private-renovation-material-55').input.context.materialSharePct, 55);
  assert.deepEqual(material.issues, ['reduced-95-material-share']);

  const newBuild = blocked('reduced-95-private-new-build', 'reduced-95-private-new-build');
  assert.equal(byId('reduced-95-private-new-build').input.context.workType, 'new_build');
  assert.equal(byId('reduced-95-private-new-build').input.context.areaM2, 150);
  assert.deepEqual(newBuild.issues, ['reduced-95-private-new-build']);

  blocked('reduced-95-subcontractor', 'reduced-95-subcontractor');
  assert.equal(byId('reduced-95-subcontractor').input.context.isSubcontractor, true);
  blocked('reduced-95-not-investor', 'reduced-95-not-investor');
  assert.equal(byId('reduced-95-not-investor').input.context.isInvestor, false);
  blocked('reduced-95-not-permanent-residence', 'reduced-95-residence');
  assert.equal(byId('reduced-95-not-permanent-residence').input.context.permanentResidence, false);

  const reduced5 = blocked('reduced-5-locked', 'reduced-5-locked');
  assert.equal(reduced5.ruleId, 'SI-vat-5-locked-2026');
  assert.equal(byId('reduced-5-locked').input.regime, 'REDUCED_5');
  assert.equal(byId('reduced-5-locked').input.rateBps, 500);

  const exempt = blocked('exempt-94-fail-closed', 'unapproved-rule');
  assert.equal(exempt.regime, 'EXEMPT');
  assert.equal(exempt.rateBps, 0);
  assert.equal(exempt.vatCents, 0);
  assert.equal(exempt.grossCents, exempt.netCents);
  assert.equal(exempt.ruleId, 'SI-small-business-94-2026');
  assert.deepEqual(exempt.issues, ['unapproved-rule']);

  blocked('reverse-76a-advanced-programming', 'reverse-charge-advanced-programming');
  assert.equal(byId('reverse-76a-advanced-programming').input.context.supplyType, 'advanced_programming');
  const atypical = blocked('reverse-76a-atypical-p', 'reverse-charge-furs-status');
  assert.equal(byId('reverse-76a-atypical-p').input.context.fursStatus, 'atypical-p');
  assert.equal(atypical.vatCents, 0);
  assert.deepEqual(atypical.issues, ['reverse-charge-furs-status']);

  blocked('advance-payment-date-missing', 'advance-payment-date');
  assert.equal(Object.prototype.hasOwnProperty.call(byId('advance-payment-date-missing').input.context, 'paymentReceivedDate'), false);
  const credit = blocked('credit-note-original-missing', 'credit-note-original');
  assert.equal(credit.vatCents < 0, true);
  assert.equal(credit.grossCents < 0, true);
  assert.equal(Object.prototype.hasOwnProperty.call(byId('credit-note-original-missing').input.context, 'originalDocNumber'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(byId('credit-note-original-missing').input.context, 'originalRuleVersion'), false);

  for (const id of ['cross-border-customer-at', 'cross-border-customer-hr', 'cross-border-customer-it']) {
    const foreignCustomer = blocked(id, 'customer-country');
    assert.equal(foreignCustomer.requiresReview, true);
    assert.notEqual(byId(id).input.context.customerCountry, 'SI');
  }
  assert.deepEqual(
    ['cross-border-customer-at', 'cross-border-customer-hr', 'cross-border-customer-it'].map(id => byId(id).input.context.customerCountry),
    ['AT', 'HR', 'IT']
  );

  const foreignLaw = blocked('jurisdiction-at-unsupported', 'unsupported-jurisdiction');
  assert.equal(byId('jurisdiction-at-unsupported').input.jurisdiction, 'AT');
  assert.equal(foreignLaw.netCents, null);
  assert.equal(foreignLaw.grossCents, null);
  assert.equal(foreignLaw.clauseText, '');
  assert.deepEqual(foreignLaw.buckets, []);
});
