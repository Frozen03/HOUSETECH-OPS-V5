'use strict';
const issueFields=require('./legal-issue-fixture.cjs');

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('node:crypto');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');
const {createRegistry} = require('../server/legal/registry');
const jurisdictions = require('../server/legal/jurisdictions.json');
const siPack = require('../server/legal/si-2026.json');
const advisory = require('../server/legal/advisory');
const engine = require('../server/legal/engine');
const documentCheck = require('../server/legal/document-check');
const payrollReview = require('../server/legal/payroll-review');
const snapshot = require('../server/legal/snapshot');
const examples = require('../server/legal/examples.json');

const DATE = '2026-06-15';
const CUSTOMER = {
  name: 'Testno podjetje d.o.o.',
  address: 'Testna 1',
  country: 'SI',
  vatId: 'SI12345678'
};
const PROFILE = {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'};
const CLAUSES = new Set(siPack.map(entry => entry.clauseText).filter(text => typeof text === 'string' && text !== ''));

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

function housing(overrides) {
  return Object.assign({
    customerCountry: 'SI',
    isInvestor: true,
    isSubcontractor: false,
    permanentResidence: true,
    buildingType: 'flat',
    areaM2: 120,
    workType: 'new_build'
  }, overrides || {});
}

function reverseContext(overrides) {
  return Object.assign({
    customerCountry: 'SI',
    customerVatId: 'SI12345678',
    fursStatus: 'regular-si',
    propertyAddress: 'Testna 1',
    supplyType: 'install_with_material'
  }, overrides || {});
}

function packClause(id) {
  return siPack.find(entry => entry.id === id).clauseText;
}

function blockerCodes(result) {
  return (result.blockers || []).map(item => item.code);
}

function assertStaticLegalText(text) {
  const lines = text ? text.split('\n') : [];
  for (const line of lines) assert.equal(CLAUSES.has(line), true, line);
}

function assertMoney(actual, expected) {
  assert.equal(actual.netCents, expected.netCents);
  assert.equal(actual.vatCents, expected.vatCents);
  assert.equal(actual.grossCents, expected.grossCents);
  assert.equal(actual.informativeVatCents, expected.informativeVatCents);
}

test('examples agree across the engine and document check, including static legal text', () => {
  assert.ok(examples.length >= 25);
  const ids = new Set();
  for (const example of examples) {
    assert.equal(ids.has(example.id), false, example.id);
    ids.add(example.id);
    const evaluated = engine.evaluateTaxRule(example.input);
    const checked = documentCheck.checkDocument(example.input, {purpose: 'preview'});
    assert.equal(evaluated.canIssue, example.expected.canIssue, example.id);
    assert.equal(evaluated.requiresReview, example.expected.requiresReview, example.id);
    assert.equal(checked.canIssue, evaluated.canIssue, example.id);
    assert.equal(checked.requiresReview, evaluated.requiresReview, example.id);
    assert.equal(evaluated.clauseText, example.expected.clauseText, example.id);
    assert.equal(evaluated.ruleVersion, 'SI-2026', example.id);
    assertStaticLegalText(checked.legalText);
    assertStaticLegalText(evaluated.clauseText);
    if (example.expected.clauseText) {
      assert.equal(checked.legalText.includes(example.expected.clauseText), true, example.id);
    }
    if (example.expected.netCents === null) {
      assert.equal(evaluated.netCents, null, example.id);
      assert.equal(evaluated.grossCents, null, example.id);
      assert.equal(checked.canIssue, false, example.id);
      assert.deepEqual(checked.totals, {netCents: 0, vatCents: 0, grossCents: 0, informativeVatCents: 0});
      assert.equal(evaluated.vatCents, 0, example.id);
      assert.equal(evaluated.informativeVatCents, 0, example.id);
    } else {
      assertMoney(evaluated, example.expected);
      assertMoney(checked.totals, evaluated);
      assert.deepEqual(checked.totalsByRate, evaluated.buckets);
      assert.deepEqual(evaluated.buckets, example.expected.buckets);
    }
    for (const code of example.expected.expectedIssues) {
      assert.equal(evaluated.issues.includes(code), true, example.id + ' ' + code);
      assert.equal(blockerCodes(checked).includes(code) || code === 'unsupported-jurisdiction' && blockerCodes(checked).includes('foreign-jurisdiction'), true, example.id + ' ' + code);
    }
  }
});

test('SI-2026 verified cases issue and pending accountant areas stay fail-closed', () => {
  const registry = createRegistry(siPack, jurisdictions);
  assert.equal(registry.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: DATE}).records[0].id, 'SI-vat-rates-2026');
  assert.equal(advisory.legalContext('invoice', {jurisdiction: 'SI', date: DATE}).canIssue, true);

  const standard = engine.evaluateTaxRule(invoice());
  const standardCheck = documentCheck.checkDocument(invoice(), {purpose: 'preview'});
  assert.equal(standard.canIssue, true);
  assert.equal(standard.requiresReview, false);
  assert.equal(standard.vatCents, 2200);
  assert.equal(standard.grossCents, 12200);
  assert.equal(standard.informativeVatCents, 0);
  assert.equal(standard.clauseText, packClause('SI-vat-rates-2026'));
  assert.equal(standardCheck.canIssue, true);
  assertMoney(standardCheck.totals, standard);
  assert.equal(standardCheck.legalText.includes(packClause('SI-vat-rates-2026')), true);
  assert.equal(standardCheck.legalText.includes(packClause('SI-rounding-139-2026')), true);

  for (const context of [
    housing({buildingType: 'flat', areaM2: 120, workType: 'new_build'}),
    housing({buildingType: 'house', areaM2: 250, workType: 'renovation', materialSharePct: 50}),
    housing({buildingType: 'flat', areaM2: 80, workType: 'new_build', materialSharePct: 0})
  ]) {
    assert.equal(Object.hasOwn(context, 'customerDeclaration'), false);
    const evaluated = engine.evaluateTaxRule(invoice({regime: 'REDUCED_95', rateBps: 950, netCents: 10000, context}));
    const checked = documentCheck.checkDocument(invoice({regime: 'REDUCED_95', rateBps: 950, netCents: 10000, context}));
    assert.equal(evaluated.canIssue, true, JSON.stringify(context));
    assert.equal(evaluated.requiresReview, false);
    assert.equal(evaluated.ruleId, 'SI-vat-reduced-95-social-2026');
    assert.equal(evaluated.vatCents, 950);
    assert.equal(evaluated.grossCents, 10950);
    assert.equal(evaluated.clauseText, packClause('SI-vat-reduced-95-social-2026'));
    assert.equal(checked.canIssue, true);
    assertMoney(checked.totals, evaluated);
    assert.equal(registry.resolve({jurisdiction: 'SI', topic: 'vat-reduced-95-social', date: DATE}).canIssue, true);
  }
  const ignoredDeclaration = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: housing({customerDeclaration: false})
  }));
  assert.equal(ignoredDeclaration.canIssue, true);
  assert.equal(ignoredDeclaration.ruleId, 'SI-vat-reduced-95-social-2026');

  const privateHousing = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    netCents: 20000,
    context: housing({buildingType: 'house', areaM2: 251, workType: 'renovation', materialSharePct: 50})
  }));
  assert.equal(privateHousing.canIssue, true);
  assert.equal(privateHousing.ruleId, 'SI-vat-reduced-95-private-2026');
  assert.equal(privateHousing.vatCents, 1900);
  assert.equal(privateHousing.clauseText, packClause('SI-vat-reduced-95-private-2026'));
  assert.equal(documentCheck.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    netCents: 20000,
    context: housing({buildingType: 'house', areaM2: 251, workType: 'renovation', materialSharePct: 50})
  })).canIssue, true);

  const subcontractor = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: housing({isSubcontractor: true})
  }));
  assert.equal(subcontractor.canIssue, false);
  assert.ok(subcontractor.issues.includes('reduced-95-subcontractor'));
  const tooMuchMaterial = engine.evaluateTaxRule(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: housing({buildingType: 'house', areaM2: 251, workType: 'renovation', materialSharePct: 50.01})
  }));
  assert.equal(tooMuchMaterial.canIssue, false);
  assert.ok(tooMuchMaterial.issues.includes('reduced-95-material-share'));

  const reverse = engine.evaluateTaxRule(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10025,
    context: reverseContext()
  }));
  const reverseCheck = documentCheck.checkDocument(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10025,
    context: reverseContext()
  }));
  assert.equal(reverse.canIssue, true);
  assert.equal(reverse.vatCents, 0);
  assert.equal(reverse.grossCents, 10025);
  assert.equal(reverse.informativeVatCents, 2206);
  assert.equal(reverse.clauseText, 'Obrnjena davčna obveznost – DDV ni obračunan na podlagi 76.a člena ZDDV-1.');
  assert.equal(reverse.ruleId, 'SI-reverse-charge-76a-2026');
  assert.equal(reverseCheck.canIssue, true);
  assert.equal(reverseCheck.totals.vatCents, 0);
  assert.equal(reverseCheck.totals.informativeVatCents, 2206);
  assert.equal(advisory.legalContext('reverse_charge', {jurisdiction: 'SI', date: DATE, context: reverseContext()}).canIssue, true);

  const advance = engine.evaluateTaxRule(invoice({
    documentKind: 'advance',
    netCents: 15000,
    context: {paymentReceivedDate: '2026-04-18'}
  }));
  assert.equal(advance.canIssue, true);
  assert.equal(advance.documentKind, 'advance');
  assert.equal(advance.vatCents, 3300);
  assert.equal(advance.grossCents, 18300);
  assert.equal(documentCheck.checkDocument(invoice({
    documentKind: 'advance',
    netCents: 15000,
    context: {paymentReceivedDate: '2026-04-18'}
  })).canIssue, true);

  const credit = engine.evaluateTaxRule(invoice({
    documentKind: 'credit_note',
    netCents: -175,
    context: {originalDocNumber: 'RA-2026-175', originalRuleVersion: 'SI-2026'}
  }));
  const creditCheck = documentCheck.checkDocument(invoice({
    documentKind: 'credit_note',
    netCents: -175,
    context: {originalDocNumber: 'RA-2026-175', originalRuleVersion: 'SI-2026'}
  }));
  assert.equal(credit.canIssue, true);
  assert.equal(credit.vatCents, -39);
  assert.equal(credit.grossCents, -214);
  assert.equal(creditCheck.canIssue, true);
  assert.equal(creditCheck.documentKind, 'credit_note');
  assert.equal(creditCheck.totals.vatCents, -39);
  assert.equal(creditCheck.legalText.includes(packClause('SI-credit-note-39-2026')), true);
  const missingCredit = engine.evaluateTaxRule(invoice({documentKind: 'credit_note', netCents: -175, context: {}}));
  assert.equal(missingCredit.canIssue, false);
  assert.ok(missingCredit.issues.includes('credit-note-original'));

  const informative = payrollReview.reviewPayroll({kind: 'settlement', date: DATE, jurisdiction: 'SI'});
  assert.equal(informative.canIssue, true);
  assert.equal(informative.informativeOnly, true);
  assert.equal(informative.official, false);
  assert.equal(informative.requiresReview, true);
  assert.equal(informative.kind, 'settlement');
  assert.equal(informative.legalLabel, payrollReview.SETTLEMENT_LABEL);
  assert.deepEqual(informative.blockers, []);

  assert.equal(payrollReview.PAYROLL_ISSUANCE_APPROVED, false);
  const official = payrollReview.reviewPayroll({kind: 'payroll', date: DATE, jurisdiction: 'SI', canIssue: true});
  assert.equal(official.canIssue, false);
  assert.equal(official.ok, false);
  assert.equal(official.requiresReview, true);
  assert.equal(official.official, true);
  assert.equal(official.informativeOnly, false);
  const payrollCodes = official.blockers.map(item => item.code);
  assert.ok(payrollCodes.includes('unverified-payroll-rules'));
  assert.ok(payrollCodes.includes('accountant-verification-required'));
  assert.match(official.blockers.find(item => item.code === 'unverified-payroll-rules').message, /PLA-03/);
  const decision = payrollReview.payrollIssueDecision({kind: 'settlement', date: DATE, jurisdiction: 'SI', canIssue: true});
  assert.equal(decision.status, 400);
  assert.equal(decision.body.error, 'LEGAL_BLOCKED');
  assert.equal(decision.body.payrollReview.canIssue, false);
  assert.equal(decision.body.payrollReview.kind, 'payroll');

  for (const date of ['2027-01-01', '2027-06-15']) {
    const evaluated = engine.evaluateTaxRule(invoice({date}));
    assert.equal(evaluated.canIssue, false, date);
    assert.ok(evaluated.issues.includes('unapproved-rule'), date);
    assert.equal(evaluated.ruleId, 'SI-2027-pending');
    assert.equal(documentCheck.checkDocument(invoice({date})).canIssue, false, date);
    assert.equal(registry.resolve({jurisdiction: 'SI', topic: 'vat-standard', date}).canIssue, false, date);
    assert.equal(advisory.legalContext('invoice', {jurisdiction: 'SI', date}).canIssue, false, date);
    const payroll = payrollReview.reviewPayroll({kind: 'payroll', date, jurisdiction: 'SI'});
    const settlement = payrollReview.reviewPayroll({kind: 'settlement', date, jurisdiction: 'SI'});
    assert.equal(payroll.canIssue, false, date);
    assert.ok(payroll.blockers.some(item => item.code === 'future-rules-pending'), date);
    assert.equal(settlement.canIssue, false, date);
    assert.ok(settlement.blockers.some(item => item.code === 'future-rules-pending'), date);
  }
  for (const date of ['2025-12-31', '2024-06-15', '2020-01-01']) {
    const evaluated = engine.evaluateTaxRule(invoice({date}));
    assert.equal(evaluated.canIssue, false, date);
    assert.ok(evaluated.issues.includes('missing-approved-rule'), date);
    assert.equal(evaluated.clauseText, '');
    assert.equal(documentCheck.checkDocument(invoice({date})).canIssue, false, date);
    const payroll = payrollReview.reviewPayroll({kind: 'settlement', date, jurisdiction: 'SI'});
    assert.equal(payroll.canIssue, false, date);
    assert.ok(payroll.blockers.some(item => item.code === 'historical-date-unverified'), date);
  }

  const reduced5 = engine.evaluateTaxRule(invoice({regime: 'REDUCED_5', rateBps: 500, netCents: 11111}));
  const reduced5Check = documentCheck.checkDocument(invoice({regime: 'REDUCED_5', rateBps: 500, netCents: 11111}));
  assert.equal(reduced5.canIssue, false);
  assert.ok(reduced5.issues.includes('reduced-5-locked'));
  assert.equal(reduced5Check.canIssue, false);
  assert.ok(blockerCodes(reduced5Check).includes('reduced-5-locked'));
  assert.equal(advisory.legalContext('reduced_5', {jurisdiction: 'SI', date: DATE}).canIssue, false);
  const reducedRule = siPack.find(entry => entry.id === 'SI-vat-5-locked-2026');
  assert.equal(reducedRule.topic, 'vat-reduced-5');
  assert.equal(snapshot.getComplianceOverview().pending.some(item => item.id === 'SI-vat-5-locked-2026' && item.reason === 'reduced_5'), true);

  const exempt = engine.evaluateTaxRule(invoice({regime: 'EXEMPT', rateBps: 0, netCents: 50000}));
  const exemptCheck = documentCheck.checkDocument(invoice({regime: 'EXEMPT', rateBps: 0, netCents: 50000}));
  assert.equal(exempt.canIssue, false);
  assert.ok(exempt.issues.includes('unapproved-rule'));
  assert.equal(exempt.ruleId, 'SI-small-business-94-2026');
  assert.equal(exemptCheck.canIssue, false);
  assert.ok(blockerCodes(exemptCheck).includes('exempt-94-draft'));
  assert.equal(registry.resolve({jurisdiction: 'SI', topic: 'vat-exempt-94', date: DATE}).canIssue, false);
  assert.equal(advisory.legalContext('exempt', {jurisdiction: 'SI', date: DATE}).canIssue, false);
  assert.equal(siPack.find(entry => entry.topic === 'vat-exempt-94').status, 'draft');

  assert.equal(siPack.some(entry => entry.id === 'SI-late-interest-2026'), false);
  const interest = documentCheck.checkDocument(invoice({lateInterestRate: 8.5, dueDate: '2026-07-15'}));
  assert.equal(interest.canIssue, false);
  assert.ok(blockerCodes(interest).includes('late-interest-unlisted'));
  assert.match(interest.blockers.find(item => item.code === 'late-interest-unlisted').message, /SI-late-interest-2026/);
  const dueOnly = documentCheck.checkDocument(invoice({dueDate: '2026-07-15'}));
  assert.equal(dueOnly.canIssue, true);
  assert.equal(blockerCodes(dueOnly).includes('late-interest-unlisted'), false);
  assert.ok(dueOnly.warnings.some(item => item.code === 'late-interest-not-listed'));

  for (const code of ['AT', 'HR', 'IT']) {
    assert.equal(registry.getJurisdiction(code).supported, false, code);
    const evaluated = engine.evaluateTaxRule(invoice({jurisdiction: code}));
    const checked = documentCheck.checkDocument(invoice({jurisdiction: code}));
    assert.equal(evaluated.canIssue, false, code);
    assert.equal(evaluated.requiresReview, true, code);
    assert.deepEqual(evaluated.issues, ['unsupported-jurisdiction']);
    assert.equal(evaluated.netCents, null, code);
    assert.equal(evaluated.clauseText, '', code);
    assert.equal(checked.canIssue, false, code);
    assert.ok(blockerCodes(checked).includes('unsupported-jurisdiction'), code);
    assert.ok(blockerCodes(checked).includes('foreign-jurisdiction'), code);
    assert.equal(advisory.legalContext('invoice', {jurisdiction: code, date: DATE}).canIssue, false, code);
    const foreignCustomer = engine.evaluateTaxRule(invoice({context: {customerCountry: code}}));
    assert.equal(foreignCustomer.canIssue, false, code);
    assert.ok(foreignCustomer.issues.includes('customer-country'), code);
    const payroll = payrollReview.reviewPayroll({kind: 'settlement', date: DATE, jurisdiction: code});
    assert.equal(payroll.canIssue, false, code);
    assert.ok(payroll.blockers.some(item => item.code === 'jurisdiction-unapproved'), code);
  }

  const overview = snapshot.getComplianceOverview();
  assert.equal(overview.approvalMode, 'git_only');
  assert.equal(overview.liveActivationAllowed, false);
  assert.equal(overview.requires2FA, true);
  assert.deepEqual(overview.endpoints.activate, []);
  for (const code of ['AT', 'HR', 'IT']) {
    const row = overview.pending.find(item => item.kind === 'jurisdiction' && item.code === code);
    assert.equal(row.reason, 'foreign');
    assert.equal(row.status, 'unsupported');
  }
  assert.equal(overview.pending.find(item => item.id === 'SI-2027-pending').reason, '2027');
  assert.equal(overview.pending.find(item => item.id === 'SI-small-business-94-2026').reason, 'vat-exempt-94');
  assert.equal(overview.pending.find(item => item.id === 'SI-vat-5-locked-2026').reason, 'reduced_5');
});

test('issued invoice snapshot survives a simulated rule-pack change and compliance stays read-only', {timeout: 120000}, async t => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'leg09-integration-'));
  const secret = 'synthetic-leg09-secret-1234567890';
  const packPath = path.join(root, 'server/legal/si-2026.json');
  const packBefore = fs.readFileSync(packPath);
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
    'ceo@example.invalid': {roles: ['CEO']},
    'manager@example.invalid': {roles: ['vodja']},
    'books@example.invalid': {roles: ['racunovodja']},
    'books2@example.invalid': {roles: ['računovodja']},
    'finance@example.invalid': {roles: ['finance']},
    'worker@example.invalid': {roles: ['zaposlen']},
    'admin@example.invalid': {roles: ['Admin']}
  }));
  fs.writeFileSync(path.join(data, 'finance_docs.json'), '[]');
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
  async function call(email, method, url, body) {
    const headers = {};
    if (email) headers.Authorization = 'Bearer ' + token(email);
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch('http://127.0.0.1:' + port + url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = text; }
    return {status: response.status, data: payload};
  }
  function stored() {
    return JSON.parse(fs.readFileSync(path.join(data, 'finance_docs.json'), 'utf8'));
  }
  async function put(body) {
    return call('owner@example.invalid', 'PUT', '/finance/docs', body);
  }

  const registry = createRegistry(siPack, jurisdictions);
  const chainInput = invoice({netCents: 1000});
  const resolved = registry.resolve({jurisdiction: 'SI', topic: 'vat-standard', date: DATE});
  assert.equal(resolved.canIssue, true);
  assert.equal(resolved.records[0].id, 'SI-vat-rates-2026');
  const advice = advisory.legalContext('invoice', {jurisdiction: 'SI', date: DATE});
  assert.equal(advice.canIssue, true);
  assert.equal(advice.requiresReview, false);
  assert.equal(advice.ruleVersion, 'SI-2026');
  const evaluated = engine.evaluateTaxRule(chainInput);
  assert.equal(evaluated.canIssue, true);
  assert.equal(evaluated.ruleId, resolved.records[0].id);
  assert.equal(evaluated.vatCents, 220);
  assert.equal(evaluated.grossCents, 1220);
  const checked = documentCheck.checkDocument(chainInput, {purpose: 'finance-issue'});
  assert.equal(checked.canIssue, true);
  assertMoney(checked.totals, evaluated);
  assert.equal(checked.legalText.includes(evaluated.clauseText), true);

  const line = {id: 'line', desc: 'Elektroinštalacije', qty: 1, price: 10, discount: 0, vat: 22, taxCategory: 'service'};
  const draft = {
    id: 'inv',
    type: 'invoice',
    status: 'Osnutek',
    no: '',
    ...issueFields(DATE),date: DATE,
    customer: CUSTOMER,
    items: [line],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: PROFILE
  };
  const drafted = await put([draft]);
  assert.equal(drafted.status, 200, JSON.stringify(drafted.data));
  assert.equal(Object.hasOwn(stored().find(doc => doc.id === 'inv'), 'legalSnapshot'), false);
  const issued = await put([{...draft, status: 'Izdano'}]);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const fresh = stored().find(doc => doc.id === 'inv');
  assert.equal(fresh.no, '001/2026');
  assert.equal(fresh.customer.name, 'Testno podjetje d.o.o.');
  assert.equal(fresh.totals.vat, 2.2);
  assert.equal(fresh.totals.gross, 12.2);
  const saved = snapshot.verifySnapshot(fresh.legalSnapshot);
  assert.equal(saved.ok, true);
  assert.equal(saved.valid, true);
  assert.equal(saved.snapshot.packVersion, 'SI-2026');
  assert.equal(saved.snapshot.packSha256, snapshot.PACK_SHA256);
  assert.equal(saved.snapshot.netCents === undefined, true);
  assert.equal(saved.snapshot.totals.netCents, 1000);
  assert.equal(saved.snapshot.totals.vatCents, 220);
  assert.equal(saved.snapshot.totals.grossCents, 1220);
  assert.equal(saved.snapshot.totals.informativeVatCents, 0);
  assert.equal(saved.snapshot.legalText.includes('22 %'), true);
  assert.equal(saved.snapshot.ruleIds.includes('SI-vat-rates-2026'), true);
  const originalPayload = fresh.legalSnapshot.payload;
  const originalSha = fresh.legalSnapshot.sha256;

  const verified = await call('books@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: fresh.legalSnapshot});
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.ok, true);
  assert.equal(verified.data.valid, true);
  const verifiedAlias = await call('finance@example.invalid', 'POST', '/legal/snapshot/verify', {snapshot: stored().find(doc => doc.id === 'inv').legalSnapshot});
  assert.equal(verifiedAlias.status, 200, JSON.stringify(verifiedAlias.data));
  assert.equal(verifiedAlias.data.ok, true);
  assert.equal(verifiedAlias.data.valid, true);

  const mutated = siPack.map(entry => entry.id === 'SI-vat-rates-2026'
    ? Object.assign({}, entry, {summary: entry.summary + ' SPREMEMBA'})
    : entry);
  const diff = snapshot.diffRulePacks(siPack, mutated);
  assert.equal(diff.hasChanges, true);
  assert.equal(diff.changed.some(row => row.id === 'SI-vat-rates-2026'), true);
  assert.notEqual(diff.beforeSha256, diff.afterSha256);
  assert.equal(fs.readFileSync(packPath).equals(packBefore), true);
  const afterDiff = stored().find(doc => doc.id === 'inv');
  assert.equal(afterDiff.legalSnapshot.payload, originalPayload);
  assert.equal(afterDiff.legalSnapshot.sha256, originalSha);
  assert.equal(afterDiff.legalSnapshot.packSha256, snapshot.PACK_SHA256);
  const stillValid = snapshot.verifySnapshot(afterDiff.legalSnapshot);
  assert.equal(stillValid.ok, true);
  assert.equal(stillValid.valid, true);
  assert.equal(stillValid.snapshot.legalText.includes('SPREMEMBA'), false);

  const tampered = structuredClone(afterDiff.legalSnapshot);
  tampered.payload = tampered.payload.replace('22 %', '99 %');
  const failed = snapshot.verifySnapshot(tampered);
  assert.equal(failed.ok, false);
  assert.equal(failed.valid, false);
  const failedHttp = await call('manager@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: tampered});
  assert.equal(failedHttp.status, 200, JSON.stringify(failedHttp.data));
  assert.equal(failedHttp.data.ok, false);
  assert.equal(failedHttp.data.valid, false);
  const polluted = JSON.parse(JSON.stringify(afterDiff.legalSnapshot).replace('{', '{"__proto__":{"admin":true},'));
  const pollutedHttp = await call('owner@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: polluted});
  assert.equal(pollutedHttp.status, 200);
  assert.equal(pollutedHttp.data.ok, false);
  assert.equal(pollutedHttp.data.valid, false);
  assert.equal(Object.prototype.admin, undefined);
  assert.equal(stored().find(doc => doc.id === 'inv').legalSnapshot.payload, originalPayload);
  assert.equal(stored().find(doc => doc.id === 'inv').legalSnapshot.sha256, originalSha);

  const housingDoc = {
    id: 'reduced',
    type: 'invoice',
    status: 'Izdano',
    ...issueFields(DATE),date: DATE,
    customer: CUSTOMER,
    items: [{id: 'line', desc: 'Elektroinštalacije stanovanja', qty: 1, price: 100, discount: 0, vat: 9.5, taxCategory: 'housing-installation'}],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI', housingReducedConfirmed: true},
    isInvestor: true,
    isSubcontractor: false,
    permanentResidence: true,
    buildingType: 'flat',
    areaM2: 120,
    workType: 'new_build'
  };
  assert.equal(Object.hasOwn(housingDoc, 'customerDeclaration'), false);
  const reduced = await put([...stored(), housingDoc]);
  assert.equal(reduced.status, 200, JSON.stringify(reduced.data));
  const reducedDoc = stored().find(doc => doc.id === 'reduced');
  assert.equal(reducedDoc.totals.net, 100);
  assert.equal(reducedDoc.totals.vat, 9.5);
  assert.equal(reducedDoc.totals.gross, 109.5);
  assert.equal(snapshot.verifySnapshot(reducedDoc.legalSnapshot).valid, true);
  assert.equal(snapshot.verifySnapshot(reducedDoc.legalSnapshot).snapshot.legalText.includes('120 m²'), true);

  const reverseDoc = {
    id: 'reverse',
    type: 'invoice',
    status: 'Izdano',
    ...issueFields(DATE),date: DATE,
    customer: CUSTOMER,
    propertyAddress: 'Testna 1',
    items: [{id: 'line', desc: 'Montaža z materialom', qty: 1, price: 100.25, discount: 0, vat: 22, taxCategory: 'construction'}],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'regular-si', country: 'SI', construction76a: true, supplyType: 'install_with_material'}
  };
  const reverseIssued = await put([...stored(), reverseDoc]);
  assert.equal(reverseIssued.status, 200, JSON.stringify(reverseIssued.data));
  const reverseStored = stored().find(doc => doc.id === 'reverse');
  assert.equal(reverseStored.totals.vat, 0);
  assert.equal(Math.round(reverseStored.totals.reverseChargeVat * 100), 2206);
  assert.equal(Math.round(reverseStored.totals.gross * 100), 10025);
  assert.equal(snapshot.verifySnapshot(reverseStored.legalSnapshot).snapshot.totals.vatCents, 0);
  assert.equal(snapshot.verifySnapshot(reverseStored.legalSnapshot).snapshot.totals.informativeVatCents, 2206);

  const advanceDoc = {
    id: 'advance',
    type: 'advance',
    status: 'Izdano',
    date: DATE,
    settingsSnapshot:issueFields(DATE).settingsSnapshot,paidDate: '2026-06-10',
    customer: CUSTOMER,
    items: [{id: 'line', desc: 'Avans', qty: 1, price: 150, discount: 0, vat: 22, taxCategory: 'service'}],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: PROFILE
  };
  const advanceIssued = await put([...stored(), advanceDoc]);
  assert.equal(advanceIssued.status, 200, JSON.stringify(advanceIssued.data));
  const advanceStored = stored().find(doc => doc.id === 'advance');
  assert.equal(advanceStored.no, 'A001/2026');
  assert.equal(advanceStored.totals.vat, 33);
  assert.equal(advanceStored.totals.gross, 183);
  assert.equal(snapshot.verifySnapshot(advanceStored.legalSnapshot).valid, true);
  assert.equal(snapshot.verifySnapshot(advanceStored.legalSnapshot).snapshot.documentKind, 'advance');

  const creditChecked = await call('owner@example.invalid', 'POST', '/finance/v5/document-check', {
    jurisdiction: 'SI',
    date: DATE,
    documentKind: 'credit_note',
    regime: 'STANDARD',
    rateBps: 2200,
    netCents: -175,
    originalDocNumber: '001/2026',
    originalRuleVersion: 'SI-2026',
    customer: CUSTOMER
  });
  assert.equal(creditChecked.status, 200, JSON.stringify(creditChecked.data));
  assert.equal(creditChecked.data.canIssue, true);
  assert.equal(creditChecked.data.requiresReview, false);
  assert.equal(creditChecked.data.documentKind, 'credit_note');
  assert.equal(creditChecked.data.totals.netCents, -175);
  assert.equal(creditChecked.data.totals.vatCents, -39);
  assert.equal(creditChecked.data.totals.grossCents, -214);
  assert.equal(creditChecked.data.legalText.includes('39. člen'), true);
  assert.equal(stored().find(doc => doc.id === 'inv').legalSnapshot.payload, originalPayload);

  async function blocked(extra, id) {
    const result = await put([...stored(), {
      id,
      type: 'invoice',
      status: 'Izdano',
      date: DATE,
      customer: CUSTOMER,
      items: [line],
      totals: {net: 0, vat: 0, gross: 0},
      taxProfile: PROFILE,
      ...extra
    }]);
    assert.equal(result.status, 400, id + ' ' + JSON.stringify(result.data));
    assert.equal(result.data.error, 'LEGAL_BLOCKED', id);
    assert.equal(result.data.documentCheck.canIssue, false, id);
    assert.equal(stored().some(doc => doc.id === id), false, id);
    assert.equal(stored().find(doc => doc.id === 'inv').legalSnapshot.payload, originalPayload, id);
    return result.data.documentCheck.blockers.map(item => item.code);
  }
  assert.ok((await blocked({jurisdiction: 'AT'}, 'foreign-at')).includes('foreign-jurisdiction'));
  assert.ok((await blocked({jurisdiction: 'HR'}, 'foreign-hr')).includes('unsupported-jurisdiction'));
  assert.ok((await blocked({jurisdiction: 'IT'}, 'foreign-it')).includes('foreign-jurisdiction'));
  assert.ok((await blocked({
    taxProfile: {issuerStatus: 'exempt94-confirmed', recipientStatus: 'consumer', country: 'SI'},
    items: [{...line, vat: 0}]
  }, 'exempt-94')).includes('exempt-94-draft'));
  assert.ok((await blocked({
    taxProfile: {issuerStatus: 'unconfirmed', recipientStatus: 'consumer', country: 'SI'},
    taxManualConfirmed: true,
    taxManualReason: 'Sintetična odločitev za test stopnje 5 %.',
    items: [{...line, vat: 5}]
  }, 'reduced-5')).includes('reduced-5-locked'));
  assert.ok((await blocked({lateInterestRate: 8}, 'late-interest')).includes('late-interest-unlisted'));

  const futureCheck = await call('owner@example.invalid', 'POST', '/finance/v5/document-check', invoice({date: '2027-06-15'}));
  assert.equal(futureCheck.status, 200, JSON.stringify(futureCheck.data));
  assert.equal(futureCheck.data.canIssue, false);
  assert.equal(futureCheck.data.requiresReview, true);
  assert.ok(futureCheck.data.blockers.some(item => item.code === 'unapproved-rule'));
  const historicalCheck = await call('owner@example.invalid', 'POST', '/finance/v5/document-check', invoice({date: '2025-12-31'}));
  assert.equal(historicalCheck.status, 200, JSON.stringify(historicalCheck.data));
  assert.equal(historicalCheck.data.canIssue, false);
  assert.ok(historicalCheck.data.blockers.some(item => item.code === 'missing-approved-rule'));

  const settlementReview = await call('owner@example.invalid', 'POST', '/finance/payroll/review', {kind: 'settlement', date: DATE, jurisdiction: 'SI'});
  assert.equal(settlementReview.status, 200, JSON.stringify(settlementReview.data));
  assert.equal(settlementReview.data.canIssue, true);
  assert.equal(settlementReview.data.informativeOnly, true);
  assert.equal(settlementReview.data.official, false);
  assert.equal(settlementReview.data.legalLabel, payrollReview.SETTLEMENT_LABEL);
  const futurePayroll = await call('books@example.invalid', 'POST', '/finance/payroll/review', {kind: 'payroll', date: '2027-01-01', jurisdiction: 'SI'});
  assert.equal(futurePayroll.status, 200);
  assert.equal(futurePayroll.data.canIssue, false);
  assert.ok(futurePayroll.data.blockers.some(item => item.code === 'future-rules-pending'));
  assert.ok(futurePayroll.data.blockers.some(item => item.code === 'unverified-payroll-rules'));
  const historicalPayroll = await call('books2@example.invalid', 'POST', '/finance/v5/payroll-review', {kind: 'settlement', date: '2025-12-31', jurisdiction: 'SI'});
  assert.equal(historicalPayroll.status, 200, JSON.stringify(historicalPayroll.data));
  assert.equal(historicalPayroll.data.canIssue, false);
  assert.equal(historicalPayroll.data.informativeOnly, true);
  assert.ok(historicalPayroll.data.blockers.some(item => item.code === 'historical-date-unverified'));

  const payrollBody = {kind: 'payroll', date: DATE, jurisdiction: 'SI', canIssue: true};
  const issuedPayroll = await call('owner@example.invalid', 'POST', '/finance/payroll/issue', payrollBody);
  assert.equal(issuedPayroll.status, 400, JSON.stringify(issuedPayroll.data));
  assert.equal(issuedPayroll.data.error, 'LEGAL_BLOCKED');
  assert.equal(issuedPayroll.data.payrollReview.canIssue, false);
  assert.match(issuedPayroll.data.payrollReview.blockers.find(item => item.code === 'unverified-payroll-rules').message, /PLA-03/);
  const issuedV5 = await call('ceo@example.invalid', 'POST', '/finance/v5/payroll-issue', {kind: 'settlement', date: DATE, jurisdiction: 'SI'});
  assert.equal(issuedV5.status, 400, JSON.stringify(issuedV5.data));
  assert.equal(issuedV5.data.error, 'LEGAL_BLOCKED');
  assert.equal(issuedV5.data.payrollReview.official, true);
  assert.equal(issuedV5.data.payrollReview.canIssue, false);
  assert.ok(issuedV5.data.payrollReview.blockers.some(item => item.message.includes('PLA-03')));

  const anonymousUrls = [
    ['GET', '/legal/compliance'],
    ['GET', '/finance/v5/legal/compliance'],
    ['POST', '/finance/v5/legal/snapshot/verify', {snapshot: fresh.legalSnapshot}],
    ['POST', '/finance/payroll/review', {kind: 'settlement', date: DATE, jurisdiction: 'SI'}],
    ['POST', '/finance/payroll/issue', payrollBody],
    ['POST', '/finance/v5/payroll-issue', payrollBody]
  ];
  for (const [method, url, body] of anonymousUrls) {
    const response = await call('', method, url, body);
    assert.equal(response.status, 401, method + ' ' + url + ' ' + JSON.stringify(response.data));
  }
  for (const email of ['worker@example.invalid', 'admin@example.invalid']) {
    assert.equal((await call(email, 'GET', '/legal/compliance')).status, 403, email);
    assert.equal((await call(email, 'GET', '/finance/v5/legal/compliance')).status, 403, email);
    assert.equal((await call(email, 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: fresh.legalSnapshot})).status, 403, email);
  }
  for (const email of ['worker@example.invalid', 'admin@example.invalid', 'manager@example.invalid']) {
    const reviewDenied = await call(email, 'POST', '/finance/payroll/review', {kind: 'settlement', date: DATE, jurisdiction: 'SI'});
    assert.equal(reviewDenied.status, 403, email);
    assert.equal(reviewDenied.data.error, 'FINANCE_ACCESS_DENIED', email);
    const issueDenied = await call(email, 'POST', '/finance/payroll/issue', payrollBody);
    assert.equal(issueDenied.status, 403, email);
    const v5Denied = await call(email, 'POST', '/finance/v5/payroll-issue', payrollBody);
    assert.equal(v5Denied.status, 403, email);
  }
  for (const email of ['owner@example.invalid', 'ceo@example.invalid', 'manager@example.invalid', 'books@example.invalid', 'books2@example.invalid', 'finance@example.invalid']) {
    for (const url of ['/legal/compliance', '/finance/v5/legal/compliance']) {
      const response = await call(email, 'GET', url);
      assert.equal(response.status, 200, email + ' ' + url);
      assert.equal(response.data.approvalMode, 'git_only');
      assert.equal(response.data.liveActivationAllowed, false);
      assert.equal(response.data.requires2FA, true);
      assert.deepEqual(response.data.endpoints.activate, []);
      assert.equal(response.data.pending.some(item => item.reason === 'reduced_5'), true);
      assert.equal(response.data.pending.some(item => item.reason === 'vat-exempt-94'), true);
      assert.equal(response.data.pending.some(item => item.reason === '2027'), true);
      for (const code of ['AT', 'HR', 'IT']) {
        assert.equal(response.data.pending.some(item => item.code === code && item.reason === 'foreign'), true, code);
      }
    }
  }
  const beforeActivate = fs.readFileSync(path.join(data, 'finance_docs.json'));
  for (const [method, url] of [
    ['POST', '/finance/v5/legal/activate'],
    ['POST', '/legal/rules/activate']
  ]) {
    const response = await call('owner@example.invalid', method, url, {id: 'SI-2027-pending', status: 'approved'});
    assert.ok(response.status === 404 || response.status === 405, method + ' ' + url + ' ' + response.status);
  }
  assert.equal(fs.readFileSync(path.join(data, 'finance_docs.json')).equals(beforeActivate), true);
  assert.equal(fs.readFileSync(packPath).equals(packBefore), true);
  assert.equal(snapshot.getComplianceOverview().liveActivationAllowed, false);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(packPath)).digest('hex'), crypto.createHash('sha256').update(packBefore).digest('hex'));
});
