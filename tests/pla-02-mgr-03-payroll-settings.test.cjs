'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const {spawn} = require('child_process');

const payrollSettings = require('../server/payroll-settings');
const {benefits} = require('../server/payroll-benefits');
const {buildSettlement} = require('../server/settlement-core');
const {SETTLEMENT_LABEL} = require('../server/legal/payroll-review');

const WORKER = 'worker@example.invalid';
const OTHER = 'other@example.invalid';
const QUIET = 'quiet@example.invalid';
const SALARY = 9876.54;
const BONUS = 450.25;
const DEDUCTION = 75.5;
const HOURLY = 18.75;

function user(name, roles, extra) {
  return {name, roles, passwordHash: 'SECRET_HASH_VALUE', finance2fa: {secret: 'SECRET_TOKEN_VALUE'}, ...extra};
}

test('payroll settings normalize legacy members and keep benefit and settlement math', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server/payroll-settings.js'), 'utf8');
  assert.equal(source.includes('fetch('), false);
  assert.equal(source.includes('http.request'), false);
  assert.equal(source.includes('https.request'), false);

  const legacy = payrollSettings.present({
    members: {
      worker: {hourlyRate: 15, mealPerDay: 5, mealMinHours: 4, commuteKm: 0, kmRate: 0}
    }
  }).members.worker;
  assert.equal(legacy.hourlyRate, 15);
  assert.equal(legacy.mealPerDay, 5);
  assert.equal(legacy.mealMinHours, 4);
  assert.equal(legacy.commuteKm, 0);
  assert.equal(legacy.kmRate, 0);
  assert.equal(legacy.type, 'hourly');
  assert.equal(legacy.contract.payModel, 'hourly');
  assert.equal(legacy.contract.hourlyRate, 15);
  assert.ok(legacy.contract.annualLeaveDays >= 20);
  const day = [{email: 'worker', dateISO: '2026-10-23', hours: 8}];
  assert.equal(benefits(legacy, day).meal, 5);
  const people = buildSettlement({kind: 'people', from: '2026-10-01', to: '2026-10-31'}, {
    jobs: [{id: 'j', projectId: 'p', email: 'worker', employee: 'TEST Worker', hours: 8, ts: Date.parse('2026-10-23T12:00:00Z'), dateISO: '2026-10-23', activity: 'Delo', objectEntries: [{objectId: '', activity: 'Delo', materials: []}]}],
    projects: [{id: 'p', name: 'TEST', objects: []}],
    users: {worker: {name: 'TEST Worker'}},
    settings: {companyName: 'TEST', payroll: {members: {worker: legacy}}}
  });
  assert.equal(people.totals.labour, 120);
  assert.equal(people.totals.adjustments, 5);

  const fixed = payrollSettings.present({
    members: {worker: {type: 'monthly', monthlySalary: 1200, mealPerDay: 15, mealMinHours: 4, commuteKm: 0, kmRate: 0}}
  }).members.worker;
  assert.equal(fixed.type, 'monthly');
  assert.equal(fixed.monthlySalary, 1200);
  assert.equal(fixed.contract.payModel, 'monthly');
  assert.equal(fixed.contract.baseSalary, 1200);
  const monthly = buildSettlement({kind: 'people', from: '2026-10-01', to: '2026-10-31'}, {
    jobs: [],
    projects: [],
    users: {worker: {name: 'TEST Worker'}},
    settings: {payroll: {members: {worker: fixed}}}
  });
  assert.equal(monthly.totals.labour, 1200);
});

test('payroll settings reject unsafe keys, bad numbers, and foreign emails without echoing amounts', () => {
  const users = {[WORKER]: {name: 'TEST Worker', roles: ['zaposlen']}};
  const stored = {permissions: {accountant: 'read'}, defaults: {...payrollSettings.BUILTIN_DEFAULTS}, members: {}};
  function update(body, canManagePermissions) {
    return payrollSettings.applyUpdate({stored, body, users, canManagePermissions: canManagePermissions === true});
  }
  const denied = update({permissions: {accountant: 'none'}, members: {[WORKER]: {contract: {baseSalary: SALARY}}}}, false);
  assert.equal(denied.status, 403);
  assert.equal(JSON.stringify(denied).includes(String(SALARY)), false);

  for (const body of [
    JSON.parse('{"__proto__":{"polluted":true}}'),
    JSON.parse('{"constructor":{"prototype":{"polluted":true}}}'),
    JSON.parse('{"prototype":{"polluted":true}}'),
    JSON.parse('{"members":{"__proto__":{"hourlyRate":1}}}'),
    JSON.parse('{"members":{"constructor":{"hourlyRate":1}}}'),
    JSON.parse('{"defaults":{"__proto__":{"weeklyHours":1}}}')
  ]) {
    const result = update(body, true);
    assert.equal(result.ok, false, JSON.stringify(body));
    assert.equal(result.status, 400, JSON.stringify(result));
  }
  assert.equal(Object.prototype.polluted, undefined);

  const cases = [
    [{members: {[WORKER]: {contract: {baseSalary: Number.NaN}}}}, 'baseSalary'],
    [{members: {[WORKER]: {contract: {hourlyRate: Number.POSITIVE_INFINITY}}}}, 'hourlyRate'],
    [{members: {[WORKER]: {contract: {baseSalary: -SALARY}}}}, 'baseSalary'],
    [{defaults: {kmRate: Number.POSITIVE_INFINITY}}, 'kmRate'],
    [{defaults: {mealPerDay: Number.NaN}}, 'mealPerDay'],
    [{defaults: {mealMinHours: -1}}, 'mealMinHours'],
    [{members: {'ghost@example.invalid': {contract: {hourlyRate: 1}}}}, 'ghost'],
    [{members: {[WORKER]: {contract: {employmentType: 'intern'}}}}, 'employmentType'],
    [{members: {[WORKER]: {contract: {payModel: 'weekly'}}}}, 'payModel'],
    [{members: {[WORKER]: {contract: {effectiveFrom: '2026-02-31'}}}}, 'effectiveFrom'],
    [{members: {[WORKER]: {contract: {effectiveFrom: '06/01/2026'}}}}, 'effectiveFrom'],
    [{members: {[WORKER]: {contract: {employmentType: 'full_time', annualLeaveDays: 19}}}}, 'annualLeaveDays'],
    [{members: {[WORKER]: {contract: {employmentType: 'part_time', annualLeaveDays: 19}}}}, 'annualLeaveDays'],
    [{permissions: {accountant: 'admin'}}, 'accountant'],
    [{members: {[WORKER]: {bonuses: [{label: 'TEST', amount: -BONUS}]}}}, 'bonuses'],
    [{members: {[WORKER]: {deductions: [DEDUCTION, {label: 'TEST', amount: Number.NaN}]}}}, 'deductions']
  ];
  for (const [body, token] of cases) {
    const result = update(body, true);
    assert.equal(result.status, 400, token + ' ' + JSON.stringify(result));
    const encoded = JSON.stringify(result);
    assert.equal(encoded.includes(String(SALARY)), false, encoded);
    assert.equal(encoded.includes(String(BONUS)), false, encoded);
    assert.equal(encoded.includes('NaN'), false, encoded);
    assert.equal(encoded.includes('Infinity'), false, encoded);
  }

  const student = update({members: {[WORKER]: {contract: {employmentType: 'student', payModel: 'hourly', annualLeaveDays: 0, hourlyRate: 0, baseSalary: 0}}}}, true);
  assert.equal(student.ok, true, JSON.stringify(student));
  assert.equal(student.payroll.members[WORKER].contract.annualLeaveDays, 0);
  assert.equal(student.payroll.members[WORKER].mealPerDay, 0);
  assert.equal(student.payroll.members[WORKER].kmRate, 0);
  const employee = update({members: {[WORKER]: {contract: {employmentType: 'full_time', payModel: 'monthly', baseSalary: SALARY, hourlyRate: HOURLY, annualLeaveDays: 24, effectiveFrom: '2026-01-15'}, bonuses: [{label: 'Stimulacija', amount: BONUS}, 12], deductions: [{label: 'Odtegljaj', amount: DEDUCTION}], overtimeMultiplier: 0, holidayMultiplier: 0}}}, true);
  assert.equal(employee.ok, true, JSON.stringify(employee));
  const saved = employee.payroll.members[WORKER];
  assert.equal(saved.contract.baseSalary, SALARY);
  assert.equal(saved.monthlySalary, SALARY);
  assert.equal(saved.hourlyRate, HOURLY);
  assert.equal(saved.type, 'monthly');
  assert.equal(saved.contract.annualLeaveDays, 24);
  assert.deepEqual(saved.bonuses, [{label: 'Stimulacija', amount: BONUS}, 12]);
  assert.deepEqual(employee.changedKeys.includes('members.' + WORKER + '.contract.baseSalary'), true);
  const entry = payrollSettings.auditEntry({who: 'owner@example.invalid', when: '2026-12-18T00:00:00.000Z', changedKeys: employee.changedKeys});
  assert.deepEqual(Object.keys(entry).sort(), ['changedKeys', 'when', 'who']);
  const auditText = JSON.stringify(entry);
  assert.equal(auditText.includes(String(SALARY)), false, auditText);
  assert.equal(auditText.includes(String(BONUS)), false, auditText);
  assert.equal(auditText.includes(String(DEDUCTION)), false, auditText);
  assert.equal(auditText.includes(String(HOURLY)), false, auditText);
});

test('preview merges evidenca hours with approved leave and sick leave and does not mutate inputs', () => {
  const jobs = [
    {id: 'j1', email: WORKER, hours: 8, dateISO: '2026-06-02', ts: Date.parse('2026-06-02T12:00:00Z')},
    {id: 'j2', email: WORKER, hours: 3, dateISO: '2026-06-03', ts: Date.parse('2026-06-03T12:00:00Z')},
    {id: 'j3', email: WORKER, hours: 5, dateISO: '2026-06-04', ts: Date.parse('2026-06-04T12:00:00Z')},
    {id: 'outside', email: WORKER, hours: 8, dateISO: '2026-05-20', ts: Date.parse('2026-05-20T12:00:00Z')},
    {id: 'other', email: OTHER, hours: 4, dateISO: '2026-06-02', ts: Date.parse('2026-06-02T12:00:00Z')}
  ];
  const leaves = [
    {id: 'leave', email: WORKER, type: 'leave', status: 'approved', from: '2026-06-08', to: '2026-06-10'},
    {id: 'sick', email: WORKER, type: 'sick', status: 'approved', from: '2026-06-04', to: '2026-06-04'},
    {id: 'pending', email: WORKER, type: 'leave', status: 'pending', from: '2026-06-11', to: '2026-06-11'},
    {id: 'rejected', email: WORKER, type: 'sick', status: 'rejected', from: '2026-06-05', to: '2026-06-05'},
    {id: 'early', email: WORKER, type: 'leave', status: 'approved', from: '2026-05-01', to: '2026-05-02'}
  ];
  const payroll = {
    permissions: {accountant: 'read'},
    defaults: {annualLeaveMinDays: 20, weeklyHours: 40, mealMinHours: 4, mealPerDay: 8.4, kmRate: 0.21},
    members: {
      [WORKER]: {hourlyRate: HOURLY, mealMinHours: 4, mealPerDay: 8.4, commuteKm: 10, kmRate: 0.21, contract: {employmentType: 'full_time', payModel: 'hourly', hourlyRate: HOURLY, baseSalary: 0, weeklyHours: 40, annualLeaveDays: 22, effectiveFrom: ''}},
      [QUIET]: {hourlyRate: 0, mealMinHours: 4, mealPerDay: 0, commuteKm: 0, kmRate: 0}
    }
  };
  const users = {[WORKER]: {name: 'TEST Worker', roles: ['zaposlen']}, [OTHER]: {name: 'TEST Other', roles: ['zaposlen']}};
  const jobsBefore = JSON.stringify(jobs);
  const leavesBefore = JSON.stringify(leaves);
  const payrollBefore = JSON.stringify(payroll);
  const preview = payrollSettings.buildPreview({from: '2026-06-01', to: '2026-06-30', jobs, leaves, payroll, users});
  assert.equal(JSON.stringify(jobs), jobsBefore);
  assert.equal(JSON.stringify(leaves), leavesBefore);
  assert.equal(JSON.stringify(payroll), payrollBefore);
  assert.equal(preview.official, false);
  assert.equal(preview.informativeOnly, true);
  assert.equal(preview.legalLabel, SETTLEMENT_LABEL);
  assert.equal(preview.legalReview.official, false);
  assert.equal(preview.legalReview.informativeOnly, true);
  assert.equal(preview.legalReview.kind, 'settlement');
  const worker = preview.employees.find(person => person.email === WORKER);
  const expected = benefits(
    {mealMinHours: 4, mealPerDay: 8.4, commuteKm: 10, kmRate: 0.21},
    [{dateISO: '2026-06-02', hours: 8}, {dateISO: '2026-06-03', hours: 3}, {dateISO: '2026-06-04', hours: 5}],
    {email: WORKER, leaves: [{email: WORKER, status: 'approved', from: '2026-06-04', to: '2026-06-04'}]}
  );
  assert.equal(worker.hours.total, 16);
  assert.deepEqual(worker.hours.byDate, [{date: '2026-06-02', hours: 8}, {date: '2026-06-03', hours: 3}, {date: '2026-06-04', hours: 5}]);
  assert.equal(worker.leave.approvedDays, 3);
  assert.equal(worker.sick.approvedDays, 1);
  assert.equal(worker.benefits.workDays, expected.workDays);
  assert.equal(worker.benefits.mealDays, expected.mealDays);
  assert.equal(worker.benefits.meal, expected.meal);
  assert.equal(worker.benefits.transport, expected.transport);
  assert.equal(worker.benefits.totalKm, expected.totalKm);
  assert.equal(worker.benefits.total, expected.total);
  assert.equal(worker.benefits.workDays, 2);
  assert.equal(worker.benefits.mealDays, 1);
  const other = preview.employees.find(person => person.email === OTHER);
  assert.equal(other.hours.total, 4);
  assert.equal(other.inPayroll, false);
  const quiet = preview.employees.find(person => person.email === QUIET);
  assert.equal(quiet.hours.total, 0);
  assert.equal(quiet.leave.approvedDays, 0);
  assert.equal(payrollSettings.parseRange('2026-02-31', '2026-03-01').ok, false);
  assert.equal(payrollSettings.parseRange('2026-06-10', '2026-06-01').ok, false);
  assert.equal(payrollSettings.parseRange('2026-06-01', '2026-06-01').ok, true);

  const financeUser = {roles: ['finance']};
  const hidden = payrollSettings.redactFinanceSettings({companyName: 'TEST', payroll}, financeUser);
  assert.equal(Object.hasOwn(hidden, 'payroll'), false);
  assert.equal(hidden.companyName, 'TEST');
  const ownerView = payrollSettings.redactFinanceSettings({companyName: 'TEST', payroll}, {roles: ['Owner']});
  assert.equal(ownerView.payroll, payroll);
  assert.equal(payrollSettings.payrollPayloadDiffers({companyName: 'TEST', payroll: {members: {}}}, payroll), true);
  assert.equal(payrollSettings.payrollPayloadDiffers({companyName: 'NEXT', payroll}, payroll), false);
  assert.equal(payrollSettings.payrollPayloadDiffers({companyName: 'NEXT'}, payroll), false);
});

test('manager payroll API enforces RBAC, redaction, audit keys, and read-only preview', {timeout: 120000}, async t => {
  const jwt = require('jsonwebtoken');
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pla-02-'));
  const secret = 'synthetic-pla-02-secret-1234567890';
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  const emails = {
    owner: 'owner@example.invalid',
    ceo: 'ceo@example.invalid',
    accountant: 'books@example.invalid',
    diacritic: 'knjige@example.invalid',
    vodja: 'lead@example.invalid',
    finance: 'finance@example.invalid',
    delavec: 'delavec@example.invalid',
    worker: WORKER,
    other: OTHER,
    quiet: QUIET,
    tv: 'screen@example.invalid',
    tvRole: 'kiosk@example.invalid',
    former: 'former@example.invalid'
  };
  const users = {
    [emails.owner]: user('TEST Owner', ['Owner']),
    [emails.ceo]: user('TEST Ceo', ['CEO']),
    [emails.accountant]: user('TEST Racunovodja', ['racunovodja']),
    [emails.diacritic]: user('TEST Racunovodja', ['računovodja']),
    [emails.vodja]: user('TEST Vodja', ['vodja']),
    [emails.finance]: user('TEST Finance', ['finance']),
    [emails.delavec]: user('TEST Delavec', ['delavec']),
    [emails.worker]: user('TEST Worker', ['zaposlen']),
    [emails.other]: user('TEST Other', ['zaposlen']),
    [emails.quiet]: user('TEST Quiet', ['zaposlen']),
    [emails.tv]: user('TEST Screen', ['TV zaslon']),
    [emails.tvRole]: user('TEST Kiosk', ['TV']),
    [emails.former]: user('TEST Former', ['zaposlen'], {disabled: true})
  };
  const payroll = {
    permissions: {accountant: 'none'},
    defaults: {annualLeaveMinDays: 20, weeklyHours: 40, mealMinHours: 4, mealPerDay: 8.4, kmRate: 0.21},
    members: {
      [WORKER]: {
        hourlyRate: HOURLY,
        monthlySalary: 0,
        type: 'hourly',
        mealMinHours: 4,
        mealPerDay: 8.4,
        commuteKm: 10,
        kmRate: 0.21,
        contract: {employmentType: 'full_time', payModel: 'hourly', baseSalary: 0, hourlyRate: HOURLY, weeklyHours: 40, annualLeaveDays: 22, effectiveFrom: '2026-01-01'}
      },
      [QUIET]: {hourlyRate: 0, mealMinHours: 4, mealPerDay: 0, commuteKm: 0, kmRate: 0, type: 'hourly'}
    }
  };
  const jobs = [
    {id: 'j1', projectId: 'p', email: WORKER, employee: 'TEST Worker', hours: 8, ts: Date.parse('2026-06-02T12:00:00Z'), dateISO: '2026-06-02', activity: 'Delo'},
    {id: 'j2', projectId: 'p', email: WORKER, employee: 'TEST Worker', hours: 3, ts: Date.parse('2026-06-03T12:00:00Z'), dateISO: '2026-06-03', activity: 'Delo'},
    {id: 'j3', projectId: 'p', email: WORKER, employee: 'TEST Worker', hours: 5, ts: Date.parse('2026-06-04T12:00:00Z'), dateISO: '2026-06-04', activity: 'Delo'},
    {id: 'outside', projectId: 'p', email: WORKER, employee: 'TEST Worker', hours: 8, ts: Date.parse('2026-05-20T12:00:00Z'), dateISO: '2026-05-20', activity: 'Delo'},
    {id: 'other', projectId: 'p', email: OTHER, employee: 'TEST Other', hours: 4, ts: Date.parse('2026-06-02T12:00:00Z'), dateISO: '2026-06-02', activity: 'Delo'}
  ];
  const leaves = [
    {id: 'leave', email: WORKER, name: 'TEST Worker', type: 'leave', status: 'approved', from: '2026-06-08', to: '2026-06-10', reason: 'TEST'},
    {id: 'sick', email: WORKER, name: 'TEST Worker', type: 'sick', status: 'approved', from: '2026-06-04', to: '2026-06-04', reason: 'TEST'},
    {id: 'pending', email: WORKER, name: 'TEST Worker', type: 'leave', status: 'pending', from: '2026-06-11', to: '2026-06-11', reason: 'TEST'},
    {id: 'rejected', email: WORKER, name: 'TEST Worker', type: 'sick', status: 'rejected', from: '2026-06-05', to: '2026-06-05', reason: 'TEST'},
    {id: 'early', email: WORKER, name: 'TEST Worker', type: 'leave', status: 'approved', from: '2026-05-01', to: '2026-05-02', reason: 'TEST'}
  ];
  fs.writeFileSync(path.join(data, 'users.json'), JSON.stringify(users));
  fs.writeFileSync(path.join(data, 'projects.json'), '[]');
  fs.writeFileSync(path.join(data, 'teams.json'), '[]');
  fs.writeFileSync(path.join(data, 'jobs.json'), JSON.stringify(jobs));
  fs.writeFileSync(path.join(data, 'leaves.json'), JSON.stringify(leaves));
  fs.writeFileSync(path.join(data, 'finance_settings.json'), JSON.stringify({companyName: 'TEST COMPANY', payroll}));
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
      FINANCE_REQUIRE_2FA: 'true',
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

  function hash(name) {
    return crypto.createHash('sha256').update(fs.readFileSync(path.join(data, name))).digest('hex');
  }
  function payrollOnDisk() {
    return JSON.parse(fs.readFileSync(path.join(data, 'finance_settings.json'), 'utf8')).payroll;
  }
  const jobsHash = hash('jobs.json');
  const leavesHash = hash('leaves.json');
  const payrollBefore = JSON.stringify(payrollOnDisk());
  function token(email, scope) {
    return jwt.sign({sub: email, scope, ver: 0}, secret, {expiresIn: '5m', algorithm: 'HS256'});
  }
  async function call(email, method, url, body, withFinance) {
    const headers = {'Content-Type': 'application/json'};
    if (email) headers.Authorization = 'Bearer ' + token(email, 'access');
    if (withFinance && email) headers['X-Finance-Token'] = token(email, 'finance');
    const rawBody = typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body);
    const response = await fetch('http://127.0.0.1:' + port + url, {method, headers, ...(rawBody === undefined ? {} : {body: rawBody})});
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
    return {status: response.status, data: payload, text};
  }
  function assertNoSecrets(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    assert.equal(text.includes('SECRET_HASH_VALUE'), false, text.slice(0, 300));
    assert.equal(text.includes('SECRET_TOKEN_VALUE'), false, text.slice(0, 300));
  }
  function assertNoAmounts(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    for (const amount of [String(SALARY), String(BONUS), String(DEDUCTION), String(HOURLY)]) {
      assert.equal(text.includes(amount), false, amount + ' in ' + text);
    }
  }

  for (const url of ['/manager/payroll-settings', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30', '/finance/settings']) {
    const result = await call('', 'GET', url);
    assert.equal(result.status, 401, url + ' ' + result.text);
  }
  assert.equal((await call('', 'PUT', '/manager/payroll-settings', {defaults: {weeklyHours: 40}})).status, 401);
  assert.equal((await call('', 'PUT', '/finance/settings', {companyName: 'NO'})).status, 401);

  for (const email of [emails.delavec, emails.vodja, emails.finance, emails.tv, emails.tvRole]) {
    for (const [method, url, body] of [
      ['GET', '/manager/payroll-settings'],
      ['PUT', '/manager/payroll-settings', {defaults: {weeklyHours: 36}}],
      ['GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30']
    ]) {
      const result = await call(email, method, url, body, true);
      assert.equal(result.status, 403, email + ' ' + method + ' ' + url + ' ' + result.text);
      assertNoSecrets(result.text);
      assertNoAmounts(result.text);
    }
  }
  assert.equal((await call(emails.owner, 'GET', '/manager/payroll-settings')).status, 401);
  assert.equal((await call(emails.ceo, 'GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30')).status, 401);

  const ownerGet = await call(emails.owner, 'GET', '/manager/payroll-settings', undefined, true);
  assert.equal(ownerGet.status, 200, ownerGet.text);
  assert.equal(ownerGet.data.access.canRead, true);
  assert.equal(ownerGet.data.access.canWrite, true);
  assert.equal(ownerGet.data.access.canManagePermissions, true);
  assert.equal(ownerGet.data.access.role, 'Owner');
  assert.equal(ownerGet.data.payroll.permissions.accountant, 'none');
  assert.equal(ownerGet.data.payroll.members[WORKER].hourlyRate, HOURLY);
  assert.equal(ownerGet.data.payroll.members[WORKER].mealPerDay, 8.4);
  assert.equal(ownerGet.data.payroll.members[WORKER].commuteKm, 10);
  assert.equal(ownerGet.data.payroll.members[WORKER].kmRate, 0.21);
  const directoryKeys = ownerGet.data.membersDirectory.map(person => Object.keys(person).sort().join(','));
  assert.ok(directoryKeys.every(keys => keys === 'active,email,name,role'));
  assert.equal(ownerGet.data.membersDirectory.find(person => person.email === emails.former).active, false);
  assert.equal(ownerGet.data.membersDirectory.find(person => person.email === WORKER).role, 'zaposlen');
  assertNoSecrets(ownerGet.text);
  const ceoGet = await call(emails.ceo, 'GET', '/manager/payroll-settings', undefined, true);
  assert.equal(ceoGet.status, 200, ceoGet.text);
  assert.equal(ceoGet.data.access.role, 'CEO');
  assert.equal(ceoGet.data.access.canManagePermissions, true);

  for (const email of [emails.accountant, emails.diacritic]) {
    assert.equal((await call(email, 'GET', '/manager/payroll-settings', undefined, true)).status, 403, email);
    assert.equal((await call(email, 'PUT', '/manager/payroll-settings', {defaults: {weeklyHours: 39}}, true)).status, 403, email);
    assert.equal((await call(email, 'GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30', undefined, true)).status, 403, email);
  }

  const financeSettings = await call(emails.finance, 'GET', '/finance/settings', undefined, true);
  assert.equal(financeSettings.status, 200, financeSettings.text);
  assert.equal(Object.hasOwn(financeSettings.data, 'payroll'), false);
  const leadSettings = await call(emails.vodja, 'GET', '/finance/settings', undefined, true);
  assert.equal(leadSettings.status, 403, leadSettings.text);
  assert.equal(Object.hasOwn(leadSettings.data, 'payroll'), false);
  const workerSettings = await call(emails.worker, 'GET', '/finance/settings', undefined, true);
  assert.equal(workerSettings.status, 403);
  assert.equal(JSON.stringify(workerSettings.data).includes('payroll'), false);
  const noneSettings = await call(emails.accountant, 'GET', '/finance/settings', undefined, true);
  assert.equal(noneSettings.status, 200, noneSettings.text);
  assert.equal(Object.hasOwn(noneSettings.data, 'payroll'), false);
  assert.equal(noneSettings.data.companyName, 'TEST COMPANY');
  const ownerSettings = await call(emails.owner, 'GET', '/finance/settings', undefined, true);
  assert.equal(ownerSettings.status, 200, ownerSettings.text);
  assert.equal(ownerSettings.data.payroll.members[WORKER].hourlyRate, HOURLY);

  const preserved = await call(emails.owner, 'PUT', '/finance/settings', {companyName: 'TEST COMPANY 2', iban: 'SI00TEST'}, true);
  assert.equal(preserved.status, 200, preserved.text);
  assert.equal(preserved.data.companyName, 'TEST COMPANY 2');
  assert.equal(JSON.stringify(payrollOnDisk()), payrollBefore);
  const overwritten = await call(emails.owner, 'PUT', '/finance/settings', {companyName: 'TEST COMPANY 2', payroll: {members: {}}}, true);
  assert.equal(overwritten.status, 403, overwritten.text);
  assertNoAmounts(overwritten.text);
  assert.equal(JSON.stringify(payrollOnDisk()), payrollBefore);
  const deleted = await call(emails.finance, 'PUT', '/finance/settings', {companyName: 'TEST COMPANY 3', payroll: null}, true);
  assert.equal(deleted.status, 403, deleted.text);
  assert.equal(JSON.stringify(payrollOnDisk()), payrollBefore);
  const financeKeep = await call(emails.finance, 'PUT', '/finance/settings', {companyName: 'TEST COMPANY 3'}, true);
  assert.equal(financeKeep.status, 200, financeKeep.text);
  assert.equal(Object.hasOwn(financeKeep.data, 'payroll'), false);
  assert.equal(JSON.stringify(payrollOnDisk()), payrollBefore);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'finance_settings.json'), 'utf8')).companyName, 'TEST COMPANY 3');
  const payrollBeforeNonObject = JSON.stringify(payrollOnDisk());
  const settingsBeforeNonObject = fs.readFileSync(path.join(data, 'finance_settings.json'), 'utf8');
  for (const body of [[], null]) {
    const rejected = await call(emails.finance, 'PUT', '/finance/settings', body, true);
    assert.equal(rejected.status, 400, JSON.stringify(body) + ' ' + rejected.text);
    assert.deepEqual(rejected.data, {error: 'INVALID_FINANCE_SETTINGS'});
    assert.equal(JSON.stringify(payrollOnDisk()), payrollBeforeNonObject);
    assert.equal(fs.readFileSync(path.join(data, 'finance_settings.json'), 'utf8'), settingsBeforeNonObject);
  }

  const readPermission = await call(emails.owner, 'PUT', '/manager/payroll-settings', {permissions: {accountant: 'read'}}, true);
  assert.equal(readPermission.status, 200, readPermission.text);
  assert.equal(readPermission.data.payroll.permissions.accountant, 'read');
  const accountantRead = await call(emails.accountant, 'GET', '/manager/payroll-settings', undefined, true);
  assert.equal(accountantRead.status, 200, accountantRead.text);
  assert.equal(accountantRead.data.access.canRead, true);
  assert.equal(accountantRead.data.access.canWrite, false);
  assert.equal(accountantRead.data.access.canManagePermissions, false);
  assert.equal(accountantRead.data.access.role, 'računovodja');
  assertNoSecrets(accountantRead.text);
  assert.equal((await call(emails.accountant, 'PUT', '/manager/payroll-settings', {defaults: {weeklyHours: 39}}, true)).status, 403);
  assert.equal((await call(emails.diacritic, 'GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30', undefined, true)).status, 200);
  const readFinance = await call(emails.accountant, 'GET', '/finance/settings', undefined, true);
  assert.equal(readFinance.status, 200);
  assert.equal(readFinance.data.payroll.permissions.accountant, 'read');

  const writePermission = await call(emails.ceo, 'PUT', '/manager/payroll-settings', {permissions: {accountant: 'write'}}, true);
  assert.equal(writePermission.status, 200, writePermission.text);
  const memberWrite = await call(emails.accountant, 'PUT', '/manager/payroll-settings', {
    defaults: {weeklyHours: 37.5},
    members: {
      [WORKER]: {
        contract: {employmentType: 'full_time', payModel: 'monthly', baseSalary: SALARY, hourlyRate: HOURLY, weeklyHours: 37.5, annualLeaveDays: 24, effectiveFrom: '2026-02-01'},
        mealMinHours: 4,
        mealPerDay: 8.4,
        commuteKm: 10,
        kmRate: 0.21,
        bonuses: [{label: 'Stimulacija', amount: BONUS}],
        deductions: [{label: 'Odtegljaj', amount: DEDUCTION}],
        overtimeMultiplier: 0,
        holidayMultiplier: 0
      }
    }
  }, true);
  assert.equal(memberWrite.status, 200, memberWrite.text);
  assert.equal(memberWrite.data.payroll.defaults.weeklyHours, 37.5);
  assert.equal(memberWrite.data.payroll.members[WORKER].contract.baseSalary, SALARY);
  assert.equal(memberWrite.data.payroll.members[WORKER].monthlySalary, SALARY);
  assert.equal(memberWrite.data.payroll.members[WORKER].type, 'monthly');
  assert.equal(memberWrite.data.payroll.members[WORKER].mealPerDay, 8.4);
  assert.equal(memberWrite.data.payroll.members[WORKER].kmRate, 0.21);
  assert.deepEqual(memberWrite.data.payroll.members[WORKER].bonuses, [{label: 'Stimulacija', amount: BONUS}]);
  assert.equal(memberWrite.data.payroll.permissions.accountant, 'write');
  assert.equal(payrollOnDisk().members[QUIET].hourlyRate, 0);
  const audit = JSON.parse(fs.readFileSync(path.join(data, 'payroll_audit.json'), 'utf8'));
  assert.ok(audit.length >= 1);
  for (const entry of audit) {
    assert.deepEqual(Object.keys(entry).sort(), ['changedKeys', 'when', 'who']);
    assert.equal(typeof entry.who, 'string');
    assert.match(entry.when, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(Array.isArray(entry.changedKeys));
    assertNoAmounts(entry);
  }
  const salaryAudit = audit.find(entry => entry.who === emails.accountant && entry.changedKeys.some(key => key.indexOf('baseSalary') !== -1));
  assert.ok(salaryAudit, JSON.stringify(audit.map(entry => entry.changedKeys)));
  assert.equal(salaryAudit.changedKeys.includes('defaults.weeklyHours'), true);
  assert.equal(salaryAudit.changedKeys.some(key => key.indexOf('bonuses') !== -1), true);
  assert.equal(salaryAudit.changedKeys.some(key => key.indexOf('deductions') !== -1), true);
  const logPath = path.join(data, 'logs', 'finance.log');
  if (fs.existsSync(logPath)) assertNoAmounts(fs.readFileSync(logPath, 'utf8'));

  const blockedPermission = await call(emails.accountant, 'PUT', '/manager/payroll-settings', {
    permissions: {accountant: 'none'},
    defaults: {weeklyHours: 30},
    members: {[WORKER]: {contract: {baseSalary: 1}}}
  }, true);
  assert.equal(blockedPermission.status, 403, blockedPermission.text);
  assert.equal(blockedPermission.data.error, 'PAYROLL_PERMISSIONS_FORBIDDEN');
  assertNoAmounts(blockedPermission.text);
  assert.equal(payrollOnDisk().permissions.accountant, 'write');
  assert.equal(payrollOnDisk().defaults.weeklyHours, 37.5);
  assert.equal(payrollOnDisk().members[WORKER].contract.baseSalary, SALARY);

  const invalidBodies = [
    [{members: {'ghost@example.invalid': {hourlyRate: 1}}}, 'ghost'],
    [{members: {[WORKER]: {contract: {baseSalary: -SALARY}}}}, 'negative'],
    ['{"members":{"' + WORKER + '":{"contract":{"hourlyRate":1e309}}}}', 'infinity'],
    ['{"defaults":{"mealPerDay":null}}', 'nan'],
    [{members: {[WORKER]: {contract: {employmentType: 'intern'}}}}, 'employment'],
    [{members: {[WORKER]: {contract: {payModel: 'weekly'}}}}, 'payModel'],
    [{members: {[WORKER]: {contract: {effectiveFrom: '2026-02-31'}}}}, 'date'],
    [{permissions: {accountant: 'admin'}}, 'permission'],
    [JSON.parse('{"constructor":{"prototype":{"polluted":true}}}'), 'constructor'],
    [JSON.parse('{"members":{"__proto__":{"hourlyRate":1}}}'), 'proto']
  ];
  for (const [body, label] of invalidBodies) {
    const result = await call(emails.owner, 'PUT', '/manager/payroll-settings', body, true);
    assert.equal(result.status, 400, label + ' ' + result.text);
    assertNoAmounts(result.text);
    assert.equal(result.text.includes('Infinity'), false, result.text);
    assert.equal(result.text.includes('NaN'), false, result.text);
  }
  assert.equal(payrollOnDisk().permissions.accountant, 'write');
  assert.equal(payrollOnDisk().members[WORKER].contract.baseSalary, SALARY);

  const preview = await call(emails.owner, 'GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30', undefined, true);
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.data.from, '2026-06-01');
  assert.equal(preview.data.to, '2026-06-30');
  assert.equal(preview.data.official, false);
  assert.equal(preview.data.informativeOnly, true);
  assert.equal(preview.data.legalLabel, SETTLEMENT_LABEL);
  assert.equal(preview.data.legalReview.kind, 'settlement');
  assert.equal(preview.data.legalReview.official, false);
  assert.equal(preview.data.legalReview.informativeOnly, true);
  const worker = preview.data.employees.find(person => person.email === WORKER);
  const expected = benefits(
    {mealMinHours: 4, mealPerDay: 8.4, commuteKm: 10, kmRate: 0.21},
    [{dateISO: '2026-06-02', hours: 8}, {dateISO: '2026-06-03', hours: 3}, {dateISO: '2026-06-04', hours: 5}],
    {email: WORKER, leaves: [{email: WORKER, status: 'approved', from: '2026-06-04', to: '2026-06-04', type: 'sick'}]}
  );
  assert.equal(worker.hours.total, 16);
  assert.equal(worker.leave.approvedDays, 3);
  assert.equal(worker.sick.approvedDays, 1);
  assert.equal(worker.benefits.workDays, 2);
  assert.equal(worker.benefits.mealDays, 1);
  assert.equal(worker.benefits.meal, expected.meal);
  assert.equal(worker.benefits.transport, expected.transport);
  assert.equal(worker.benefits.total, expected.total);
  assert.equal(preview.data.employees.find(person => person.email === OTHER).hours.total, 4);
  assert.equal(hash('jobs.json'), jobsHash);
  assert.equal(hash('leaves.json'), leavesHash);
  const payrollAfterPreview = JSON.stringify(payrollOnDisk());
  for (const [url, label] of [
    ['/manager/payroll-preview', 'missing'],
    ['/manager/payroll-preview?from=2026-02-31&to=2026-03-01', 'invalid'],
    ['/manager/payroll-preview?from=2026-06-10&to=2026-06-01', 'order'],
    ['/manager/payroll-preview?from=2026/06/01&to=2026-06-30', 'format']
  ]) {
    const result = await call(emails.ceo, 'GET', url, undefined, true);
    assert.equal(result.status, 400, label + ' ' + result.text);
  }
  assert.equal(hash('jobs.json'), jobsHash);
  assert.equal(hash('leaves.json'), leavesHash);
  assert.equal(JSON.stringify(payrollOnDisk()), payrollAfterPreview);
  assert.equal((await call(emails.finance, 'GET', '/manager/payroll-preview?from=2026-06-01&to=2026-06-30', undefined, true)).status, 403);
});
