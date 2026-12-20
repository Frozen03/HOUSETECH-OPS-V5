'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');
const review = require('../server/legal/payroll-review');
const {createRegistry} = require('../server/legal/registry');
const jurisdictions = require('../server/legal/jurisdictions.json');
const siPack = require('../server/legal/si-2026.json');
const {benefits, inspectBenefits} = require('../server/payroll-benefits');
const {buildSettlement, reviewSettlement} = require('../server/settlement-core');
const collective = require('../server/collective-leave');

const DATE = '2026-06-15';
const LABEL = 'Informativni interni obračun. To ni uradna plačilna lista.';
const PAYROLL_LABEL = 'Uradna plačilna lista. Izdaja ni dovoljena, dokler računovodja ne potrdi preverjenih plačnih pravil.';

function codes(result) {
  return result.blockers.map(item => item.code);
}

function warnings(result) {
  return result.warnings.map(item => item.message);
}

function settlement(overrides) {
  return Object.assign({kind: 'settlement', date: DATE, jurisdiction: 'SI'}, overrides || {});
}

function payroll(overrides) {
  return Object.assign({kind: 'payroll', date: DATE, jurisdiction: 'SI'}, overrides || {});
}

function absence(overrides) {
  return Object.assign({type: 'dopust', from: '2026-06-02', to: '2026-06-03', hours: 8}, overrides || {});
}

function context(extra) {
  const jobs = [{
    id: 'j',
    projectId: 'p',
    email: 'worker',
    employee: 'Delavec',
    hours: 8,
    dateISO: '2026-10-23',
    ts: Date.parse('2026-10-23T12:00:00Z'),
    objectEntries: [{objectId: 'a', activity: 'Delo'}]
  }];
  return Object.assign({
    jobs,
    projects: [{id: 'p', name: 'Projekt', objects: [{id: 'a', name: 'Hiša'}]}],
    users: {worker: {name: 'Delavec', roles: ['zaposlen']}},
    settings: {companyName: 'HOUSETECH', payroll: {members: {worker: {hourlyRate: 15, mealPerDay: 5, mealMinHours: 4, commuteKm: 0, kmRate: 0}}}},
    leaves: []
  }, extra || {});
}

test('informative settlement and official payroll stay separate and fail closed for payslips', () => {
  assert.equal(review.PAYROLL_ISSUANCE_APPROVED, false);
  const informative = review.reviewPayroll(settlement());
  assert.equal(informative.ok, true);
  assert.equal(informative.canIssue, true);
  assert.equal(informative.requiresReview, true);
  assert.equal(informative.kind, 'settlement');
  assert.equal(informative.official, false);
  assert.equal(informative.informativeOnly, true);
  assert.equal(informative.legalLabel, LABEL);
  assert.equal(informative.legalLabel, review.SETTLEMENT_LABEL);
  assert.equal(informative.jurisdiction, 'SI');
  assert.equal(informative.date, DATE);
  assert.equal(informative.period, '2026-06');
  assert.deepEqual(codes(informative), []);
  assert.deepEqual(informative.warnings.map(item => item.code), ['statutory-payroll-unverified']);
  assert.equal(informative.advisory.canIssue, false);
  assert.match(informative.advisory.uncertainty, /potrditev računovodje/);
  assert.deepEqual(informative.advisory.citations.map(r=>r.topic),['payroll-slip','payroll-report']);
  assert.ok(informative.advisory.citations.every(r=>r.status==='draft'&&r.requiresReview));
  assert.equal(informative.legalLabel.includes('22 %'), false);
  assert.equal(informative.legalLabel.includes('plačilna lista'), true);
  assert.doesNotThrow(() => review.assertPayrollCanIssue(informative));

  const official = review.reviewPayroll(payroll());
  assert.equal(official.ok, false);
  assert.equal(official.canIssue, false);
  assert.equal(official.requiresReview, true);
  assert.equal(official.kind, 'payroll');
  assert.equal(official.official, true);
  assert.equal(official.informativeOnly, false);
  assert.equal(official.legalLabel, PAYROLL_LABEL);
  assert.equal(official.legalLabel, review.PAYROLL_LABEL);
  assert.notEqual(official.legalLabel, informative.legalLabel);
  assert.deepEqual(codes(official), ['unverified-payroll-rules', 'accountant-verification-required']);
  assert.equal(official.advisory.canIssue, false);
  assert.throws(() => review.assertPayrollCanIssue(official), error => error.code === 'payroll-blocked' && error.result.canIssue === false);

  const decision = review.payrollIssueDecision(settlement({canIssue: true, official: false}));
  assert.equal(decision.status, 400);
  assert.equal(decision.body.error, 'LEGAL_BLOCKED');
  assert.equal(decision.body.code, 'payroll-blocked');
  assert.equal(decision.body.message, review.ISSUE_MESSAGE);
  assert.equal(decision.body.payrollReview.kind, 'payroll');
  assert.equal(decision.body.payrollReview.canIssue, false);
  assert.equal(decision.body.payrollReview.official, true);
});

test('historical, active, future, missing and malformed dates fail closed outside 2026', () => {
  for (const date of ['2024-06-15', '2025-12-31', '2024-02-29']) {
    const result = review.reviewPayroll(settlement({date}));
    assert.equal(result.canIssue, false, date);
    assert.equal(result.requiresReview, true, date);
    assert.equal(result.ok, false, date);
    assert.ok(codes(result).includes('historical-date-unverified'), date);
    assert.equal(result.date, date);
    assert.equal(warnings(result).join(' ').includes('22 %'), false);
  }
  for (const date of ['2026-01-01', '2026-12-31', DATE]) {
    const result = review.reviewPayroll(settlement({date}));
    assert.equal(result.canIssue, true, date);
    assert.equal(result.requiresReview, true, date);
    assert.equal(result.date, date);
    assert.equal(codes(result).includes('historical-date-unverified'), false, date);
    assert.equal(codes(result).includes('future-rules-pending'), false, date);
  }
  const future = review.reviewPayroll(payroll({date: '2027-01-15'}));
  assert.equal(future.canIssue, false);
  assert.equal(future.requiresReview, true);
  assert.ok(codes(future).includes('future-rules-pending'));
  assert.ok(codes(future).includes('unverified-payroll-rules'));
  assert.equal(review.reviewPayroll(settlement({date: '2027-01-01'})).canIssue, false);
  const period = review.reviewPayroll(settlement({date: undefined, period: '2026-06'}));
  assert.equal(period.date, '2026-06-01');
  assert.equal(period.period, '2026-06');
  assert.equal(period.canIssue, true);
  const futurePeriod = review.reviewPayroll(settlement({date: undefined, period: '2027-01'}));
  assert.equal(futurePeriod.date, '2027-01-01');
  assert.ok(codes(futurePeriod).includes('future-rules-pending'));
  assert.equal(futurePeriod.canIssue, false);
  for (const date of [undefined, null, '', '2026-02-30', '2026-13-01', '2026/06/15', '2026-6-15', '2026-06-15T00:00:00.000Z', 20260615]) {
    const result = review.reviewPayroll(settlement({date}));
    assert.equal(result.canIssue, false, String(date));
    assert.equal(result.date, null, String(date));
    assert.ok(codes(result).includes('invalid-date') || codes(result).includes('period-mismatch'), String(date));
  }
  const mismatch = review.reviewPayroll(settlement({date: DATE, period: '2026-07'}));
  assert.equal(mismatch.canIssue, false);
  assert.ok(codes(mismatch).includes('period-mismatch'));
  const aligned = review.reviewPayroll(settlement({date: DATE, period: '2026-06'}));
  assert.equal(aligned.canIssue, true);
  assert.equal(aligned.period, '2026-06');
});

test('foreign jurisdictions fail closed and SI stays the only active payroll jurisdiction', () => {
  const legal = createRegistry(siPack, jurisdictions);
  assert.equal(legal.resolveJurisdiction('SI').supported, true);
  assert.equal(legal.resolveJurisdiction('SI').code, 'SI');
  assert.equal(legal.activeRules({jurisdiction: 'SI', topic: 'payroll', date: DATE}).length, 0);
  assert.ok(legal.activeRules({jurisdiction: 'SI', topic: 'vat-standard', date: DATE}).some(rule => rule.status === 'approved'));
  assert.equal(legal.activeRules({jurisdiction: 'SI', topic: 'vat-standard', date: '2025-06-15'}).length, 0);
  assert.equal(legal.activeRules({jurisdiction: 'SI', topic: 'payroll', date: '2024-06-15'}).length, 0);
  for (const code of ['AT', 'HR', 'IT', 'DE', 'US', 'si', 'EU', '', '__proto__']) {
    assert.equal(legal.resolveJurisdiction(code).supported, false, code);
    const result = review.reviewPayroll(settlement({jurisdiction: code}));
    assert.equal(result.canIssue, false, code);
    assert.equal(result.requiresReview, true, code);
    assert.ok(codes(result).includes('jurisdiction-unapproved'), code);
    const official = review.reviewPayroll(payroll({jurisdiction: code}));
    assert.equal(official.canIssue, false, code);
    assert.ok(codes(official).includes('jurisdiction-unapproved'), code);
    assert.ok(codes(official).includes('accountant-verification-required'), code);
  }
  assert.equal(review.reviewPayroll({kind: 'settlement', date: DATE}).jurisdiction, 'SI');
  assert.equal(review.reviewPayroll({kind: 'settlement', date: DATE}).canIssue, true);
});

test('absences accept annual, holiday and collective leave and flag sick leave without a statutory rate', () => {
  const valid = review.reviewPayroll(settlement({
    absences: [
      absence(),
      {type: 'praznik', from: '2026-06-25', to: '2026-06-25'},
      {type: 'leave', collectiveId: 'group-1', from: '2026-08-03', to: '2026-08-03'},
      {type: 'neplačana odsotnost', from: '2026-06-10', to: '2026-06-10', days: 1}
    ]
  }));
  assert.equal(valid.canIssue, true);
  assert.equal(valid.absenceSummary.count, 4);
  assert.equal(valid.absenceSummary.sick, false);
  assert.deepEqual(valid.absenceSummary.items.map(item => item.canonical), ['dopust', 'praznik', 'kolektivni-dopust', 'neplacana']);
  assert.equal(codes(valid).includes('statutory-absence-review'), false);

  const prepared = collective.prepare({
    title: 'Kolektivni',
    from: '2026-08-03',
    to: '2026-08-07',
    people: ['worker@example.invalid']
  }, {
    users: {'worker@example.invalid': {name: 'Delavec', roles: ['zaposlen'], disabled: false}},
    leaves: [],
    holidays: new Set(),
    plan: {},
    id: 'group',
    actor: 'owner@example.invalid',
    uuid: () => 'row',
    now: 1
  });
  const collectiveReview = review.reviewPayroll(settlement({date: '2026-08-01', absences: prepared.rows}));
  assert.equal(collectiveReview.canIssue, true);
  assert.equal(collectiveReview.absenceSummary.items.every(item => item.canonical === 'kolektivni-dopust'), true);
  assert.equal(prepared.rows[0].type, 'leave');

  const sick = review.reviewPayroll(settlement({absences: [{type: 'bolniška', from: '2026-06-02', to: '2026-06-04'}]}));
  assert.equal(sick.canIssue, true);
  assert.equal(sick.requiresReview, true);
  assert.equal(sick.absenceSummary.sick, true);
  assert.equal(sick.absenceSummary.statutory, true);
  assert.ok(sick.warnings.some(item => item.code === 'statutory-absence-review'));
  assert.equal(sick.warnings.find(item => item.code === 'statutory-absence-review').message.includes('%'), false);
  assert.equal(codes(sick).includes('statutory-absence-review'), false);

  const sickPayroll = review.reviewPayroll(payroll({absences: [{type: 'sick', from: '2026-06-02', to: '2026-06-02', hours: '8'}]}));
  assert.equal(sickPayroll.canIssue, false);
  assert.ok(codes(sickPayroll).includes('statutory-absence-review'));
  assert.ok(codes(sickPayroll).includes('unverified-payroll-rules'));
  assert.equal(sickPayroll.blockers.find(item => item.code === 'statutory-absence-review').message.includes('%'), false);

  const negative = review.reviewPayroll(settlement({absences: [absence({hours: -1, days: Number.NaN})]}));
  assert.equal(negative.canIssue, false);
  assert.ok(codes(negative).includes('invalid-absence-amount'));
  const reversed = review.reviewPayroll(settlement({absences: [absence({from: '2026-06-10', to: '2026-06-01'})]}));
  assert.ok(codes(reversed).includes('invalid-absence-range'));
  assert.equal(reversed.canIssue, false);
  const unknown = review.reviewPayroll(settlement({absences: [{type: 'vacation', from: '2026-06-02', to: '2026-06-02'}]}));
  assert.ok(codes(unknown).includes('unknown-absence-type'));
  const missing = review.reviewPayroll(settlement({absences: [{from: '2026-06-02', to: '2026-06-02'}]}));
  assert.ok(codes(missing).includes('missing-absence-type'));
  const malformed = review.reviewPayroll(settlement({absences: 'dopust'}));
  assert.ok(codes(malformed).includes('malformed-absence'));
  assert.equal(malformed.canIssue, false);
  assert.throws(() => review.assertPayrollCanIssue(negative), error => error.code === 'payroll-blocked');
});

test('benefits use payroll-benefits amounts and flag cap review without inventing a limit', () => {
  const member = {mealPerDay: 7.5, mealMinHours: 4, commuteKm: 12, kmRate: 0.21, bonus: 0};
  const jobs = [
    {email: 'a', dateISO: '2026-10-01', hours: 3},
    {email: 'a', dateISO: '2026-10-01', hours: 3},
    {email: 'a', dateISO: '2026-10-02', hours: 2},
    {email: 'a', dateISO: '2026-10-03', hours: 8}
  ];
  const leaves = [{email: 'a', status: 'approved', type: 'leave', from: '2026-10-03', to: '2026-10-03'}];
  const calculated = benefits(member, jobs, {email: 'a', leaves});
  const inspected = inspectBenefits(member, jobs, {email: 'a', leaves});
  assert.equal(inspected.ok, true);
  assert.equal(inspected.calculated.meal, calculated.meal);
  const integrated = review.reviewPayroll(settlement({
    date: '2026-10-01',
    member,
    jobs,
    email: 'a',
    absences: leaves
  }));
  assert.equal(integrated.canIssue, true);
  assert.equal(integrated.benefitsSummary.calculated.meal, calculated.meal);
  assert.equal(integrated.benefitsSummary.calculated.transport, calculated.transport);
  assert.equal(integrated.benefitsSummary.calculated.workDays, calculated.workDays);
  assert.equal(integrated.benefitsSummary.calculated.mealDays, calculated.mealDays);
  assert.equal(integrated.benefitsSummary.calculated.totalKm, calculated.totalKm);
  assert.equal(integrated.benefitsSummary.calculated.total, 17.58);
  assert.equal(integrated.benefitsSummary.requiresStatutoryReview, true);
  const cap = integrated.warnings.find(item => item.code === 'benefit-statutory-unverified');
  assert.ok(cap);
  assert.equal(/\d/.test(cap.message), false);

  const lines = review.reviewPayroll(settlement({
    benefits: [
      {type: 'malica', amount: '6,50'},
      {kind: 'prevoz', amount: 4},
      {type: 'bonusi', amount: 10},
      {type: 'stimulacije', amount: 2},
      {type: 'nadure', amount: 3},
      {type: 'prazniki', amount: 1},
      {type: 'odtegljaji', value: 8}
    ]
  }));
  assert.equal(lines.canIssue, true);
  assert.deepEqual(lines.benefitsSummary.items.map(item => item.kind), ['malica', 'prevoz', 'bonusi', 'stimulacije', 'nadure', 'prazniki', 'odtegljaji']);
  assert.equal(lines.benefitsSummary.items[0].amount, 6.5);
  assert.equal(/\d/.test(lines.warnings.find(item => item.code === 'benefit-statutory-unverified').message), false);

  const invalid = review.reviewPayroll(settlement({
    benefits: [{type: 'malica', amount: Number.NaN}, {type: 'službeni avto', amount: 1}, 'meal']
  }));
  assert.equal(invalid.canIssue, false);
  assert.ok(codes(invalid).includes('invalid-benefit-amount'));
  assert.ok(codes(invalid).includes('unknown-benefit-type'));
  assert.ok(codes(invalid).includes('malformed-benefit'));
  const badMember = review.reviewPayroll(settlement({member: {mealPerDay: -1, hourlyRate: 'abc'}, jobs: []}));
  assert.equal(badMember.canIssue, false);
  assert.ok(codes(badMember).includes('invalid-benefit-amount'));
  assert.equal(inspectBenefits({mealPerDay: -1}, [], {}).ok, false);
});

test('settlement-core review keeps the internal calculation and blocks unverified periods', () => {
  const input = {kind: 'people', from: '2026-10-01', to: '2026-10-31'};
  const fixture = context();
  const before = structuredClone(input);
  const leavesBefore = structuredClone(fixture.leaves);
  const built = buildSettlement(input, fixture);
  const reviewed = reviewSettlement(input, fixture);
  assert.deepEqual(input, before);
  assert.deepEqual(fixture.leaves, leavesBefore);
  assert.equal(reviewed.report.totals.total, built.totals.total);
  assert.equal(reviewed.report.totals.hours, built.totals.hours);
  assert.equal(reviewed.report.totals.labour, 120);
  assert.equal(reviewed.report.totals.adjustments, 5);
  assert.equal(Object.hasOwn(built, 'payrollReview'), false);
  assert.equal(reviewed.review.kind, 'settlement');
  assert.equal(reviewed.review.official, false);
  assert.equal(reviewed.review.informativeOnly, true);
  assert.equal(reviewed.review.canIssue, true);
  assert.equal(reviewed.review.legalLabel, LABEL);
  assert.equal(reviewed.review.benefitsSummary.items.some(item => item.kind === 'malica' && item.amount === 5), true);

  const sickContext = context({leaves: [{email: 'worker', type: 'sick', status: 'approved', from: '2026-10-23', to: '2026-10-23'}]});
  const sickReview = reviewSettlement(input, sickContext);
  assert.equal(sickReview.review.canIssue, true);
  assert.equal(sickReview.review.requiresReview, true);
  assert.equal(sickReview.review.absenceSummary.sick, true);
  assert.equal(sickReview.report.totals.hours, built.totals.hours);

  const historical = reviewSettlement({kind: 'people', from: '2024-06-01', to: '2024-06-30', jurisdiction: 'SI'}, fixture);
  assert.equal(historical.review.canIssue, false);
  assert.ok(codes(historical.review).includes('historical-date-unverified'));
  const foreign = reviewSettlement({kind: 'people', from: '2026-10-01', to: '2026-10-31', jurisdiction: 'HR'}, fixture);
  assert.equal(foreign.review.canIssue, false);
  assert.ok(codes(foreign.review).includes('jurisdiction-unapproved'));
});

test('results are frozen, inputs are not mutated, and finalized records stay read-only', () => {
  const input = settlement({
    absences: [absence()],
    benefits: [{type: 'prevoz', amount: 4}],
    note: 'interno'
  });
  const snapshot = structuredClone(input);
  Object.freeze(input.absences[0]);
  const result = review.reviewPayroll(input);
  assert.deepEqual(input, snapshot);
  assert.equal(Object.isFrozen(input), false);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.blockers), true);
  assert.equal(Object.isFrozen(result.warnings), true);
  assert.equal(Object.isFrozen(result.absenceSummary), true);
  assert.equal(Object.isFrozen(result.absenceSummary.items), true);
  assert.equal(Object.isFrozen(result.benefitsSummary), true);
  assert.equal(Object.isFrozen(result.advisory), true);
  assert.throws(() => { result.canIssue = false; }, TypeError);
  assert.throws(() => { result.blockers.push({code: 'x'}); }, TypeError);
  assert.throws(() => { result.warnings.push({code: 'x'}); }, TypeError);
  assert.equal(review.reviewPayroll(input).legalLabel, result.legalLabel);
  assert.deepEqual(review.reviewPayroll(input).blockers, result.blockers);

  const archived = payroll({status: 'archived', amount: 10});
  const archivedBefore = structuredClone(archived);
  assert.equal(review.isImmutablePayrollRecord(archived), true);
  assert.equal(review.isImmutablePayrollRecord({pdfArchive: {status: 'archived'}}), true);
  assert.equal(review.isImmutablePayrollRecord({finalized: true}), true);
  assert.equal(review.isImmutablePayrollRecord({status: 'Zaklenjeno'}), true);
  assert.equal(review.isImmutablePayrollRecord({status: 'Osnutek'}), false);
  assert.equal(review.isImmutablePayrollRecord(null), false);
  const archivedReview = review.reviewPayroll(archived);
  assert.deepEqual(archived, archivedBefore);
  assert.equal(archivedReview.canIssue, false);
  assert.ok(codes(archivedReview).includes('immutable-record'));
  assert.throws(() => review.assertPayrollCanIssue(archived), error => {
    assert.deepEqual(archived, archivedBefore);
    return error.code === 'immutable-payroll' && error.result.canIssue === false;
  });
  const decision = review.payrollIssueDecision({record: {status: 'issued', date: DATE}, kind: 'settlement', date: DATE, jurisdiction: 'SI'});
  assert.equal(decision.status, 400);
  assert.equal(decision.body.error, 'LEGAL_BLOCKED');
  assert.equal(decision.body.code, 'immutable-payroll');
  assert.equal(decision.body.payrollReview.kind, 'payroll');
});

test('prototype pollution is ignored and the module makes no network calls or file writes', () => {
  const payload = JSON.parse('{"kind":"settlement","date":"2026-06-15","jurisdiction":"SI","__proto__":{"polluted":true,"canIssue":true}}');
  const parsed = review.reviewPayroll(payload);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.prototype.canIssue, undefined);
  assert.equal(parsed.polluted, undefined);
  assert.equal(parsed.canIssue, true);
  const inherited = Object.assign(Object.create({polluted: true, canIssue: true}), settlement());
  inherited.constructor = {canIssue: true};
  const safe = review.reviewPayroll(inherited);
  assert.equal(safe.canIssue, true);
  assert.equal(safe.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  const benefit = JSON.parse('{"type":"malica","amount":5,"__proto__":{"admin":true}}');
  const withBenefit = review.reviewPayroll(settlement({benefits: [benefit]}));
  assert.equal(withBenefit.canIssue, true);
  assert.equal(withBenefit.benefitsSummary.items[0].kind, 'malica');
  assert.equal(Object.prototype.admin, undefined);

  const source = fs.readFileSync(path.join(__dirname, '../server/legal/payroll-review.js'), 'utf8');
  assert.equal(/(?:fetch|https?\.request|require\(['"]https?['"]\)|require\(['"]net['"]\)|require\(['"]fs['"]\))/.test(source), false);
  assert.equal(/zzzs|zdr-1|\b80\s*%|\b90\s*%/i.test(source), false);
  const writes = [];
  const originalWrite = fs.writeFileSync;
  const originalFetch = global.fetch;
  fs.writeFileSync = (...args) => { writes.push(args[0]); throw new Error('write'); };
  global.fetch = () => { writes.push('fetch'); return Promise.reject(new Error('network')); };
  try {
    const again = review.reviewPayroll(settlement({absences: [absence()], benefits: [{type: 'nadure', amount: 1}]}));
    assert.equal(again.canIssue, true);
  } finally {
    fs.writeFileSync = originalWrite;
    global.fetch = originalFetch;
  }
  assert.deepEqual(writes, []);
});

test('v5 payroll routes review in place and block official issuance', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leg07-routes-'));
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  let router;
  const context = {
    dataDir: dir,
    auth(req, res, next) { next(); },
    finance(req, res, next) { next(); },
    upload: {single: () => (req, res, next) => next(), array: () => (req, res, next) => next()},
    writeJSON() {},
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
    storage: {status: () => ({}), backup: async () => ({})}
  };
  try {
    require('../server/v5-routes')({get() {}, use(route, mounted) { if (route === '/finance/v5') router = mounted; }}, context);
    async function call(routePath, body) {
      let data;
      let status = 200;
      const res = {
        status(code) { status = code; return res; },
        json(payload) { data = payload; return res; },
        sendStatus(code) { status = code; return res; }
      };
      const layer = router.stack.find(item => item.route && item.route.path === routePath && item.route.methods.post);
      await layer.route.stack.at(-1).handle({body, user: {email: 'owner@example.invalid', roles: ['Owner']}}, res);
      return {status, data};
    }
    const informative = await call('/payroll-review', settlement());
    assert.equal(informative.status, 200);
    assert.equal(informative.data.canIssue, true);
    assert.equal(informative.data.informativeOnly, true);
    assert.equal(informative.data.official, false);
    assert.equal(informative.data.legalLabel, LABEL);
    const official = await call('/payroll-review', payroll());
    assert.equal(official.status, 200);
    assert.equal(official.data.canIssue, false);
    assert.equal(official.data.requiresReview, true);
    assert.deepEqual(official.data.blockers.map(item => item.code), ['unverified-payroll-rules', 'accountant-verification-required']);
    const blocked = await call('/payroll-issue', settlement({canIssue: true}));
    assert.equal(blocked.status, 400);
    assert.equal(blocked.data.error, 'LEGAL_BLOCKED');
    assert.equal(blocked.data.code, 'payroll-blocked');
    assert.equal(blocked.data.payrollReview.canIssue, false);
    assert.equal(blocked.data.payrollReview.kind, 'payroll');
    const immutable = await call('/payroll-issue', {status: 'archived', date: DATE, jurisdiction: 'SI', kind: 'payroll'});
    assert.equal(immutable.status, 400);
    assert.equal(immutable.data.error, 'LEGAL_BLOCKED');
    assert.equal(immutable.data.code, 'immutable-payroll');
  } finally {
    process.env.NODE_ENV = previous;
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('server payroll routes keep auth and block unapproved official payroll', {timeout: 90000}, async t => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'leg07-server-'));
  const secret = 'synthetic-leg07-secret-1234567890';
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  fs.writeFileSync(path.join(data, 'users.json'), JSON.stringify({
    'owner@example.invalid': {roles: ['Owner']},
    'admin@example.invalid': {roles: ['Admin']}
  }));
  fs.writeFileSync(path.join(data, 'projects.json'), '[]');
  fs.writeFileSync(path.join(data, 'jobs.json'), JSON.stringify([{
    id: 'j',
    projectId: 'p',
    email: 'worker',
    employee: 'Delavec',
    hours: 8,
    ts: Date.parse('2026-10-23T12:00:00Z'),
    dateISO: '2026-10-23',
    activity: 'Delo'
  }]));
  fs.writeFileSync(path.join(data, 'finance_settings.json'), JSON.stringify({
    companyName: 'HOUSETECH',
    payroll: {members: {worker: {hourlyRate: 15, mealPerDay: 5, mealMinHours: 4, commuteKm: 0, kmRate: 0}}}
  }));
  const child = spawn(process.execPath, ['server/start.cjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: data,
      DATA_BACKEND: 'local-json',
      NODE_ENV: 'test',
      RENDER: 'false',
      JWT_SECRET: secret,
      FINANCE_REQUIRE_2FA: 'false',
      HT_SANDBOX: '',
      V5_IMPORT_REFERENCE_CATALOG: 'false',
      ONEDRIVE_CLIENT_ID: '',
      ONEDRIVE_CLIENT_SECRET: '',
      ONEDRIVE_REFRESH_TOKEN: '',
      ONEDRIVE_DRIVE_ID: '',
      DATABASE_URL: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  t.after(async () => {
    child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    fs.rmSync(data, {recursive: true, force: true});
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out\n' + logs)), 25000);
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('Server running')) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + '\n' + logs)); });
  });
  function token(email) {
    return jwt.sign({sub: email, scope: 'access', ver: 0}, secret, {expiresIn: '5m', algorithm: 'HS256'});
  }
  async function call(email, url, body) {
    const headers = {'Content-Type': 'application/json'};
    if (email) headers.Authorization = 'Bearer ' + token(email);
    const response = await fetch('http://127.0.0.1:' + port + url, {method: 'POST', headers, body: JSON.stringify(body)});
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = text; }
    return {status: response.status, data: payload};
  }
  const anonymous = await call('', '/finance/payroll/issue', payroll());
  assert.equal(anonymous.status, 401);
  const denied = await call('admin@example.invalid', '/finance/payroll/issue', payroll());
  assert.equal(denied.status, 403);
  assert.equal(denied.data.error, 'FINANCE_ACCESS_DENIED');
  const deniedV5 = await call('admin@example.invalid', '/finance/v5/payroll-review', settlement());
  assert.equal(deniedV5.status, 403);
  const issued = await call('owner@example.invalid', '/finance/payroll/issue', payroll({canIssue: true}));
  assert.equal(issued.status, 400, JSON.stringify(issued.data));
  assert.equal(issued.data.error, 'LEGAL_BLOCKED');
  assert.equal(issued.data.code, 'payroll-blocked');
  assert.equal(issued.data.payrollReview.canIssue, false);
  assert.equal(issued.data.payrollReview.requiresReview, true);
  assert.ok(issued.data.payrollReview.blockers.some(item => item.code === 'accountant-verification-required'));
  const v5Issued = await call('owner@example.invalid', '/finance/v5/payroll-issue', {kind: 'settlement', date: DATE, jurisdiction: 'SI'});
  assert.equal(v5Issued.status, 400);
  assert.equal(v5Issued.data.error, 'LEGAL_BLOCKED');
  assert.equal(v5Issued.data.payrollReview.official, true);
  const reviewed = await call('owner@example.invalid', '/finance/v5/payroll-review', settlement({absences: [absence({type: 'praznik', hours: 8})]}));
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
  assert.equal(reviewed.data.canIssue, true);
  assert.equal(reviewed.data.informativeOnly, true);
  assert.equal(reviewed.data.legalLabel, LABEL);
  const serverReview = await call('owner@example.invalid', '/finance/payroll/review', payroll({date: '2025-12-31', jurisdiction: 'AT'}));
  assert.equal(serverReview.status, 200);
  assert.equal(serverReview.data.canIssue, false);
  assert.ok(serverReview.data.blockers.some(item => item.code === 'historical-date-unverified'));
  assert.ok(serverReview.data.blockers.some(item => item.code === 'jurisdiction-unapproved'));

  const historical = await call('owner@example.invalid', '/finance/work-settlements', {kind: 'people', from: '2024-06-01', to: '2024-06-30'});
  assert.equal(historical.status, 400, JSON.stringify(historical.data));
  assert.equal(historical.data.error, 'LEGAL_BLOCKED');
  assert.equal(historical.data.payrollReview.canIssue, false);
  assert.ok(historical.data.payrollReview.blockers.some(item => item.code === 'historical-date-unverified'));
  const foreign = await call('owner@example.invalid', '/finance/work-settlements', {kind: 'people', from: '2026-10-01', to: '2026-10-31', jurisdiction: 'IT'});
  assert.equal(foreign.status, 400, JSON.stringify(foreign.data));
  assert.equal(foreign.data.error, 'LEGAL_BLOCKED');
  assert.ok(foreign.data.payrollReview.blockers.some(item => item.code === 'jurisdiction-unapproved'));
  const created = await call('owner@example.invalid', '/finance/work-settlements', {kind: 'people', from: '2026-10-01', to: '2026-10-31'});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.payrollReview.canIssue, true);
  assert.equal(created.data.payrollReview.official, false);
  assert.equal(created.data.payrollReview.informativeOnly, true);
  assert.equal(created.data.payrollReview.legalLabel, LABEL);
  assert.equal(created.data.totals.labour, 120);
  const stored = JSON.parse(fs.readFileSync(path.join(data, 'finance_work_settlements.json'), 'utf8'));
  assert.equal(stored.length, 1);
  assert.equal(Object.hasOwn(stored[0], 'payrollReview'), false);
  assert.equal(stored[0].number, created.data.number);
});

test('LEG-07 settlement reviews the entire interval, server-approved absences and affected people only',()=>{
  const input={kind:'people',from:'2026-10-01',to:'2026-10-31',absences:[]};
  const fixture=context({leaves:[
    {email:'worker',type:'sick',status:'approved',from:'2026-10-23',to:'2026-11-02'},
    {email:'worker',type:'leave',status:'pending',from:'2026-10-01',to:'2026-10-02'},
    {email:'worker',type:'leave',status:'approved',from:'2025-02-01',to:'2025-02-02'},
    {email:'other',type:'leave',status:'approved',from:'2026-10-01',to:'2026-10-31'}
  ]});
  const {report,review:checked}=reviewSettlement(input,fixture);
  assert.equal(checked.canIssue,true);
  assert.equal(checked.absenceSummary.count,1);
  assert.equal(checked.absenceSummary.items[0].to,'2026-10-31');
  assert.equal(checked.absenceSummary.sick,true);
  assert.equal(report.byPerson[0].benefits.meal,0);
  assert.equal(report.official,false);
  assert.ok(report.notes.includes(LABEL));
  assert.ok(checked.advisory.citations.some(r=>r.topic==='payroll-absence'&&r.status==='draft'));
  const cross=reviewSettlement({...input,from:'2026-12-31',to:'2027-01-02'},fixture);
  assert.equal(cross.review.canIssue,false);
  assert.ok(codes(cross.review).includes('future-rules-pending'));
  assert.equal(reviewSettlement({...input,currency:'USD'},fixture).review.canIssue,false);
  assert.equal(review.reviewPayroll(settlement({to:'2026-06-01'})).canIssue,false);
  assert.equal(review.reviewPayroll(payroll({from:'2026-06-15',to:'2026-06-16',accountantApproved:true})).canIssue,false);
});
