'use strict';
const issueFields=require('./legal-issue-fixture.cjs');

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');
const check = require('../server/legal/document-check');
const engine = require('../server/legal/engine');
const pack = require('../server/legal/si-2026.json');
const calc = require('../web/finance-calc');
const preparation = require('../server/document-preparation');
const documents = require('../server/v5-documents');

const DATE = '2026-06-15';
const clause = id => pack.find(entry => entry.id === id).clauseText;
const codes = result => result.blockers.map(item => item.code);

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
    areaM2: 85,
    workType: 'new_build'
  }, overrides || {});
}

function financeDoc(overrides) {
  const items = [{
    id: 'line',
    desc: 'Delo',
    qty: 1,
    price: 10,
    discount: 0,
    vat: 22,
    tax: {vat: 22, mode: 'standard'},
    taxCategory: 'service'
  }];
  const totals = calc.issuedDocumentTotals(items);
  return Object.assign({
    type: 'invoice',
    status: 'Izdano',
    no: '001/2026',
    date: '2026-11-01',
    items,
    totals,
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'},
    customer: {name: 'Kupec'}
  }, overrides || {});
}

function assertClosed(result) {
  assert.equal(result.ok, false);
  assert.equal(result.canIssue, false);
  assert.equal(result.requiresReview, true);
}

function assertPackText(result) {
  const lines = result.legalText === '' ? [] : result.legalText.split('\n');
  for (const line of lines) assert.ok(pack.some(entry => entry.clauseText === line), line);
  for (const item of result.legalClauses) {
    assert.equal(item.clauseText, clause(item.ruleId));
    assert.equal(item.sourceUrl, pack.find(entry => entry.id === item.ruleId).sourceUrl);
  }
}

test('standard 22 percent and article 139 grouped rounding match the engine', () => {
  const standard = check.checkDocument(invoice());
  assert.equal(standard.ok, true);
  assert.equal(standard.canIssue, true);
  assert.equal(standard.requiresReview, false);
  assert.equal(standard.documentKind, 'invoice');
  assert.equal(standard.jurisdiction, 'SI');
  assert.equal(standard.date, DATE);
  assert.deepEqual(codes(standard), []);
  assert.deepEqual(standard.totals, {netCents: 10000, vatCents: 2200, grossCents: 12200, informativeVatCents: 0});
  assert.equal(standard.totalsByRate.length, 1);
  assert.equal(standard.legalText.includes(clause('SI-vat-rates-2026')), true);
  assert.equal(standard.legalText.includes(clause('SI-rounding-139-2026')), true);
  assert.equal(standard.advisory.canIssue, true);
  assertPackText(standard);

  const lines = [
    {regime: 'STANDARD', rateBps: 2200, netCents: 1025},
    {regime: 'STANDARD', rateBps: 2200, netCents: 1025}
  ];
  const grouped = check.checkDocument(invoice({lines, netCents: undefined, regime: undefined, rateBps: undefined}));
  const math = engine.calculateGroupedTotals(lines);
  assert.equal(grouped.canIssue, true);
  assert.equal(grouped.totals.vatCents, 451);
  assert.equal(grouped.totals.vatCents, math.vatCents);
  assert.equal(grouped.totals.grossCents, 2501);
  assert.notEqual(grouped.totals.vatCents, 452);
  assert.equal(grouped.legalClauses.some(item => item.ruleId === 'SI-rounding-139-2026'), true);

  const preview = check.checkDocument(invoice({
    lines,
    previewTotals: {netCents: 2050, vatCents: 452, grossCents: 2502, informativeVatCents: 0}
  }));
  assertClosed(preview);
  assert.ok(codes(preview).includes('totals-mismatch'));
  const pdf = check.checkDocument(invoice({
    lines,
    pdfTotals: {net: 20.5, vat: 4.52, gross: 25.02}
  }));
  assert.ok(codes(pdf).includes('totals-mismatch'));
  const stored = check.checkDocument(invoice({
    totals: {netCents: 10000, vatCents: 2200, grossCents: 12200, informativeVatCents: 0}
  }));
  assert.equal(stored.canIssue, true);
});

test('76.a reverse charge bills zero VAT and keeps the static clause', () => {
  const issued = check.checkDocument(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10000,
    context: reverseContext
  }));
  assert.equal(issued.canIssue, true);
  assert.equal(issued.totals.vatCents, 0);
  assert.equal(issued.totals.grossCents, 10000);
  assert.equal(issued.totals.informativeVatCents, 2200);
  assert.equal(issued.legalText.includes(clause('SI-reverse-charge-76a-2026')), true);
  assert.equal(issued.legalClauses.some(item => item.ruleId === 'SI-reverse-charge-76a-2026'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(reverseContext, 'customerDeclaration'), false);

  const missing = check.checkDocument(invoice({regime: 'REVERSE_CHARGE_76A', context: {}}));
  assertClosed(missing);
  assert.ok(codes(missing).includes('reverse-charge-vat-id'));

  const billed = check.checkDocument(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10000,
    vatCents: 2200,
    context: reverseContext
  }));
  assertClosed(billed);
  assert.ok(codes(billed).includes('reverse-charge-vat-billed'));

  const issuer = check.checkDocument(invoice({
    regime: 'REVERSE_CHARGE_76A',
    netCents: 10000,
    issuerVatId: 'ATU12345678',
    context: reverseContext
  }));
  assertClosed(issuer);
  assert.ok(codes(issuer).includes('reverse-charge-issuer-vat-id'));
  for (const text of [issued.legalText, missing.legalText, billed.legalText]) {
    assert.equal(text.includes('ATU12345678'), false);
    assert.equal(text.includes(reverseContext.customerVatId), false);
  }
});

test('9.5 percent housing does not need a customer declaration and blocks the stated exceptions', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(socialContext(), 'customerDeclaration'), false);
  const social = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    netCents: 8550,
    context: socialContext()
  }));
  assert.equal(social.canIssue, true);
  assert.equal(social.requiresReview, false);
  assert.equal(social.totals.vatCents, 812);
  assert.equal(social.legalText.includes(clause('SI-vat-reduced-95-social-2026')), true);

  const flatLimit = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({areaM2: 120})
  }));
  assert.equal(flatLimit.canIssue, true);
  const houseLimit = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({buildingType: 'house', areaM2: 250, workType: 'renovation'})
  }));
  assert.equal(houseLimit.canIssue, true);
  assert.equal(houseLimit.legalClauses.some(item => item.ruleId === 'SI-vat-reduced-95-social-2026'), true);

  const declared = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext(),
    customerDeclaration: false
  }));
  assert.equal(declared.canIssue, true);

  const material = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({buildingType: 'house', areaM2: 310, workType: 'renovation', materialSharePct: 60})
  }));
  assertClosed(material);
  assert.ok(codes(material).includes('reduced-95-material-share'));

  const subcontractor = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({isSubcontractor: true}),
    customerDeclaration: true
  }));
  assertClosed(subcontractor);
  assert.ok(codes(subcontractor).includes('reduced-95-subcontractor'));

  const oversized = check.checkDocument(invoice({
    regime: 'REDUCED_95',
    rateBps: 950,
    context: socialContext({areaM2: 180, workType: 'new_build', materialSharePct: 10})
  }));
  assertClosed(oversized);
  assert.ok(codes(oversized).includes('reduced-95-private-new-build'));
});

test('5 percent stays locked and article 94 exempt stays fail-closed while draft', () => {
  const reduced = pack.find(entry => entry.id === 'SI-vat-5-locked-2026');
  const exemptRule = pack.find(entry => entry.id === 'SI-small-business-94-2026');
  assert.equal(exemptRule.status, 'draft');
  assert.equal(exemptRule.topic, 'vat-exempt-94');
  const reduced5 = check.checkDocument(invoice({regime: 'REDUCED_5', rateBps: 500, netCents: 10000}));
  assertClosed(reduced5);
  assert.ok(codes(reduced5).includes('reduced-5-locked'));
  assert.equal(reduced5.legalText.includes(reduced.clauseText), true);
  assert.equal(reduced5.legalText.includes('5 %'), true);

  const exempt = check.checkDocument(invoice({regime: 'EXEMPT', rateBps: 0, netCents: 5000}));
  assertClosed(exempt);
  assert.ok(codes(exempt).includes('exempt-94-draft'));
  assert.ok(codes(exempt).includes('unapproved-rule'));
  assert.equal(exempt.legalText.includes(exemptRule.clauseText), true);
  assert.equal(exempt.legalClauses.some(item => item.ruleId === 'SI-small-business-94-2026' && item.status === 'draft'), true);
});

test('advances, credit notes and proformas follow the document rules', () => {
  const advance = check.checkDocument(invoice({
    documentKind: 'advance',
    context: {paymentReceivedDate: '2026-03-01'},
    advanceAmountCents: 12200
  }));
  assert.equal(advance.canIssue, true);
  assert.equal(advance.documentKind, 'advance');
  assert.equal(advance.legalText.includes(clause('SI-advance-33-2026')), true);
  assert.equal(advance.totals.vatCents, 2200);

  const unpaid = check.checkDocument(invoice({documentKind: 'advance', context: {}}));
  assertClosed(unpaid);
  assert.ok(codes(unpaid).includes('advance-payment-date'));
  const latePaid = check.checkDocument(invoice({
    documentKind: 'advance',
    date: DATE,
    paidDate: '2026-07-01',
    regime: 'STANDARD',
    rateBps: 2200,
    netCents: 10000
  }));
  assertClosed(latePaid);
  assert.ok(codes(latePaid).includes('advance-payment-after-issue'));
  const wrongAmount = check.checkDocument(invoice({
    documentKind: 'advance',
    context: {paymentReceivedDate: '2026-03-01'},
    advanceAmount: 10
  }));
  assert.ok(codes(wrongAmount).includes('advance-amount-mismatch'));

  for (const key of ['originalInvoiceNumber', 'referencedInvoiceNumber', 'creditNoteFor', 'originalDocumentId']) {
    const credit = check.checkDocument(invoice({
      documentKind: 'credit_note',
      netCents: -4000,
      [key]: 'RA-2026-001'
    }));
    assert.equal(credit.canIssue, true, key);
    assert.equal(credit.documentKind, 'credit_note');
    assert.equal(credit.totals.vatCents, -880);
    assert.equal(credit.legalText.includes(clause('SI-credit-note-39-2026')), true);
    assert.equal(credit.legalText.includes('RA-2026-001'), false);
  }
  const missingCredit = check.checkDocument(invoice({documentKind: 'credit_note', netCents: -4000}));
  assertClosed(missingCredit);
  assert.ok(codes(missingCredit).includes('credit-note-reference'));
  assert.ok(codes(missingCredit).includes('credit-note-original'));

  const proforma = check.checkDocument(invoice({documentKind: 'proforma', dueDate: '2026-07-01'}));
  assert.equal(proforma.canIssue, true);
  assert.equal(proforma.requiresReview, false);
  assert.equal(proforma.documentKind, 'proforma');
  assert.ok(proforma.warnings.some(item => item.code === 'proforma-non-fiscal'));
  assert.equal(codes(proforma).includes('payment-reference-required'), false);
});

test('SI00 and SI99 references accept only a strict payment reference', () => {
  const {si00Reference} = require('../server/upn-qr');
  const invoiceRef = si00Reference({type: 'invoice', status: 'Izdano', no: '001/2026'});
  const advanceRef = si00Reference({type: 'advance', status: 'Plačano', no: 'A001/2026'});
  assert.equal(invoiceRef, 'SI00 1-2026');
  assert.equal(advanceRef, 'SI00 1-2026-2');
  for (const reference of [invoiceRef, 'SI001-2026', advanceRef, 'SI99']) {
    const result = check.checkDocument(invoice({reference}));
    assert.equal(result.canIssue, true, reference);
  }
  for (const reference of ['SI00 1 2026', 'SI00\n1-2026', 'SI00 <script>', 'SI00 1-2-3-4', 'SI00 ' + '1'.repeat(21), 'SI12 1', 'SI00 1-02']) {
    const result = check.checkDocument(invoice({reference}));
    assertClosed(result);
    assert.ok(codes(result).includes('invalid-payment-reference'), reference);
    assert.equal(result.legalText.includes('<script>'), false);
    assert.equal(result.legalText.includes(reference), false);
  }
});

test('foreign jurisdictions and statutory interest fail closed without invented rates', () => {
  for (const jurisdiction of ['AT', 'HR', 'IT', 'DE']) {
    const foreign = check.checkDocument(invoice({jurisdiction}));
    assertClosed(foreign);
    assert.ok(codes(foreign).includes('foreign-jurisdiction'));
    assert.ok(codes(foreign).includes('unsupported-jurisdiction'));
    assert.equal(foreign.legalText, '');
    assert.deepEqual(foreign.legalClauses, []);
    assert.equal(foreign.legalText.includes(jurisdiction), false);
    assert.equal(foreign.advisory.canIssue, false);
  }
  assert.equal(pack.some(entry => entry.id === 'SI-late-interest-2026'), false);
  const interest = check.checkDocument(invoice({lateInterestRate: 8.38, interestCents: 100}));
  assertClosed(interest);
  assert.ok(codes(interest).includes('late-interest-unlisted'));
  assert.equal(interest.legalText.includes('8.38'), false);
  assert.equal(interest.legalText.includes('8,38'), false);
  const due = check.checkDocument(invoice({dueDate: '2026-07-01'}));
  assert.equal(due.canIssue, true);
  assert.ok(due.warnings.some(item => item.code === 'late-interest-not-listed'));
});

test('results are frozen, ignore prototype keys and do not call the network', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server/legal/document-check.js'), 'utf8');
  assert.equal(/\bfetch\s*\(/.test(source), false);
  assert.equal(/require\(['"]https?['"]\)/.test(source), false);
  assert.equal(/require\(['"]net['"]\)/.test(source), false);
  const calls = [];
  const previousFetch = global.fetch;
  global.fetch = () => { calls.push('fetch'); throw new Error('network'); };
  try {
    const input = invoice({notes: 'DDV se obračuna po izmišljeni stopnji 99 %'});
    const before = JSON.stringify(input);
    const result = check.checkDocument(input);
    assert.equal(JSON.stringify(input), before);
    assert.equal(result.canIssue, true);
    assert.equal(result.legalText.includes('99 %'), false);
    assert.equal(calls.length, 0);
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.blockers), true);
    assert.equal(Object.isFrozen(result.warnings), true);
    assert.equal(Object.isFrozen(result.legalClauses), true);
    assert.equal(Object.isFrozen(result.totals), true);
    assert.equal(Object.isFrozen(result.totalsByRate), true);
    assert.throws(() => { result.ok = false; }, TypeError);
    assert.throws(() => { result.blockers.push({code: 'x'}); }, TypeError);
    assert.throws(() => { result.totals.netCents = 1; }, TypeError);
    assert.throws(() => { result.legalClauses[0].clauseText = 'spremenjeno'; }, TypeError);

    const polluted = JSON.parse('{"jurisdiction":"SI","date":"2026-06-15","documentKind":"invoice","regime":"EXEMPT","rateBps":0,"netCents":1000,"__proto__":{"canIssue":true,"polluted":true}}');
    const blocked = check.checkDocument(polluted);
    assert.equal(blocked.canIssue, false);
    assert.equal(Object.prototype.canIssue, undefined);
    assert.equal(Object.prototype.polluted, undefined);
    const constructor = JSON.parse('{"date":"2026-06-15","jurisdiction":"SI","documentKind":"invoice","regime":"STANDARD","rateBps":2200,"netCents":1000,"constructor":{"canIssue":true}}');
    assert.equal(check.checkDocument(constructor).canIssue, true);
    assert.equal(Object.prototype.polluted, undefined);
  } finally {
    if (previousFetch === undefined) delete global.fetch;
    else global.fetch = previousFetch;
  }
});

test('approval blocks invalid documents and issued or archived invoices stay immutable', () => {
  const draft = invoice();
  const before = JSON.stringify(draft);
  const approved = check.assertDocumentCanIssue(draft);
  assert.equal(approved.canIssue, true);
  assert.equal(JSON.stringify(draft), before);
  assert.throws(() => check.assertDocumentCanIssue(invoice({regime: 'EXEMPT', rateBps: 0})), error => {
    assert.equal(error.code, 'document-blocked');
    assert.equal(error.result.canIssue, false);
    assert.ok(error.result.blockers.length > 0);
    return true;
  });

  const issued = financeDoc();
  const price = issued.items[0].price;
  assert.equal(check.isImmutableDocument(issued), true);
  const inspected = check.checkDocument(issued);
  assert.equal(inspected.canIssue, true);
  assert.equal(issued.items[0].price, price);
  assert.throws(() => check.assertDocumentCanIssue(issued), error => error.code === 'immutable-document');

  const archived = financeDoc({type: 'proforma', documentKind: 'proforma', pdfArchive: {status: 'archived'}});
  assert.equal(check.isImmutableDocument(archived), true);
  const archivedView = check.checkDocument(archived);
  assert.equal(archivedView.documentKind, 'proforma');
  assert.equal(archived.items[0].price, 10);
  assert.throws(() => preparation.assertCanIssue(archived), error => error.code === 'immutable-document');
  assert.equal(check.isImmutableDocument(financeDoc({status: 'Osnutek', no: ''})), false);
  assert.equal(check.isImmutableDocument({type: 'proforma', status: 'Izdano', no: 'P001/2026'}), false);

  assert.equal(preparation.assessDocument(invoice()).canIssue, true);
  assert.equal(documents.previewDocument(invoice()).totals.vatCents, 2200);
  assert.equal(check.financeIssueGate(financeDoc()), null);
  assertClosed(check.financeIssueGate(financeDoc({date: '2025-12-31', no: '001/2025'})));
  assertClosed(check.financeIssueGate(financeDoc({date: '2027-02-02', no: '001/2027'})));
  assertClosed(check.financeIssueGate(financeDoc({type: 'credit', no: 'D001/2026'})));
  const blockedGate = check.financeIssueGate(financeDoc({jurisdiction: 'AT'}));
  assert.equal(blockedGate.canIssue, false);
  assert.ok(blockedGate.blockers.some(item => item.code === 'foreign-jurisdiction'));
  const enforced = check.financeIssueGate(financeDoc({type: 'credit', no: 'D001/2027', date: '2027-02-02', enforceLegal: true}));
  assert.ok(enforced.blockers.some(item => item.code === 'credit-note-reference' || item.code === 'credit-note-original' || item.code === 'unapproved-rule'));
});

test('preview and issue routes expose the check without dropping existing fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leg06-routes-'));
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
    const preview = await call('/tax-preview', {
      date: DATE,
      items: [{description: 'Vtičnica', qty: 1, price: 10, taxCategory: 'goods'}],
      taxProfile: {country: 'SI', issuerStatus: 'regular-si', recipientStatus: 'consumer'}
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.items.length, 1);
    assert.equal(preview.data.items[0].tax.vat, 22);
    assert.equal(preview.data.legalAdvisory.canIssue, true);
    assert.equal(preview.data.documentCheck.ok, true);
    assert.equal(preview.data.documentCheck.canIssue, true);
    assert.equal(preview.data.documentCheck.totals.vatCents, 220);
    assert.equal(preview.data.documentCheck.legalText.includes(clause('SI-vat-rates-2026')), true);

    const foreign = await call('/tax-preview', {
      date: DATE,
      jurisdiction: 'HR',
      items: [{description: 'Vtičnica', qty: 1, price: 10, taxCategory: 'goods'}],
      taxProfile: {country: 'HR', issuerStatus: 'regular-si', recipientStatus: 'consumer'}
    });
    assert.equal(foreign.status, 200);
    assert.equal(foreign.data.legalAdvisory.canIssue, false);
    assert.equal(foreign.data.documentCheck.canIssue, false);
    assert.equal(foreign.data.documentCheck.requiresReview, true);

    const direct = await call('/document-check', invoice());
    assert.equal(direct.status, 200);
    assert.equal(direct.data.canIssue, true);
    assert.equal(direct.data.documentKind, 'invoice');
    const blocked = await call('/document-issue', invoice({regime: 'REDUCED_5', rateBps: 500}));
    assert.equal(blocked.status, 400);
    assert.equal(blocked.data.error, 'document-blocked');
    assert.equal(blocked.data.documentCheck.canIssue, false);
    const immutable = await call('/document-issue', financeDoc());
    assert.equal(immutable.status, 400);
    assert.equal(immutable.data.error, 'immutable-document');
    const allowed = await call('/document-issue', invoice());
    assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
    assert.equal(allowed.data.ok, true);
    assert.equal(allowed.data.documentCheck.canIssue, true);
  } finally {
    process.env.NODE_ENV = previous;
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('server issuing blocks legal failures and does not rewrite an issued invoice', {timeout: 90000}, async t => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'leg06-issue-'));
  const secret = 'synthetic-leg06-secret-1234567890';
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  fs.writeFileSync(path.join(data, 'users.json'), JSON.stringify({'owner@example.invalid': {roles: ['Owner']}}));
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
  const token = jwt.sign({sub: 'owner@example.invalid', scope: 'access', ver: 0}, secret, {expiresIn: '5m', algorithm: 'HS256'});
  const headers = {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'};
  async function put(body) {
    const res = await fetch('http://127.0.0.1:' + port + '/finance/docs', {method: 'PUT', headers, body: JSON.stringify(body)});
    return {status: res.status, data: await res.json()};
  }
  function stored() {
    return JSON.parse(fs.readFileSync(path.join(data, 'finance_docs.json'), 'utf8'));
  }
  const profile = {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'};
  const line = {id: 'line', desc: 'Delo', qty: 1, price: 10, discount: 0, vat: 22, taxCategory: 'service'};
  const draft = {...issueFields('2026-11-01'),id: 'inv', type: 'invoice', status: 'Osnutek', no: '', date: '2026-11-01', customer: {name: 'Kupec',address:'Test'}, items: [line], totals: {net: 0, vat: 0, gross: 0}, taxProfile: profile};
  assert.equal((await put([draft])).status, 200);
  const issued = await put([{...draft, status: 'Izdano'}]);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.equal(issued.data.find(doc => doc.id === 'inv').no, '001/2026');
  assert.equal(issued.data.find(doc => doc.id === 'inv').totals.vat, 2.2);
  for (const key of ['customer','serviceDate','settingsSnapshot','dueDate']) {
    const incomplete={...draft,id:'incomplete',status:'Izdano'};
    delete incomplete[key];
    const rejected=await put([...stored(),incomplete]);
    assert.equal(rejected.status,400,key);
    assert.ok(rejected.data.fields?.length,key);
    assert.equal(stored().length,1);
  }
  const firstPdf = issued.data[0].pdfArchive;
  assert.match(firstPdf.pdfSha256,/^[a-f0-9]{64}$/);
  const kept = await put([{
    ...stored().find(doc => doc.id === 'inv'),
    status:'Plačano',paidDate:'2026-11-02',external:true,legalSnapshot:{bad:true},
    items: [{...line, price: 999}],
    totals: {net: 1, vat: 1, gross: 1}
  }]);
  assert.equal(kept.status, 200, JSON.stringify(kept.data));
  assert.equal(stored().find(doc => doc.id === 'inv').items[0].price, 10);
  assert.equal(stored().find(doc => doc.id === 'inv').totals.gross, 12.2);

  assert.deepEqual(stored()[0].pdfArchive,firstPdf);
  assert.equal(stored()[0].external,undefined);
  assert.equal(stored()[0].status,'Plačano');
  const getPdf=()=>fetch('http://127.0.0.1:'+port+'/finance/docs/inv/pdf',{headers});
  const originalPdf=await getPdf();
  assert.equal(originalPdf.status,200);
  assert.equal(require('node:crypto').createHash('sha256').update(Buffer.from(await originalPdf.arrayBuffer())).digest('hex'),firstPdf.pdfSha256);
  const pdfPath=path.join(data,firstPdf.url);
  const originalBytes=fs.readFileSync(pdfPath);
  fs.appendFileSync(pdfPath,'test');
  assert.equal((await getPdf()).status,400);
  fs.writeFileSync(pdfPath,originalBytes);
  const forged=await put([...stored(),{...draft,id:'fake',status:'Izdano',type:'credit',originalDocNumber:'001/2026',referenceDocId:'missing'}]);
  assert.equal(forged.status,400);
  assert.match(forged.data.error,/Dobropis/);

  async function blocked(extra, id) {
    const current = stored();
    const result = await put([...current, {...draft, id, status: 'Izdano', ...extra}]);
    assert.equal(result.status, 400, JSON.stringify(result.data));
    assert.equal(result.data.error, 'LEGAL_BLOCKED');
    assert.equal(result.data.documentCheck.canIssue, false);
    assert.ok(result.data.documentCheck.blockers.length > 0);
    assert.equal(stored().some(doc => doc.id === id), false);
    assert.equal(stored().find(doc => doc.id === 'inv').items[0].price, 10);
    return result.data.documentCheck.blockers.map(item => item.code);
  }
  assert.ok((await blocked({jurisdiction: 'AT'}, 'foreign-at')).includes('foreign-jurisdiction'));
  assert.ok((await blocked({jurisdiction: 'HR'}, 'foreign-hr')).includes('unsupported-jurisdiction'));
  assert.ok((await blocked({jurisdiction: 'IT'}, 'foreign-it')).includes('foreign-jurisdiction'));
  assert.ok((await blocked({
    taxProfile: {issuerStatus: 'exempt94-confirmed', recipientStatus: 'consumer', country: 'SI'}
  }, 'exempt')).includes('exempt-94-draft'));
  assert.ok((await blocked({
    taxProfile: {issuerStatus: 'unconfirmed', recipientStatus: 'consumer', country: 'SI'},
    taxManualConfirmed: true,
    taxManualReason: 'Ročna odločitev za test petih odstotkov.',
    items: [{...line, vat: 5}]
  }, 'reduced5')).includes('reduced-5-locked'));
  assert.ok((await blocked({
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'regular-si', country: 'SI', construction76a: true},
    items: [{...line, taxCategory: 'construction'}]
  }, 'reverse')).includes('reverse-charge-vat-id'));
  assert.ok((await blocked({paymentReference: 'SI00 <script>'}, 'reference')).includes('invalid-payment-reference'));
  assert.ok((await blocked({previewTotals: {netCents: 1, vatCents: 1, grossCents: 2}}, 'preview')).includes('totals-mismatch'));
  assert.ok((await blocked({lateInterestRate: 8}, 'interest')).includes('late-interest-unlisted'));

  await blocked({date:'2027-01-02',dueDate:'2027-01-02',enforceLegal:false},'future');
  await blocked({date:'2025-12-31',dueDate:'2025-12-31'},'past');
  assert.ok((await blocked({payMethod:'kartica'},'card')).includes('fiscal-verification-required'));
  assert.ok((await blocked({reference:'SI00 1-2026',paymentReference:'SI00 2-2026'},'ambiguous-ref')).includes('invalid-payment-reference'));
  const reverseProfile = {issuerStatus: 'regular-si', recipientStatus: 'regular-si', country: 'SI', construction76a: true, supplyType: 'install_with_material'};
  const reverse = await put([...stored(), {
    ...issueFields('2026-11-01'),id: 'reverse-ok',
    type: 'invoice',
    status: 'Izdano',
    no: 'X',
    date: '2026-11-01',
    customer: {name: 'Podjetje',address:'Test', vatId: 'SI12345678'},
    propertyAddress: 'Slovenska cesta 1, Ljubljana',
    items: [{...line, price: 100, taxCategory: 'construction'}],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: reverseProfile
  }]);
  assert.equal(reverse.status, 200, JSON.stringify(reverse.data));
  const reverseDoc = reverse.data.find(doc => doc.id === 'reverse-ok');
  assert.equal(reverseDoc.totals.vat, 0);
  assert.equal(reverseDoc.totals.reverseChargeVat, 22);
  const checked = await fetch('http://127.0.0.1:' + port + '/finance/v5/document-check', {
    method: 'POST',
    headers,
    body: JSON.stringify(invoice())
  });
  const checkedBody = await checked.json();
  assert.equal(checked.status, 200, JSON.stringify(checkedBody));
  assert.equal(checkedBody.canIssue, true);
  assert.equal(checkedBody.legalText.includes(clause('SI-vat-rates-2026')), true);
});
