'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('../scripts/flow-sandbox.cjs');
const { buildSettlement } = require('../server/settlement-core');
const { compile } = require('../server/settlement-editor');
const issueFields = require('./legal-issue-fixture.cjs');

const customer = { id: 'c', name: 'Testna stranka', address: 'Test' };
const period = { from: '2026-10-01', to: '2026-10-31' };
const list = '/finance/billable-settlements';
const docs = '/finance/docs';
const endpoint = id => list + '/' + encodeURIComponent(id) + '/create-invoice';

function seed() {
  const projects = [{ id: 'p', name: 'Testna hiša', customerId: 'c', objects: [] }];
  const jobs = [{
    id: 'j', projectId: 'p', email: 'worker@example.invalid', employee: 'Test',
    activity: '2 h Montaža', hours: 2, ts: Date.parse('2026-10-23T12:00:00Z'),
    serviceName: 'Montaža', serviceRate: 31,
    materials: [{ name: 'Doza', qty: 8, uom: 'kos', price: 5 }, { name: 'Kabel', qty: 17, uom: 'm', price: 2 }]
  }];
  const catalog = [{ id: 's', name: 'Montaža', uom: 'h', kind: 'STORITVE', activePrice: 31 }];
  const context = { jobs, projects, catalog, settings: {}, users: { [jobs[0].email]: { name: 'Test', roles: ['zaposlen'] } } };
  const report = buildSettlement({ kind: 'projects', projectId: 'p', ...period }, context);
  assert.deepEqual(report.issues, []);
  const work = { ...report, id: 'work', number: 'OBR-2026-001', customerId: 'c', createdAt: jobs[0].ts };
  const copy = { ...work, id: 'copy', number: 'OBR-2026-002', title: 'Preimenovan obračun' };
  const people = { ...buildSettlement({ kind: 'people', ...period }, context), id: 'people', number: 'OBR-2026-003' };
  return { jobs, projects, finance_catalog: { version: 2, items: catalog }, finance_customers: [customer],
    finance_work_settlements: [work, copy, people] };
}

async function login(origin, email) {
  const response = await fetch(origin + '/sandbox/switch', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email })
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json();
  return async (url, body, method = body === undefined ? 'GET' : 'POST', allowed = [200, 201]) => {
    const r = await fetch(origin + url, {
      method, redirect: 'error', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' }
    });
    const raw = await r.text();
    assert.ok(allowed.includes(r.status), method + ' ' + url + ' → ' + r.status + ' ' + raw.slice(0, 800));
    return raw && r.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : raw;
  };
}

function select(report, unit, quantity) {
  const row = report.rows.find(r => r.uom === unit);
  assert.ok(row, 'Expected source row in ' + unit);
  return { confirmed: true, requestId: randomUUID(), customerId: 'c', revision: report.revision,
    itemIds: [row.id], quantities: { [row.id]: quantity }, units: { [row.id]: unit } };
}

async function remaining(api, unit) {
  const jobs = await api('/finance/unbilled-jobs?projectId=p&track=invoice');
  return jobs.find(j => j.id === 'j')?.billableLines.find(r => r.uom === unit)?.remaining ?? 0;
}

function issue(draft) {
  const date = '2026-11-05';
  return { ...draft, ...issueFields(date), date, status: 'Izdano', customer,
    taxProfile: { issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI' },
    items: draft.items.map(i => ({ ...i, discount: 0, vat: 22, taxCategory: i.uom === 'h' ? 'service' : 'goods' })) };
}

test('OPT-03A · parallel tabs, retry after restart, copy, manual edits and discard share one reservation', async t => {
  const box = await fixture(t, seed());
  const employee = await login(box.origin, box.worker);
  await employee(list, undefined, 'GET', [403]);
  await employee(endpoint('work'), { confirmed: true }, 'POST', [403]);
  let api = await login(box.origin, box.admin);
  const tab = await login(box.origin, box.admin);
  const reports = await api(list);
  assert.equal(reports.some(r => r.id === 'people'), false);
  const work = reports.find(r => r.id === 'work');
  assert.equal(work.number, 'OBR-2026-001');
  assert.equal(work.project, 'Testna hiša');
  assert.equal(work.from, period.from);
  assert.equal(work.to, period.to);
  const first = select(work, 'h', 2);
  const second = select(work, 'h', 2);
  await api(endpoint(work.id), { ...first, confirmed: false }, 'POST', [400, 409]);
  const race = await Promise.all([api(endpoint(work.id), first, 'POST', [200, 201, 409]),
    tab(endpoint(work.id), second, 'POST', [200, 201, 409])]);
  const drafts = await api(docs);
  assert.equal(drafts.length, 1);
  const [draft] = drafts;
  assert.equal(draft.status, 'Osnutek');
  assert.equal(draft.no, '');
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].qty * draft.items[0].price, 62);
  assert.ok(race.some(r => r.id === draft.id));
  assert.ok(race.every(r => !r.id || r.id === draft.id));
  const retry = race[0].id === draft.id ? first : second;
  assert.equal((await api(endpoint(work.id), retry)).id, draft.id);
  await box.restart();
  api = await login(box.origin, box.admin);
  assert.equal((await api(endpoint(work.id), retry)).id, draft.id);
  assert.equal((await box.read('finance_docs')).length, 1);
  assert.equal(await remaining(api, 'h'), 0);
  assert.equal(await remaining(api, 'kos'), 8);
  const copy = reports.find(r => r.id === 'copy');
  await api(endpoint(copy.id), select(copy, 'h', 2), 'POST', [400, 409]);
  const edit = qty => ({ ...draft, items: [{ ...draft.items[0], desc: 'Drug naslov', qty }] });
  await api(docs, [edit(3)], 'PUT', [400, 409]);
  // A section, different label or VAT rate must not reset source availability.
  await api(docs, [{ ...draft, items: [...draft.items, { type: 'section', id: 'other', name: 'Drugi sklop' },
    { ...draft.items[0], id: 'duplicate', desc: 'Drug naziv', vat: 9.5 }] }], 'PUT', [400, 409]);
  await api(docs, [edit(1)], 'PUT');
  assert.equal(await remaining(api, 'h'), 1);
  await api(docs + '/' + draft.id, { confirmation: 'IZBRIŠI OSNUTEK' }, 'DELETE');
  assert.equal(await remaining(api, 'h'), 2);
  assert.deepEqual(await api(docs), []);
  const v5 = '/finance/v5/settlement/work/document';
  const body = { confirmed: true, customerId: customer.id };
  const all = await api(v5, body);
  assert.equal((await api(v5, body)).id, all.id);
  assert.equal(all.items.length, 3);
  assert.equal(all.totals.net, 136);
  assert.equal(await remaining(api, 'h'), 0);
  await api(endpoint(copy.id), select(copy, 'h', 2), 'POST', [400, 409]);
  assert.equal((await api(docs)).length, 1);
});

test('OPT-03A · issue five of eight, transfer three, preserve another row and release only the cancelled part', async t => {
  const box = await fixture(t, seed());
  const api = await login(box.origin, box.admin);
  const work = (await api(list)).find(r => r.id === 'work');
  const first = await api(endpoint(work.id), select(work, 'kos', 5));
  assert.equal(first.no, '');
  assert.equal(first.items[0].qty, 5);
  const [issued] = await api(docs, [issue(first)], 'PUT');
  assert.ok(issued.no);
  assert.equal(issued.totals.net, 25);
  assert.equal(await remaining(api, 'kos'), 3);
  assert.equal(await remaining(api, 'm'), 17);
  assert.equal(await remaining(api, 'h'), 2);
  const copy = (await api(list)).find(r => r.id === 'copy');
  assert.equal(copy.rows.find(r => r.uom === 'kos').remaining, 3);
  await api(endpoint(copy.id), select(copy, 'kos', 4), 'POST', [400, 409]);
  const next = await api(endpoint(copy.id), select(copy, 'kos', 3));
  assert.equal(next.items[0].qty, 3);
  assert.equal(next.no, '');
  const tooMuch = issue(next);
  tooMuch.items[0].qty = 4;
  await api(docs, [issued, tooMuch], 'PUT', [400, 409]);
  const both = await api(docs, [issued, issue(next)], 'PUT');
  assert.equal(new Set(both.map(d => d.no)).size, 2);
  assert.equal(both.reduce((n, d) => n + d.totals.net, 0), 40);
  assert.equal(await remaining(api, 'kos'), 0);
  assert.equal(await remaining(api, 'm'), 17);
  const credit = issue({ id: 'credit', type: 'credit', referenceDocId: next.id,
    items: [{ id: 'credit-row', desc: 'Delni dobropis', uom: 'kos', qty: 1, price: 5 }] });
  const credited = await api(docs, [...both, credit], 'PUT');
  assert.ok(credited.find(d => d.id === credit.id).no);
  assert.equal(await remaining(api, 'kos'), 0);
  await api(docs, credited.map(d => d.id === first.id ? { ...d, status: 'Stornirano' } : d), 'PUT');
  assert.equal(await remaining(api, 'kos'), 5);
});

test('OPT-03A · editor and old internal records stay accessible, private costs are excluded', async t => {
  const data = seed();
  const editor = compile({ mode: 'custom', ...period, projects: data.projects, notes: 'Zasebna opomba',
    hours: [{ id: 'manual', description: 'Meritve', hours: 2, saleUnit: 41, purchaseUnit: 17, billable: true }],
    materials: [{ id: 'private', description: 'Interno', qty: 4, purchaseUnit: 8, saleUnit: 0, billable: false }],
    fixedPayments: [{ description: 'Strošek', amount: 125 }] });
  data.finance_settlement_editor = [{ ...editor, id: 'custom', number: 'OBR-2026-004', status: 'Izdano', issued: true, createdAt: 123 }];
  data.finance_settlements = [{ id: 'legacy', status: 'Izdano', no: 'INT-1', projectId: 'p',
    projectName: 'Testna hiša', date: period.to, lines: [{ id: 'old', sourceJobId: 'j', desc: 'Montaža', qty: 2, price: 31, uom: 'h' }] }];
  const box = await fixture(t, data);
  const api = await login(box.origin, box.admin);
  const rows = await api(list);
  assert.ok(rows.some(r => r.id === 'legacy'));
  const manual = rows.find(r => r.id === 'custom');
  assert.ok(manual);
  assert.ok(manual.rows.every(r => r.id !== 'private' || r.reason));
  const oldPath = '/finance/settlement-editor/custom/create-invoice';
  await api(oldPath, { itemIds: ['private'], revision: 123 }, 'POST', [400, 409]);
  const draft = await api(oldPath, { itemIds: ['manual'], revision: 123 });
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].price, 41);
  assert.doesNotMatch(JSON.stringify(draft), /purchaseUnit|Zasebna opomba|Interno|Strošek/);
  assert.equal(await remaining(api, 'h'), 2);
  assert.deepEqual(await box.read('finance_settlements'), data.finance_settlements);
});
