'use strict';

// Opt-in audit of synthetic records only. Uses neither an existing server nor an existing database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./flow-sandbox.cjs');
const seed = {
  projects: [{ id: 'p', name: 'Testna hiša', objects: [] }],
  jobs: [{
    id: 'j', projectId: 'p', email: 'worker@example.invalid', activity: '2 h Montaža', hours: 2,
    ts: Date.parse('2026-10-23T12:00:00Z'), serviceName: 'Montaža', serviceRate: 31
  }],
  finance_catalog: { version: 2, items: [
    { id: 's', name: 'Montaža', uom: 'h', kind: 'STORITVE', activePrice: 31 }
  ] },
  finance_settlements: [{ id: 'legacy', status: 'Osnutek', lines: [{ sourceJobId: 'j', qty: 2, price: 31 }] }],
};

test('Pripravi postavke → Uvozi dnevnike → osnutek → nov zagon', async t => {
  const { origin, admin, worker, restart, read } = await fixture(t, seed);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: origin, timezoneId: 'Europe/Ljubljana', serviceWorkers: 'block' });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(8000);
  const login = async email => assert.equal((await page.request.post('/sandbox/switch', { data: { email } })).status(), 200);
  await login(worker);
  assert.equal((await page.request.get('/finance/docs')).status(), 403);
  await login(admin);
  await page.goto('/Finance.html');
  await page.locator('#docType option[value=invoice]').waitFor({ state: 'attached' });
  if (!await page.locator('#docsSub').evaluate(el => el.open)) await page.click('#docsSub summary');
  await page.click('button[data-doc-type=invoice]');
  await page.click('.docs-add-btn');
  await page.check('[name=documentMode][value=auto]');
  await page.fill('#settleFrom', '2026-10-01');
  await page.fill('#settleTo', '2026-10-31');
  await page.selectOption('#settleProject', 'p');
  const preview = page.waitForResponse(r => r.url().endsWith('/work-settlements/preview'));
  await page.click('#settleBuild');
  const report = await (await preview).json();
  assert.equal(report.work[0].jobId, 'j');
  assert.equal(report.work[0].value, 62);
  await page.locator('#sumNet').filter({ hasText: '62,00' }).waitFor();
  assert.equal(await page.inputValue('#projectSelect'), 'p');
  await page.click('#importJobsBtn');
  await page.locator('#toastHost .toast').filter({ hasText: /Uvoženih|nima neobračunanih/ }).waitFor();
  if (process.env.HT_SHOTS) {
    await fs.mkdir(process.env.HT_SHOTS, { recursive: true });
    await page.locator('#toastHost .toast').first().waitFor({ state: 'hidden' });
    for (const [width, height] of [[1440, 960], [390, 844]]) {
      await page.setViewportSize({ width, height });
      if (width === 390) {
        await page.locator('.totals-bar').evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      } else {
        await page.locator('#importJobsBtn').evaluate(el => {
          el.scrollIntoView({ block: 'start', behavior: 'instant' });
          window.scrollBy({ top: -50, behavior: 'instant' });
        });
      }
      await page.screenshot({ path: path.join(process.env.HT_SHOTS, 'racun-' + width + '.png'), animations: 'disabled' });
    }
    await page.setViewportSize({ width: 1440, height: 960 });
  }
  const saved = page.waitForResponse(r => r.url().endsWith('/finance/docs') && r.request().method() === 'PUT');
  await page.click('#saveDraftBtn');
  const response = await saved;
  assert.equal(response.status(), 200, await response.text());
  const invoice = (await response.json()).find(d => d.type === 'invoice');
  assert.equal(invoice.status, 'Osnutek');
  const docs = await read('finance_docs');
  assert.deepEqual(docs.find(d => d.id === invoice.id), invoice);
  assert.equal(docs.filter(d => d.id === 'legacy').length, 1);
  assert.deepEqual((await read('finance_settlements'))[0].lines, [{ sourceJobId: 'j', qty: 2, price: 31 }]);
  await page.goto('about:blank');
  await restart();
  await login(admin);
  const records = await (await page.request.get('/finance/docs')).json();
  assert.equal(records.filter(d => d.id === 'legacy').length, 1);
  assert.deepEqual(records.find(d => d.id === invoice.id), invoice);
  assert.deepEqual(errors, []);
  t.diagnostic(JSON.stringify({ net: invoice.totals.net, ids: invoice.sourceJobIds, rows: invoice.items.map(
    i => ({ jobId: i.sourceJobId, jobIds: i.sourceJobIds, qty: i.qty, price: i.price })
  ) }));
  assert.equal(invoice.totals.net, 62);
  assert.equal(invoice.items.length, 1);
});

test('Uvoz pred pripravo, obe poti iz obračuna in ponovitev po izgubljenem odgovoru', async t => {
  const { origin, admin } = await fixture(t, seed);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: origin, timezoneId: 'Europe/Ljubljana', serviceWorkers: 'block' });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  page.setDefaultTimeout(8000);
  assert.equal((await page.request.post('/sandbox/switch', { data: { email: admin } })).status(), 200);
  const saved = await page.request.post('/finance/work-settlements', {
    data: { kind: 'projects', projectId: 'p', from: '2026-10-01', to: '2026-10-31' }
  });
  assert.equal(saved.status(), 201, await saved.text());
  const record = await saved.json();
  await page.goto('/Finance.html');
  await page.locator('#docType option[value=invoice]').waitFor({ state: 'attached' });
  async function tab(kind) {
    if (!await page.locator('#docsSub').evaluate(el => el.open)) await page.click('#docsSub summary');
    await page.click('button[data-doc-type=' + kind + ']');
  }
  await tab('invoice');
  await page.click('.docs-add-btn');
  await page.check('[name=documentMode][value=manual]');
  await page.selectOption('#projectSelect', 'p');
  await page.click('#importJobsBtn');
  await page.locator('#sumNet').filter({ hasText: '62,00' }).waitFor();
  await page.check('[name=documentMode][value=auto]');
  await page.fill('#settleFrom', '2026-10-01');
  await page.fill('#settleTo', '2026-10-31');
  await page.selectOption('#settleProject', 'p');
  await page.click('#settleBuild');
  await page.locator('#toastHost .toast').filter({ hasText: 'nima neobračunanih' }).waitFor();
  assert.match(await page.textContent('#sumNet'), /62,00/);
  await page.click('#billFromSettlement');
  const source = page.locator('[data-bill-source="' + record.id + '"]');
  await source.click();
  const field = page.locator('[data-bill-qty]');
  assert.equal(await field.inputValue(), '2');
  await field.fill('1,5');
  if (process.env.HT_SHOTS) await page.locator('#toastHost .toast').first().waitFor({state:'hidden'});
  for (const width of [1440,768,390,360]) {
    await page.setViewportSize({width,height:900});
    if (width <= 390) {
      await page.click('#billBack');
      await source.click();
    }
    assert.equal(await field.inputValue(), '1,5');
    assert.ok(await page.locator('#billDetail').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (process.env.HT_SHOTS && [1440,390].includes(width)) {
      await fs.mkdir(process.env.HT_SHOTS, {recursive:true});
      await page.screenshot({path:path.join(process.env.HT_SHOTS,'iz-obracuna-'+width+'.png')});
    }
  }
  await page.setViewportSize({width:1440,height:960});
  const endpoint = '/finance/billable-settlements/' + record.id + '/create-invoice';
  await page.route('**' + endpoint, async route => {
    const real = await route.fetch();
    assert.equal(real.status(), 201, await real.text());
    await route.abort();
  }, {times:1});
  await page.click('#billConfirm');
  await page.locator('#billError').filter({hasText:'povezavo'}).waitFor();
  assert.equal(await field.inputValue(), '1,5');
  await page.click('#billConfirm');
  await page.locator('#sumNet').filter({hasText:'46,50'}).waitFor();
  const docs = async () => (await (await page.request.get('/finance/docs')).json()).filter(d=>d.type==='invoice');
  assert.equal((await docs()).length,1);
  assert.equal((await docs())[0].no,'');
  await page.reload();
  await tab('settlement');
  await page.click('[data-open-settlement="' + record.id + '"]');
  await page.click('#settleInvoice');
  assert.equal(await field.inputValue(),'0,5');
  await page.click('#billResume');
  await page.locator('#sumNet').filter({hasText:'46,50'}).waitFor();
  assert.equal((await docs()).length,1);
  assert.deepEqual(errors,[]);
});
