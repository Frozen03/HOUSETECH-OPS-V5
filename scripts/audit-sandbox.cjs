'use strict';

// Opt-in integration audit. Only use the temporary instance started by this file.
// Run with node --test scripts/audit-sandbox.cjs after installing Playwright Chromium.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, request } = require('playwright');
const sandbox = require('./sandbox-init.cjs');

const roles = { owner: 'Owner', ceo: 'CEO', lead: 'vodja', worker: 'zaposlen',
  student: 'študent', accountant: 'računovodja', contractor: 'sp', tv: 'TV zaslon' };
const email = key => key + '@example.invalid';
let dir, server, origin, browser;
let memoryLog='';
const profile=process.env.HT_MEMORY_PROFILE==='1';

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ops-audit-'));
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  origin = 'http://127.0.0.1:' + port;
  const env = {
    PATH: process.env.PATH, HT_MEMORY_PROFILE:profile?'1':'0', NODE_ENV: 'test', PORT: String(port), PUBLIC_URL: origin,
    DATA_BACKEND: 'local-json', DATA_DIR: dir, DATABASE_URL: '', DATABASE_IMPORT_LOCAL: 'false',
    HT_SANDBOX: 'true', HT_SANDBOX_OWNER_NAME: 'Owner', RENDER_SERVICE_NAME: 'local-audit',
    HT_PROD_DB_HOST: 'unused.invalid', HT_PROD_GOOGLE_CLIENT_ID: 'unused.invalid',
    JWT_SECRET: randomBytes(48).toString('hex'), HT_PROD_JWT_SHA256: randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: '', GROQ_API_KEY: '', ONEDRIVE_CLIENT_ID: '', ONEDRIVE_CLIENT_SECRET: '',
    ONEDRIVE_REFRESH_TOKEN: ''
  };
  const marker = await sandbox.run({ env, dataDir: dir });
  const users = Object.fromEntries(Object.entries(roles).map(([key, role]) =>
    [email(key), { name: key, roles: [role], authVersion: 0 }]));
  await fs.writeFile(path.join(dir, 'users.json'), JSON.stringify(users));
  server = spawn(process.execPath, ['server/start.cjs'], {
    cwd: path.resolve(__dirname, '..'), env, stdio: profile?['ignore','pipe','ignore']:'ignore'
  });
  server.stdout?.on('data',bytes=>{memoryLog+=bytes.toString();});
  for (let attempt = 0; attempt < 120; attempt++) {
    assert.equal(server.exitCode, null, 'Local sandbox exited before startup');
    const res = await fetch(origin + '/sandbox/version', {
      redirect: 'error', signal: AbortSignal.timeout(1000)
    }).catch(() => null);
    if (!res) { await delay(100); continue; }
    assert.equal(res.status, 200);
    const version = await res.json();
    assert.equal(version.sandbox, true);
    assert.equal(version.storage, 'local-json');
    assert.equal(version.markerCreatedAt, marker.createdAt);
    return;
  }
  throw new Error('Temporary sandbox did not start');
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill('SIGTERM');
      const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
      try { await closed; } finally { clearTimeout(timer); }
    }
    if(profile){
      const samples=memoryLog.split('\n').filter(line=>line.startsWith('{"event":"ops_memory"')).map(line=>JSON.parse(line));
      assert.ok(samples.length>=2,'Missing memory profile');
      console.log('F9 memory MiB',JSON.stringify(Object.fromEntries(['peakRss','peakHeap'].map(k=>[k,Math.round(Math.max(...samples.map(s=>s[k]))/104857.6)/10]))));
    }
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

async function session(t, role) {
  const api = await request.newContext({ baseURL: origin, timeout: 5000, maxRedirects: 0 });
  t.after(() => api.dispose());
  const response = await api.post('/sandbox/switch', { data: { email: email(role) } });
  assert.equal(response.status(), 200);
  assert.deepEqual((await response.json()).user.roles, [roles[role]]);
  return api;
}

async function newPage(t) {
  browser ??= await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({ baseURL: origin, timezoneId: 'Europe/Ljubljana', serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return page;
}

async function login(page, role) {
  await page.goto('/sandbox/login');
  await page.locator('button[value="' + email(role) + '"]').click();
  await page.waitForURL(origin + '/');
  await page.locator('#ht-sandbox-banner').waitFor();
}
async function finance(page) {
  await page.goto('/Finance.html');
  await page.locator('#appShell').waitFor();
  await page.locator('#docType option[value=proforma]').waitFor({ state: 'attached' });
}
async function selectTab(page, kind) {
  if (!await page.locator('#docsSub').evaluate(el => el.open)) await page.locator('#docsSub summary').click();
  await page.locator(kind === 'payroll' ? 'button[data-view=payroll]' : 'button[data-doc-type=' + kind + ']').click();
}
async function newQuote(page) {
  await selectTab(page, 'proforma');
  await page.locator('.docs-add-btn').click();
  await page.locator('#builderPlanText').fill('3 m LED trak\nOpcijsko: Napajalnik');
  await page.locator('#builderPlanBuild').click();
  await page.locator('#itemsBody [data-item-field=price]').first().waitFor();
}
async function plan(api, text) {
  const result = await api.post('/finance/v5/document-plan', { data: { type: 'proforma', text } });
  assert.equal(result.status(), 200);
  const body = await result.json();
  return { rows: body.items.filter(row => row.type !== 'section'), questions: body.questions };
}

test('KB-01 / KB-02 • preparation, unknown quantity and alternatives stay distinct', async t => {
  const api = await session(t, 'owner');
  const before = await (await api.get('/finance/docs')).json();
  assert.ok(Array.isArray(before));
  const invalid = await api.post('/finance/v5/document-plan', { data: { type: 'proforma', text: ' ' } });
  assert.equal(invalid.status(), 400);
  for (const text of ['Priprava inštalacije za kamere', 'Priprava za EV polnilnico', 'Žaluzije, montaža']) {
    const { rows } = await plan(api, text);
    assert.deepEqual(rows.map(row => row.kind), ['STORITVE']);
  }
  for (const text of ['Ajax kamera, model ni določen', 'LED trak, brez dolžine']) {
    const { rows, questions } = await plan(api, text);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].qty, null);
    assert.equal(rows[0].price, null);
    assert.ok(questions.length);
  }
  const { rows } = await plan(api, 'KNX ali DALI');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].alternatives.length, 1);
  assert.deepEqual(await (await api.get('/finance/docs')).json(), before);
});

test('F4 • two identical inputs require an explicit duplicate warning', async t => {
  const api = await session(t, 'owner');
  const { rows, questions } = await plan(api, '2 kos Ajax kamera\n2 kos Ajax kamera');
  assert.equal(rows.length, 2, 'Never silently drop one of the source lines');
  assert.match(questions.join(' '), /podvoj|dvojnik|ponovlj|enaki postavki/i);
});

test('FIN-F4 • edit and reopen one draft without adding optional equipment', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await finance(page);
  await newQuote(page);
  const field = name => page.locator('#itemsBody [data-item-field=' + name + ']');
  assert.equal(await field('name').count(), 1);
  const evidence=page.locator('#itemsBody .kb-evidence').first();
  assert.match(await evidence.textContent(), /3 m LED trak/);
  assert.equal(await field('description').inputValue(), '');
  assert.equal(await field('price').inputValue(), '');
  await field('price').fill('12');
  await field('qty').fill('4');
  const saved = page.waitForResponse(r => r.url() === origin + '/finance/docs' && r.request().method() === 'PUT');
  await page.locator('#saveDraftBtn').click();
  const response = await saved;
  assert.equal(response.status(), 200);
  const docs = await response.json();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].status, 'Osnutek');
  assert.equal(docs[0].optionalItems[0].status,'optional');
  assert.equal(docs[0].items.find(i=>i.type!=='section').sourceText,'3 m LED trak');
  await finance(page);
  await selectTab(page, 'proforma');
  await page.locator('#docsBody [data-edit]').click();
  assert.equal(await field('qty').inputValue(), '4');
  assert.equal(await field('price').inputValue(), '12');
  assert.match(await evidence.textContent(), /ročna cena/);
  assert.match(await evidence.textContent(), /3 m LED trak/);
  await page.click('[data-optional-index="0"]');
  await field('name').nth(1).waitFor();
  assert.match(await field('name').nth(1).inputValue(),/Napajalnik/i);
  assert.equal(await field('qty').first().inputValue(),'4');
  assert.equal(await field('price').first().inputValue(),'12');
  assert.equal(await field('price').nth(1).inputValue(),'');
  assert.equal(await page.locator('[data-optional-index]').count(),0);
});

test('OBR-01 • contextual add distinguishes invoices and settlements', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await finance(page);
  for (const [tab, kind] of [['offer','offer'],['proforma','proforma'],['advance','advance'],['invoice', 'invoice'], ['settlement', 'internal'],['credit','credit']]) {
    await selectTab(page, tab);
    await page.locator('.docs-add-btn').click();
    await page.locator('#view-builder.active').waitFor();
    assert.equal(await page.locator('#docType').inputValue(), kind);
  }
});

test('PLA-01 • payroll add does not inherit the previous advance', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await finance(page);
  await selectTab(page, 'advance');
  await page.locator('.docs-add-btn').click();
  assert.equal(await page.locator('#docType').inputValue(), 'advance');
  await selectTab(page, 'payroll');
  await page.locator('#view-payroll.active').waitFor();
  await page.locator('.docs-add-btn').click();
  assert.equal(await page.locator('section.view.active').getAttribute('id'), 'view-payroll');
  await page.locator('#pdPerson').waitFor();
  await selectTab(page,'invoice');
  await page.locator('.docs-add-btn').click();
  assert.equal(await page.inputValue('#docType'),'invoice');
});

test('STAB01 • switching users keeps local notes private', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await finance(page);
  await newQuote(page);
  const marker = randomUUID();
  await page.locator('#notes').fill(marker);
  await finance(page);
  await page.waitForFunction(value => document.querySelector('#notes')?.value === value, marker);
  await login(page, 'ceo');
  await finance(page);
  assert.equal(await page.locator('#userBadge').textContent(), 'ceo');
  assert.ok(await page.locator('#notes').inputValue() !== marker, 'Previous user draft restored');
});

test('VEH05 • inventory rejects stale counts without partially applying other rows', async t => {
  const api = await session(t, 'owner');
  const ids = [];
  for (const name of ['Artikel A', 'Artikel B']) {
    const response = await api.post('/materials/in', { data: { name, qty: 5, uom: 'kos' } });
    assert.equal(response.status(), 201);
    ids.push((await response.json()).id);
  }
  const route = '/materials/inventory';
  const rows = ids.map((id, i) => ({ id, counted: 2, expectedQty: 5 + i }));
  assert.equal((await api.post(route, { data: { confirmed: true, rows } })).status(), 409);
  const current = await (await api.get(route)).json();
  assert.deepEqual(ids.map(id => current.find(item => item.id === id).qty), [5, 5]);
  for (const key of ['accountant', 'contractor', 'tv']) {
    const restricted = await session(t, key);
    assert.equal((await restricted.get(route)).status(), 403, key);
  }
});

test('NFC01 / NFC02 • only Owner and CEO may prepare the tag', async t => {
  const owner = await session(t, 'owner');
  const response = await owner.post('/materials/in', { data: { name: 'Artikel NFC', qty: 1, uom: 'kos' } });
  assert.equal(response.status(), 201);
  const id = (await response.json()).id;
  const mismatches = [];
  for (const key of Object.keys(roles)) {
    const api = await session(t, key);
    const res = await api.get('/materials/' + encodeURIComponent(id) + '/nfc');
    const expected = ['owner', 'ceo'].includes(key) ? 200 : 403;
    if (res.status() !== expected) mismatches.push({ key, expected, actual: res.status() });
  }
  assert.deepEqual(mismatches, []);
});

test('STAB01 • session 503 retries once, a failed write keeps the draft and is never replayed', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await page.locator('#signOut').waitFor();
  let reads = 0, writes = 0;
  await page.route('**/auth/session', route => ++reads === 1
    ? route.fulfill({status:503, body:'Unavailable'}) : route.continue());
  await finance(page);
  assert.equal(reads, 2);
  await newQuote(page);
  const marker = randomUUID();
  await page.locator('#notes').fill(marker);
  await page.route('**/finance/docs', route => {
    if (route.request().method() !== 'PUT') return route.continue();
    writes++;
    return route.fulfill({status:503, json:{error:'Začasno nedosegljivo'}});
  });
  await page.locator('#saveDraftBtn').click();
  await page.getByText('Začasno nedosegljivo').waitFor();
  await page.unroute('**/auth/session');
  let failed = 0;
  await page.route('**/auth/session', route => {
    failed++;
    return route.fulfill({status:503, body:'Unavailable'});
  });
  await page.reload();
  const retry = page.getByRole('button', {name:'Poskusi znova'});
  await retry.waitFor();
  assert.equal(failed, 2);
  assert.equal(writes, 1);
  await page.unroute('**/auth/session');
  await retry.click();
  await page.waitForFunction(value => document.querySelector('#notes')?.value === value, marker);
  assert.equal(writes, 1);
});

test('STAB01 • switching applications, live tabs, cookie recovery and explicit logout', async t => {
  const page = await newPage(t);
  await login(page, 'owner');
  await page.locator('#signOut').waitFor();
  await page.evaluate(() => {
    localStorage.removeItem('jwt');
    localStorage.setItem('ht_docflow_preview_v1', JSON.stringify({notes:'stale'}));
    localStorage.setItem('ht_finance_draft_v2', JSON.stringify({formDoc:{notes:'unattributed'}}));
  });
  await finance(page);
  assert.equal(await page.locator('#notes').inputValue(), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('ht_docflow_preview_v1')), null);
  await newQuote(page);
  const marker = randomUUID();
  await page.locator('#notes').fill(marker);
  const manager = await page.context().newPage();
  manager.setDefaultTimeout(8000);
  await manager.goto('/Control.html');
  await manager.getByText('owner', {exact:true}).first().waitFor();
  const other = await page.context().newPage();
  other.setDefaultTimeout(8000);
  await login(other, 'ceo');
  for (const tab of [page, manager]) {
    await tab.waitForFunction(() => document.getElementById('userBadge')?.textContent === 'ceo');
  }
  await page.locator('#docType option[value=proforma]').waitFor({state:'attached'});
  assert.equal(await page.locator('#notes').inputValue(), '');
  await login(other, 'owner');
  await page.waitForFunction(value => document.querySelector('#notes')?.value === value, marker);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#financeLogout').click();
  await page.waitForURL('**/index.html');
  await manager.locator('#gate').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('me')), null);
  await login(page, 'owner');
  await finance(page);
  assert.equal(await page.locator('#notes').inputValue(), '');
});

test('STAB01 • a PDF above the page limit rejects the whole import including earlier originals', async t => {
  const api = await session(t, 'owner');
  const {PDFDocument} = require('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Synthetic document');
  const archive = new (require('adm-zip'))();
  archive.addFile('a.pdf', Buffer.from(await pdf.save()));
  for (let i=0;i<50;i++) pdf.addPage();
  archive.addFile('b.pdf', Buffer.from(await pdf.save()));
  const workspace = async () => (await api.get('/finance/v5/imports/workspace')).json();
  const before = await workspace();
  const originals = path.join(dir,'inbound-originals');
  const prior = await fs.readdir(originals);
  const res = await api.post('/finance/v5/imports/local', {multipart:{
    purpose:'received',file:{name:'batch.zip',mimeType:'application/zip',buffer:archive.toBuffer()}
  }});
  assert.equal(res.status(),400);
  assert.match((await res.json()).error, /50 strani/);
  assert.deepEqual(await workspace(),before);
  assert.deepEqual(await fs.readdir(originals),prior);
});

test('KB-03 • choosing a correction needs confirmation, uses the current catalog and can be revoked', async t=>{
  const api=await session(t,'owner');
  const label='Preizkusni stenski modul';
  const text='2 kos Stenska enota';
  const created=await api.post('/finance/v5/catalog/apply',{data:{confirmed:true,items:[
    {name:label,uom:'kos',kind:'MATERIAL',selected:true,proposedPrice:27}
  ]}});
  assert.equal(created.status(),200);
  const page=await newPage(t);
  await login(page,'owner');
  await finance(page);
  await selectTab(page,'proforma');
  await page.locator('.docs-add-btn').click();
  await page.locator('#builderPlanText').fill(text);
  await page.locator('#builderPlanBuild').click();
  const field=name=>page.locator('#itemsBody [data-item-field='+name+']').first();
  await field('name').waitFor();
  assert.equal(await field('price').inputValue(),'');
  await field('name').fill('Preizkusni stenski');
  await page.locator('#catalogPicker button').filter({hasText:label}).first().click();
  assert.equal(Number(await field('price').inputValue()),27);
  const proof=page.locator('#itemsBody .kb-evidence').first();
  await proof.locator('summary').click();
  const confirm=proof.locator('[data-confirm-alias]');
  page.once('dialog',d=>d.dismiss());
  await confirm.click();
  assert.equal((await plan(api,text)).rows[0].price,null);
  const response=page.waitForResponse(r=>r.url()===origin+'/finance/v5/learning/aliases'&&r.request().method()==='POST');
  page.once('dialog',d=>d.accept());
  await confirm.click();
  const saved=await response;
  assert.equal(saved.status(),200);
  const {rule}=await saved.json();
  await proof.locator('summary').filter({hasText:'Potrjena povezava'}).waitFor();
  const item=(await plan(api,text)).rows[0];
  assert.equal(item.price,27);
  assert.equal(item.learningRuleId,rule.id);
  await field('uom').fill('m');
  assert.equal(await field('price').inputValue(),'');
  const revoked=await api.post('/finance/v5/learning/aliases/'+rule.id+'/revoke',{data:{confirmed:true}});
  assert.equal(revoked.status(),200);
  assert.equal((await plan(api,text)).rows[0].price,null);
});

test('F3 • review, save, reopen and reject a proposed customer without publishing it',async t=>{
  const page=await newPage(t);await login(page,'owner');await finance(page);
  await page.locator('button[data-view=imports]').click();
  await page.selectOption('#localImportPurpose','customers');
  await page.setInputFiles('#localImportFile',{name:'probe.csv',mimeType:'text/csv',buffer:Buffer.from('Name,Email\nSynthetic,probe@example.invalid\n')});
  await page.click('#localImportStart');
  await page.check('[data-import-row] [data-select]');
  const id=await page.inputValue('#inboundBatch');
  await page.click('#inboundApply');
  assert.match(await page.locator('dialog[open] [data-source-value]').first().innerText(),/Synthetic/);
  await page.fill('[data-review-key=name]','Corrected');
  await page.click('[data-review-save]');
  await page.waitForFunction(()=>document.querySelector('[data-import-row] [data-field=name]')?.value==='Corrected');
  await finance(page);await page.locator('button[data-view=imports]').click();
  await page.selectOption('#inboundBatch',id);
  assert.equal(await page.inputValue('[data-import-row] [data-field=name]'),'Corrected');
  page.once('dialog',d=>d.accept());
  await page.click('#inboundReject');
  await page.waitForSelector('[data-import-row] [data-select]:disabled');
  assert.equal(await page.inputValue('[data-import-row] [data-field=name]'),'Synthetic');
  const api=await session(t,'owner');
  await page.selectOption('#historyPurpose','received');
  await page.waitForFunction(()=>document.querySelector('#inboundBatch').options.length===1);
  await page.selectOption('#historyPurpose','customers');
  await page.waitForFunction(id=>[...document.querySelector('#inboundBatch').options].some(o=>o.value===id),id);
  const snapshot=await (await api.get('/finance/v5/imports/batches/'+id)).json();
  assert.ok(snapshot.rows[0].rejected);assert.equal(snapshot.analysis.stage,'closed');
  assert.equal((await api.post('/finance/v5/imports/apply',{data:{confirmed:true,batchId:id,selectedIds:[snapshot.rows[0].id]}})).status(),400);
});

test('F6-01 • history and originals enforce finance roles and workspace boundaries',async t=>{
  for(const role of ['owner','accountant','worker']){
    const client=await session(t,role),allowed=role!=='worker';
    for(const url of ['workspace','batches/unknown/original/unknown','archive']){
      const response=await client.get('/finance/v5/imports/'+url);
      assert.equal(response.status(),allowed?(url.startsWith('batches')?404:200):403,role+' '+url);
    }
    if(allowed)assert.equal((await client.post('/finance/v5/imports/apply',{data:{companyId:'other'}})).status(),403);
  }
});

test('F6-04 • confirm one UBL receipt once, inspect original and retry as two reviewers',async t=>{
 const owner=await session(t,'owner'),accountant=await session(t,'accountant'),worker=await session(t,'worker');
 const content=Buffer.from('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>EX-2026/01</ID><IssueDate>2026-03-01</IssueDate><DocumentCurrencyCode>EUR</DocumentCurrencyCode>'+
  '<AccountingSupplierParty><Party><PartyName><Name>Vendor</Name></PartyName></Party></AccountingSupplierParty>'+
  '<LegalMonetaryTotal><TaxExclusiveAmount>50</TaxExclusiveAmount><TaxInclusiveAmount>61</TaxInclusiveAmount></LegalMonetaryTotal>'+
  '<TaxTotal><TaxAmount>11</TaxAmount></TaxTotal></Invoice>');
 const upload=async()=>await (await owner.post('/finance/v5/imports/local',{multipart:{purpose:'received',file:{name:'example.xml',mimeType:'application/xml',buffer:content}}})).json();
 const batch=await upload(),data={batchId:batch.id,selectedIds:[batch.rows[0].id],confirmed:true};
 const apply=async client=>await (await client.post('/finance/v5/imports/apply',{data})).json();
 const result=await Promise.all([apply(owner),apply(accountant)]);
 assert.deepEqual(result.map(r=>r.added).sort(),[0,1],JSON.stringify(result.map(r=>r.error)));
 assert.equal((await upload()).rows[0].duplicate,true);
 const invoices=(await (await owner.get('/finance/received')).json()).filter(r=>r.no==='EX-2026/01');
 assert.equal(invoices.length,1);assert.equal(invoices[0].status,'Za pregled');
 assert.deepEqual(await (await accountant.get(invoices[0].sourceFile)).body(),content);
 assert.equal((await worker.get(invoices[0].sourceFile)).status(),403);
});

test('F6-05 • export the reviewed original and matching workbook under finance permissions',async t=>{
 const owner=await session(t,'owner'),worker=await session(t,'worker'),accountant=await session(t,'accountant');
 const pdf=await require('pdf-lib').PDFDocument.create();pdf.addPage().drawText('Synthetic archive document R051-2025');
 const bytes=Buffer.from(await pdf.save());
 const batch=await (await owner.post('/finance/v5/imports/local',{multipart:{purpose:'issued-documents',file:{name:'original.pdf',mimeType:'application/pdf',buffer:bytes}}})).json();
 const row=batch.rows[0],edit={type:'invoice',no:'R051-2025',date:'2025-03-10',customerName:'Primer',net:100,vatAmount:22,amount:122,paymentStatus:'Izdano',vatMode:'standard',items:[{desc:'Probe',uom:'kos',qty:1,price:100,vat:22,discount:0}]};
 const applied=await owner.post('/finance/v5/imports/apply',{data:{confirmed:true,batchId:batch.id,selectedIds:[row.id],edits:{[row.id]:edit}}});
 assert.equal(applied.status(),200,await applied.text());
 const data={type:'invoice',from:edit.date,to:edit.date};
 for(const target of ['documents','excel'])assert.equal((await worker.post('/finance/v5/exports/'+target,{data})).status(),403);
 const {documents,exportId}=await (await accountant.post('/finance/v5/exports/documents',{data})).json();
 assert.equal(documents.length,1);assert.equal(documents[0].name,'R051-2025-Primer.pdf');
 const pdfData=await (await accountant.get('/finance/docs/'+documents[0].id+'/pdf')).body();
 assert.deepEqual(pdfData,bytes);
 const zip=await require('../web/document-export').zip([{name:documents[0].name,bytes:pdfData}]).arrayBuffer();
 const read=new (require('adm-zip'))(Buffer.from(zip));assert.deepEqual(read.readFile(documents[0].name),bytes);
 const excel=await (await accountant.post('/finance/v5/exports/excel',{data})).body(),X=require('@e965/xlsx');
 const rows=X.utils.sheet_to_json(X.read(excel).Sheets.Dokumenti);
 const finish='/finance/v5/exports/'+exportId+'/result';
 assert.equal((await owner.post(finish,{data:{completed:true}})).status(),400);
 assert.equal((await accountant.post(finish,{data:{completed:true}})).status(),200);
 assert.equal((await accountant.post(finish,{data:{completed:true}})).status(),400);
 const log=await (await accountant.get('/finance/v5/imports/history')).json();
 assert.ok(log.events.some(e=>e.status==='assembled'&&e.exportId===exportId));
 assert.ok(log.events.some(e=>e.kind==='excel'&&e.status==='prepared'&&e.count===1));
 assert.equal(rows.length,documents.length);assert.equal(rows[0].PDF,documents[0].name);assert.equal(rows[0].Skupaj,122);
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await page.click('button[data-view=imports]');
 await page.fill('#exportFrom',edit.date);await page.fill('#exportTo',edit.date);
 await page.selectOption('#exportType','invoice');
 const download=page.waitForEvent('download');await page.click('#exportZip');
 const file=await download;
 assert.equal(file.suggestedFilename(),'Dokumenti-2025-03-10-2025-03-10.zip');
 assert.deepEqual(new (require('adm-zip'))(await file.path()).readFile(documents[0].name),bytes);
 await page.waitForFunction(()=>document.querySelector('#exportStatus').textContent==='Izvoz pripravljen · 1 PDF');
 await page.click('#transferHistory summary');
 await page.getByText('ZIP sestavljen',{exact:false}).first().waitFor();
});

test('F6-06 • resume only outstanding edits, retain event actor, hide drafts from other reviewers',async t=>{
 const owner=await session(t,'owner'),accountant=await session(t,'accountant'),worker=await session(t,'worker');
 const url='/finance/v5/imports';
 const batch=await (await owner.post(url+'/local',{multipart:{purpose:'customers',file:{name:'resume.csv',mimeType:'text/csv',buffer:Buffer.from('Name,Email\nOne,one@example.invalid\nTwo,two@example.invalid\n')}}})).json();
 const [first,second]=batch.rows.map(r=>r.id),base=url+'/batches/'+batch.id;
 const edits={[first]:{name:'First'},[second]:{name:'Second'}};
 assert.equal((await owner.post(base+'/draft',{data:{selectedIds:[first,second],edits}})).status(),200);
 assert.equal((await (await accountant.get(base)).json()).draft,null);
 const apply=async id=>await (await owner.post(url+'/apply',{data:{batchId:batch.id,selectedIds:[id],edits,confirmed:true}})).json();
 assert.equal((await apply(first)).added,1);
 const resumed=await (await owner.get(base)).json();
 assert.deepEqual(resumed.draft.selectedIds,[second]);assert.deepEqual(resumed.draft.edits,{[second]:edits[second]});
 assert.equal((await apply(first)).added,0);assert.equal((await apply(second)).added,1);
 assert.equal((await worker.get(url+'/history')).status(),403);
 const feed=(await (await accountant.get(url+'/history')).json()).events.filter(e=>e.batchId===batch.id);
 assert.deepEqual(feed.map(e=>e.status).sort(),['applied','applied','draft','review']);
 assert.ok(feed.every(e=>e.by===email('owner')&&e.at>0));
});

test('F8 • manual corrections preserve origin and revoke without rewriting history or legal settings',async t=>{
 const owner=await session(t,'owner'),worker=await session(t,'worker'),url='/finance/ai/rules';
 const data={confirmed:true,source:'Synthetic row 12',from:'Previous',to:'Current'};
 assert.equal((await worker.post(url,{data})).status(),403);
 for(const invalid of [{confirmed:false},{vat:0},{companyId:'other'},{type:'tax'}])assert.equal((await owner.post(url,{data:{...data,...invalid}})).status(),400);
 assert.equal((await owner.post(url,{data})).status(),200);
 const read=async()=>await (await owner.get(url)).json();
 const row=(await read()).find(r=>r.from===data.from);
 assert.equal(row.source,data.source);assert.equal(row.confirmedBy,email('owner'));
 assert.equal((await owner.delete(url+'/'+row.id)).status(),200);
 const revoked=(await read()).find(r=>r.id===row.id);
 assert.equal(revoked.revokedBy,email('owner'));assert.ok(revoked.revokedAt);
 assert.equal(revoked.to,data.to);
});

test('F9 • concurrent local analyses, independent sessions and no publication',async t=>{
  const clients=await Promise.all(['owner','ceo','accountant','owner'].map(role=>session(t,role)));
  const before=await (await clients[0].get('/finance/docs')).json();
  const durations=[];
  const request=async api=>{
    const start=performance.now(),text='2 kos Ajax kamera\n2 kos Ajax kamera\nPriprava za polnilnico\n8 m LED profil za fasado\nOpcijsko: Napajalnik';
    const response=await api.post('/finance/v5/document-plan',{data:{type:'proforma',text}});
    assert.equal(response.status(),200);
    const plan=await response.json();
    assert.equal(plan.analysis.provider,'local-rules');
    assert.equal(plan.analysis.requiresConfirmation,true);
    assert.ok(plan.questions.some(q=>/podvoj|dvojnik|ponovlj|enaki postavki/i.test(q)));
    assert.equal(plan.optionalItems.length,1);
    durations.push(performance.now()-start);
  };
  await Promise.all(clients.map(async api=>{for(let i=0;i<10;i++)await request(api);}));
  const after=await (await clients[0].get('/finance/docs')).json();
  assert.deepEqual(after,before);
  durations.sort((a,b)=>a-b);
  console.log('F9 local HTTP',JSON.stringify({calls:durations.length,clients:clients.length,p50ms:Math.round(durations[19]),p95ms:Math.round(durations[37])}));
});

test('F9 • mixed field notes keep preparation, uncertain repeats and options separate through draft review',async t=>{
  const notes=[
    '12x žaluzije priprava instalacije','Dovod od razdelilnika do tehničnega prostora',
    '6x luči','Tablica za upravljanje','5x žaluzije v pritličju - tipke',
    '3x kamere','Predprirpava polnilnice 2x','Menjava samo zunanje enote domofona',
    '1x PoE switch','Priprava polnilce','Priprava za drsna vrata',
    'Priprava el do vrat','7m LED profil za fasado - priprava kabla','Opcijsko alarm'
  ];
  const page=await newPage(t);
  await login(page,'owner');
  await finance(page);
  await selectTab(page,'proforma');
  await page.locator('.docs-add-btn').click();
  await page.locator('#builderPlanText').fill(notes.join('\n'));
  const analysis=page.waitForResponse(r=>r.url()===origin+'/finance/v5/document-plan');
  await page.locator('#builderPlanBuild').click();
  const response=await analysis;
  assert.equal(response.status(),200);
  const proposal=await response.json();
  const rows=proposal.items.filter(row=>row.type!=='section');
  const at=i=>rows.find(r=>r.sourceText===notes[i]);
  assert.equal(rows.length,notes.length-1);
  assert.equal(proposal.optionalItems[0].sourceText,notes.at(-1));
  assert.ok(rows.every(r=>r.price===null && !r.confirmed));
  assert.deepEqual([at(0).qty,at(4).qty,at(5).qty,at(6).qty,at(9).qty,at(12).qty],[12,5,3,2,null,7]);
  assert.equal(at(12).uom,'m');
  for(const i of [0,6,7,9,10,11,12])assert.equal(at(i).kind,'STORITVE');
  assert.ok(at(6).possibleDuplicate && at(9).possibleDuplicate);
  assert.match(proposal.questions.join(' '),/število faz/);
  const prices=page.locator('#itemsBody [data-item-field=price]');
  await prices.first().waitFor();
  assert.equal(await prices.count(),rows.length);
  assert.equal(await prices.first().inputValue(),'');
  await prices.first().fill('38');
  const saved=page.waitForResponse(r=>r.url()===origin+'/finance/docs'&&r.request().method()==='PUT');
  await page.locator('#saveDraftBtn').click();
  const result=await saved;
  assert.equal(result.status(),200);
  const doc=(await result.json()).find(d=>d.items.some(i=>i.sourceText===notes[6]));
  assert.equal(doc.status,'Osnutek');
  assert.equal(doc.optionalItems.length,1);
  assert.deepEqual(doc.items.filter(r=>r.type!=='section').map(r=>r.sourceText).sort(),notes.slice(0,-1).sort());
});

test('FIN-F0 • sklic and payment terms show the current review before issue',async t=>{
  const page=await newPage(t);await login(page,'owner');await finance(page);await newQuote(page);
  if(!await page.locator('#paymentReference').isVisible())await page.getByText('DDV: potrdi status in pogoje pred izdajo').click();
  await page.fill('#paymentReference','SI00 2--3');
  await page.getByText(/Sklic ni veljaven/).first().waitFor();
  await page.fill('#paymentReference','SI00 2-2026');
  await page.getByText(/Veljavna oblika sklica/).first().waitFor();
  assert.equal(await page.locator('#setPdfLatePercent').count(),0);
  const api=await session(t,'owner');
  const settings=await (await api.get('/finance/settings')).json();
  assert.equal((await api.put('/finance/settings',{data:{...settings,pdfLatePercent:10}})).status(),400);
  assert.deepEqual(await (await api.get('/finance/settings')).json(),settings);
});

test('FIN-F1 • draft preview uses the latest unsaved price without changing the saved draft',async t=>{
  const page=await newPage(t);await login(page,'owner');await finance(page);await newQuote(page);
  const price=page.locator('#itemsBody [data-item-field=price]').first();
  await price.fill('12');
  const saved=page.waitForResponse(r=>r.url()===origin+'/finance/docs'&&r.request().method()==='PUT');
  await page.click('#saveDraftBtn');
  const doc=(await (await saved).json()).at(-1);
  await finance(page);await selectTab(page,'proforma');
  await page.locator('#docsBody [data-edit="'+doc.id+'"]').click();
  await price.fill('39');
  await page.fill('#advancePercent','30');
  await page.click('#previewDocBtn');
  await page.locator('#pdfPreviewDialog[open]').waitFor();
  assert.match(await page.locator('#pdfPreviewBody').textContent(),/39,00/);
  assert.match(await page.locator('#pdfPreviewBody').textContent(),/Predplačilo 30 %/);
  const untouched=(await (await page.request.get('/finance/docs')).json()).find(d=>d.id===doc.id);
  assert.equal(Number(untouched.items.find(i=>i.type!=='section').price),12);
});

test('FIN-F2 • payment day 0 and manual date are respected, Save draft cannot issue',async t=>{
  const page=await newPage(t);await login(page,'owner');await finance(page);await newQuote(page);
  await page.fill('#docDate','2026-12-30');
  await page.fill('#paymentDays','0');
  assert.equal(await page.inputValue('#dueDate'),'2026-12-30');
  await page.fill('#paymentDays','3');
  assert.equal(await page.inputValue('#dueDate'),'2027-01-02');
  await page.fill('#dueDate','2027-01-10');
  assert.equal(await page.inputValue('#paymentDays'),'11');
  await page.fill('#docDate','2026-12-31');
  assert.equal(await page.inputValue('#dueDate'),'2027-01-10');
  await page.locator('#docForm .document-extra summary').first().click();
  await page.selectOption('#docStatus',{label:'Izdano'});
  const saved=page.waitForResponse(r=>r.url()===origin+'/finance/docs'&&r.request().method()==='PUT');
  await page.click('#saveDraftBtn');
  const res=await saved;
  assert.equal(res.status(),200);
  const draft=(await res.json()).at(-1);
  assert.equal(draft.status,'Osnutek');assert.equal(draft.no,'');assert.equal(draft.dueDate,'2027-01-10');
});

test('FIN-F3 • two payments from one proforma, applied once to the invoice',async t=>{
  const api=await session(t,'owner');
  const before=await (await api.get('/finance/docs')).json();
  const base={date:'2026-04-04',dueDate:'2026-04-20',serviceDate:'2026-04-04',status:'Izdano',projectId:'',
    customer:{id:'f3-c',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'},
    settingsSnapshot:{companyName:'Primer',address:'Testna 1',post:'1000 Ljubljana',companyVat:'SI12345678',iban:'SI59191000000000000'},
    taxProfile:{issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'},
    items:[{id:'p',desc:'Delo',qty:1,price:100,vat:22,discount:0,taxCategory:'service'}]};
  const source={...base,type:'proforma',id:'f3-p',advancePercent:30};
  const advances=[36.6,24.4].map((advanceAmount,i)=>({...base,referenceDocId:source.id,id:'f3-a'+i,type:'advance',
    paidDate:base.date,advanceAmountMode:'gross',advanceAmount}));
  const saved=await api.put('/finance/docs',{data:[...before,source,...advances]});
  assert.equal(saved.status(),200,saved.ok()?'':await saved.text());
  const page=await newPage(t);await login(page,'owner');await finance(page);await selectTab(page,'advance');
  await page.locator('.docs-add-btn').click();
  await page.selectOption('#builderSourceSelect',source.id);
  assert.match(await page.textContent('#builderAdvanceTax'),/Že plačano 61.00.*Na voljo 61.00/);
  const invoice={...base,id:'f3-final',type:'invoice',referenceDocId:source.id,advanceDocIds:advances.map(d=>d.id)};
  const issued=await api.put('/finance/docs',{data:[...await saved.json(),invoice]});
  assert.equal(issued.status(),200,issued.ok()?'':await issued.text());
  const end=(await issued.json()).find(d=>d.id===invoice.id);
  assert.equal(end.totals.gross,61);
  assert.equal(end.items.filter(i=>i.advanceDeduction).length,2);
  await finance(page);await selectTab(page,'invoice');await page.locator('[data-edit="f3-final"]').click();
  assert.match(await page.textContent('#advanceBreakdown'),/122,00.*36,60.*24,40.*61,00/);
  assert.equal(await page.locator('#itemsBody [data-item-field=price]').count(),1);
});

test('FIN-F5 • statement replay and omitted booking ID do not double a payment',async t=>{
  const page=await newPage(t);await login(page,'owner');await finance(page);await page.locator('button[data-view=bank]').first().click();
  async function upload(id){
    const csv='Datum;Znesek;Lastni IBAN;IBAN partnerja;Sklic;Namen;ID transakcije\n01.06.2026;16.50;SI59191000000000000;SI00000000000000000;SI00 333-2026;Dobava;'+id;
    const wait=page.waitForResponse(r=>r.url().endsWith('/finance/bank/import'));
    await page.setInputFiles('#bankImportInput',{name:'izpisek.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    return (await wait).json();
  }
  async function save(){
    const wait=page.waitForResponse(r=>r.url().endsWith('/finance/bank/commit'));
    await page.click('#commitBankImport');
    return (await (await wait).json()).added;
  }
  assert.equal((await upload('TX-F5')).summary.newTransactions,1);assert.equal(await save(),1);
  assert.equal((await upload('TX-F5')).transactions[0].duplicateKind,'exact');assert.equal(await save(),0);
  assert.equal((await upload('')).transactions[0].duplicateKind,'possible');
  assert.equal(await page.isChecked('[data-distinct]'),false);assert.equal(await save(),0);
  await upload('');await page.check('[data-distinct]');assert.equal(await save(),1);
  assert.equal((await upload('')).transactions[0].duplicateKind,'exact');
});

test('SKY • first visible frame uses the current local evening on all three pages',async t=>{
  const page=await newPage(t);await login(page,'owner');
  await page.clock.setFixedTime(new Date('2026-12-20T18:30:00Z'));
  await page.addInitScript(()=>{
    localStorage.setItem('theme','auto');
    window.firstSky=new Promise(resolve=>{
      function check(){
        if(!document.body)return requestAnimationFrame(check);
        const css=getComputedStyle(document.body);
        resolve([document.body.classList.contains('auto-evening'),css.backgroundPositionX,css.transitionDuration]);
      }
      requestAnimationFrame(check);
    });
  });
  for(const path of ['/','/Finance.html','/Control.html']){
    await page.goto(path);
    assert.deepEqual(await page.evaluate(()=>window.firstSky),[true,'81.25%','0s'],path);
    assert.equal(await page.evaluate(()=>document.body.getAnimations().some(a=>a.transitionProperty==='background-position-x')),false);
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.evaluate(()=>{window.houseDayTheme(new Date('2026-12-20T18:45:00Z'));return getComputedStyle(document.body).transitionDuration;}),'0s');
});

test('FIN-CLEAN • named source, destination and preview invalidation without applying',async t=>{
  const api=await session(t,'owner');
  const labels=['Vzorec preslikave A','Vzorec preslikave B'];
  const r=await api.post('/finance/v5/catalog/apply',{data:{confirmed:true,items:labels.map(name=>({name,uom:'kos',kind:'MATERIAL',selected:true,proposedPrice:20}))}});
  assert.equal(r.status(),200);
  const page=await newPage(t);await login(page,'owner');await finance(page);await page.click('button[data-view=catalog]');
  for(const [i,field] of ['From','To'].entries()){
    const option=page.locator('#cleanup'+field+' option').filter({hasText:labels[i]}).first();
    await page.selectOption('#cleanup'+field,await option.getAttribute('value'));
  }
  await page.click('#cleanupPreview');
  await page.locator('#cleanupReport').filter({hasText:'Izbrisov 0'}).waitFor();
  assert.ok(await page.isEnabled('#cleanupApprove'));
  await page.selectOption('#cleanupTo','');
  assert.ok(await page.isDisabled('#cleanupApprove'));assert.ok(await page.isDisabled('#cleanupApply'));
});

test('FIN-X01 • preserve the series, review duplicates and keep sale proposals unpublished',async t=>{
 const owner=await session(t,'owner');
 const before=await (await owner.get('/catalog')).json();
 const stage=async label=>{
   const pdf=await require('pdf-lib').PDFDocument.create();pdf.addPage().drawText(label);
   return (await owner.post('/finance/v5/imports/local',{multipart:{purpose:'issued-documents',file:{name:'uvoz.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())}}})).json();
 };
 const edit={type:'invoice',no:'052/2024',date:'2024-06-05',customerName:'Kupec',net:100,vatAmount:22,amount:122,paymentStatus:'Izdano',vatMode:'standard',items:[{desc:'Poskusna storitev',uom:'h',qty:1,price:100,vat:22,discount:0}]};
 const apply=(batch,patch={})=>owner.post('/finance/v5/imports/apply',{data:{confirmed:true,batchId:batch.id,selectedIds:[batch.rows[0].id],edits:{[batch.rows[0].id]:{...edit,...patch}}}});
 const first=await stage('Test A'),result=await (await apply(first)).json();
 assert.ok(result.batch,JSON.stringify(result));assert.equal(result.batch.rows[0].importDecision,'imported');assert.equal(result.batch.relatedBatchIds.length,1);
 assert.deepEqual(await (await owner.get('/catalog')).json(),before);
 const second=await stage('Test B'),alias={no:'52/2024'};
 assert.equal((await apply(second,alias)).status(),400);
 assert.equal((await apply(second,{...alias,duplicateAction:'attach',date:'2024-06-06'})).status(),400);
 const linked=await (await apply(second,{...alias,duplicateAction:'attach'})).json();
 assert.equal(linked.batch.rows[0].importDecision,'attached');
 assert.equal(linked.batch.rows[0].documentId,result.batch.rows[0].documentId);
 assert.equal((await (await owner.get('/finance/next-number?type=invoice&year=2024')).json()).no,'053/2024');
 const docs=await (await owner.get('/finance/docs')).json();
 assert.equal(docs.filter(d=>d.no===edit.no||d.no===alias.no).length,1);
 assert.deepEqual(await (await owner.get('/catalog')).json(),before);
});

test('FIN-X02 • two material confirmations, one retained original and role-limited Excel export',async t=>{
 const page=await newPage(t);await login(page,'owner');await finance(page);await page.click('button[data-view=imports]');
 const bytes=Buffer.from('Naziv;Enota;Zaloga;Cena brez DDV\nMontažni podstavek X02;kos;90;23\nVodilo X02;kos;60;12');
 await page.selectOption('#localImportPurpose','materials');
 await page.setInputFiles('#localImportFile',{name:'cenik.csv',mimeType:'text/csv',buffer:bytes});
 const staged=page.waitForResponse(r=>r.url().endsWith('/imports/local'));
 await page.click('#localImportStart');
 const batch=await (await staged).json();
 assert.equal(batch.rows.length,2,JSON.stringify(batch.errors));assert.ok(batch.rows.every(r=>r.hasOriginal&&r.kind==='MATERIAL'));
 await page.click('#inboundSelect');await page.click('#inboundApply');
 const next=page.locator('dialog[open] [data-review-confirm]');
 await next.waitFor();assert.equal(await next.textContent(),'Potrdi in pojdi naprej');
 await next.click();await page.getByText('Preostalih: 1',{exact:false}).first().waitFor();
 await next.click();await page.locator('#inboundProgress').filter({hasText:'Uvoženih: 2'}).waitFor();
 const prefix='/finance/v5/imports/',source=prefix+'batches/'+batch.id+'/original/'+batch.rows[1].id;
 assert.deepEqual(await (await page.request.get(source)).body(),bytes);
 const worker=await session(t,'worker');
 assert.equal((await worker.get(source)).status(),403);
 assert.equal((await worker.get(prefix+'workbooks/materials')).status(),403);
 const X=require('@e965/xlsx');
 for(const kind of ['materials','customers','catalog']){
   const response=await page.request.get(prefix+'workbooks/'+kind);assert.equal(response.status(),200);
   const book=X.read(await response.body()),rows=X.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
   if(kind==='materials')assert.equal(rows.find(r=>r.Naziv==='Vodilo X02').Zaloga,0);
 }
});

test('FIN-X03 • confirm 10.35 USD as 9.20 EUR and settle 9.29 EUR in the bank',async t=>{
 const owner=await session(t,'owner');
 const before=await (await owner.get('/finance/transactions')).json();
 const payment={id:'fx-payment',type:'out',amount:9.29,date:'2026-03-01',currency:'EUR',payerPayee:'FX test',reference:'FX350',description:'FX350'};
 assert.equal((await owner.put('/finance/transactions',{data:[...before,payment]})).status(),200);
 const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>FX350</ID><IssueDate>2026-03-01</IssueDate><DocumentCurrencyCode>USD</DocumentCurrencyCode>'+
  '<AccountingSupplierParty><Party><PartyName><Name>FX test</Name></PartyName></Party></AccountingSupplierParty>'+
  '<LegalMonetaryTotal><TaxExclusiveAmount>10.35</TaxExclusiveAmount><TaxInclusiveAmount>10.35</TaxInclusiveAmount></LegalMonetaryTotal><TaxTotal><TaxAmount>0</TaxAmount></TaxTotal></Invoice>';
 const page=await newPage(t);await login(page,'owner');await finance(page);await page.click('button[data-view=imports]');
 await page.selectOption('#localImportPurpose','received');
 await page.setInputFiles('#localImportFile',{name:'prejeti.xml',mimeType:'application/xml',buffer:Buffer.from(xml)});
 await page.click('#localImportStart');await page.click('#inboundSelect');await page.click('#inboundApply');
 const fill=(k,v)=>page.fill('[data-review-key="'+k+'"]',v);
 await fill('fxRate','1,125');await fill('fxDate','2026-02-27');await fill('fxSource','Testni vir');
 assert.match(await page.textContent('[data-fx-preview]'),/9,20 EUR/);
 await page.click('[data-review-confirm]');await page.locator('#inboundProgress').filter({hasText:'Uvoženih: 1'}).waitFor();
 const received=async()=> (await (await owner.get('/finance/received')).json()).find(x=>x.no==='FX350');
 const doc=await received();assert.equal(doc.amount,9.2);assert.equal(doc.fx.amount,10.35);
 const endpoint='/finance/transactions/fx-payment/link';
 assert.equal((await owner.post(endpoint,{data:{documentId:doc.id}})).status(),400);
 await page.click('button[data-view=bank]');await page.click('[data-link-tx="fx-payment"]');
 await page.selectOption('#linkDocument',doc.id);await page.fill('#fxFee','0,04');
 assert.match(await page.textContent('#fxDelta'),/0,05/);
 page.once('dialog',dialog=>dialog.accept());
 const response=page.waitForResponse(r=>r.url().endsWith(endpoint));
 await page.click('#entitySave');assert.equal((await response).status(),200);
 const settled=await received();assert.equal(settled.fxPayment.paidEUR,9.25);assert.equal(settled.amount,9.2);
 await page.click('button[data-view=received]');await page.locator('#receivedBody').filter({hasText:'Tečajna razlika'}).waitFor();
 assert.equal((await owner.put('/finance/received',{data:[]})).status(),409);
 assert.equal((await owner.put('/finance/transactions',{data:before})).status(),409);
});

test('FIN-X04 • issue once, download UBL from the document list and validate it on import',async t=>{
  const owner=await session(t,'owner'),worker=await session(t,'worker');
  const before=await (await owner.get('/finance/docs')).json();
  const doc={id:'fx04-test',date:'2026-05-04',dueDate:'2026-05-20',serviceDate:'2026-05-04',type:'invoice',status:'Izdano',projectId:'',
    customer:{id:'x4-c',name:'Kupec',address:'Cesta 1',post:'1000 Ljubljana'},
    settingsSnapshot:{companyName:'Primer',address:'Testna 1',post:'1000 Ljubljana',companyVat:'SI12345678',iban:'SI59191000000000000'},
    taxProfile:{issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'},
    items:[{id:'p',desc:'Delo',qty:1,price:100,uom:'h',vat:22,discount:0,taxCategory:'service'}]};
  const issued=await owner.put('/finance/docs',{data:[...before,doc]});
  assert.equal(issued.status(),200,issued.ok()?'':await issued.text());
  const saved=(await issued.json()).find(d=>d.id===doc.id),endpoint='/finance/docs/'+doc.id+'/ubl';
  assert.equal((await worker.get(endpoint)).status(),403);
  const page=await newPage(t);await login(page,'owner');await finance(page);await selectTab(page,'invoice');
  const result=page.waitForResponse(r=>r.url().endsWith(endpoint));
  await page.click('[data-ubl="fx04-test"]');
  const response=await result;
  assert.equal(response.status(),200,response.ok()?'':await response.text());
  const xml=await response.body(),batch=await (await owner.post('/finance/v5/imports/local',{multipart:{purpose:'received',file:{name:'primer.xml',mimeType:'application/xml',buffer:xml}}})).json();
  assert.equal(batch.rows.length,1,JSON.stringify(batch.errors));assert.equal(batch.rows[0].amount,122);assert.equal(batch.rows[0].no,saved.no);
  assert.equal((await (await owner.get('/finance/docs')).json()).length,before.length+1);
});

test('FIN-X05 • choose the second article, confirm zero, restore both stocks and original ids',async t=>{
 const owner=await session(t,'owner'),worker=await session(t,'worker');
 const labels=['Podometna osnova X05 leva','Podometna osnova X05 desna'];
 for(const [i,name] of labels.entries())assert.equal((await owner.post('/materials/in',{data:{name,uom:'kos',qty:i+3}})).status(),201);
 const stock=async()=> (await (await owner.get('/materials')).json()).filter(m=>m.name.includes('osnova X05'));
 const before=await stock();assert.equal(before.length,2);const target=before.find(m=>m.name===labels[1]);
 const page=await newPage(t);await login(page,'owner');await finance(page);await page.click('button[data-view=material-maintenance]');
 const review=page.waitForResponse(r=>r.url().endsWith('/materials/review'));await page.click('#v5ReviewMaterials');
 const report=await (await review).json();assert.ok(report.proposals,JSON.stringify(report.error));
 await page.selectOption('#v5MaterialFilter','all');
 await page.fill('#v5MaterialSearch','osnova X05');
 const boxes=page.locator('#v5MaterialRows [data-material-proposal]');assert.equal(await boxes.count(),2);
 await boxes.nth(0).check();await boxes.nth(1).check();
 page.once('dialog',dialog=>dialog.accept('Podometna osnova X05'));
 const group=page.waitForResponse(r=>r.url().endsWith('/materials/group'));
 await page.click('#v5GroupMaterials');const grouped=await (await group).json();assert.ok(grouped.proposals,JSON.stringify(grouped));
 const row=grouped.proposals[0],option=row.targets.find(x=>x.materialId===target.id);
 const request={confirmed:true,reviewId:grouped.id,selectedIds:[row.id],edits:[{id:row.id,name:row.name,price:3,countedQty:0}]};
 assert.equal((await owner.post('/finance/v5/materials/apply',{data:request})).status(),400);
 await page.selectOption('#v5MaterialRows [data-field=target]',option.key);
 await page.fill('#v5MaterialRows [data-field=countedQty]','0');await page.click('#v5ApplyMaterials');
 const apply=page.waitForResponse(r=>r.url().endsWith('/materials/apply'));await page.click('dialog[open] [data-confirm]');
 const result=await (await apply).json();assert.ok(result.undoId,JSON.stringify(result));
 const after=await stock();assert.equal(after.length,1);assert.equal(after[0].id,target.id);assert.equal(after[0].qty,0);
 assert.equal((await worker.post('/finance/v5/materials/undo',{data:{confirmed:true,undoId:result.undoId}})).status(),403);
 page.once('dialog',dialog=>dialog.accept());
 const undo=page.waitForResponse(r=>r.url().endsWith('/materials/undo'));
 await page.click('#v5MaterialUndo');const res=await undo;assert.equal(res.status(),200,await res.text());
 assert.deepEqual(await stock(),before);
});

test('PLAN • review work notes, swap teams, pick individual people and reopen in the local calendar', async t => {
  const api = await session(t, 'owner');
  const post = async (url, data) => {
    const response = await api.post(url, { data });
    assert.ok(response.ok(), await response.text());
    return response.json();
  };
  const day = '2031-02-10';
  const a = await post('/projects', { name:'Montaža', requiredCrew:2, priority:3 });
  const b = await post('/projects', { name:'Servis', requiredCrew:2, priority:2 });
  await post('/projects/'+a.id+'/todos', { text:'Napeljati kabel do omarice', audience:'workers', priority:'Visoka' });
  await post('/projects/'+a.id+'/todos', { text:'Interna knjižba', audience:'accountant' });
  await post('/projects/'+b.id+'/todos', { text:'Preveriti domofon', audience:'workers' });
  await post('/users', { email:email('lead2'), name:'Drugi vodja' });
  assert.ok((await api.patch('/users/'+email('lead2'), { data:{ roles:['vodja'] } })).ok());
  const teamA = await post('/teams', {name:'Montažerji', leaderEmail:email('lead'), members:[email('worker')], projectIds:[a.id]});
  const teamB = await post('/teams', {name:'Serviserji', leaderEmail:email('lead2'), members:[email('contractor')], projectIds:[b.id]});
  const month = async () => (await (await api.get('/workplan/month?start='+day)).json()).days[day] || [];
  const page = await newPage(t);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await login(page,'owner');
  await page.locator('#tabBtnPlan').click();
  await page.locator('#teamPlanFrom').fill(day);
  await page.locator('#teamPlanTo').fill(day);
  for (const project of [a,b]) await page.locator('#teamPlanProjects input[value="'+project.id+'"]').check();
  await page.locator('#teamPlanPropose').click();
  const first = page.locator('.team-plan-card').filter({ hasText:a.name }).first();
  const dialog = page.locator('dialog.team-crew-dialog');
  const edit = () => first.getByRole('button',{name:'Spremeni ekipo in osebe'}).click();
  const note = first.locator('textarea');
  assert.equal(await note.inputValue(),'Napeljati kabel do omarice');
  assert.doesNotMatch(await page.locator('#teamPlanDraft').innerText(),/Interna knjižba|owner/);
  assert.match(await first.innerText(),/Montažerji/);
  await note.fill('Napeljati kabel in označiti oba konca.');
  await edit();
  await dialog.locator('summary').click();
  await dialog.getByRole('button',{name:'Zamenjaj zasedbi'}).click();
  assert.match(await first.innerText(),/Serviserji/);
  assert.equal(await note.inputValue(),'Napeljati kabel in označiti oba konca.');
  await page.setViewportSize({width:390,height:844});
  await edit();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width <= window.innerWidth));
  assert.equal(await dialog.locator('input[value="'+email('owner')+'"]').count(),0);
  assert.equal(await dialog.locator('input[value="'+email('lead')+'"]').count(),0);
  assert.equal(await dialog.locator('input[value="'+email('ceo')+'"]').isChecked(),false);
  await dialog.locator('input[value="'+email('contractor')+'"]').uncheck();
  await dialog.locator('input[value="'+email('student')+'"]').check();
  await dialog.getByRole('button',{name:'Uporabi v predlogu'}).click();
  assert.match(await first.innerText(),/student/);
  assert.match(await page.locator('.team-plan-free-list').innerText(),/contractor/);
  assert.deepEqual(await month(),[]);
  await edit();
  await dialog.locator('.team-crew-select select').selectOption(teamB.id);
  assert.ok(await dialog.locator('input[value="'+email('contractor')+'"]').isChecked());
  await dialog.getByRole('button',{name:'Prekliči'}).click();
  assert.match(await first.innerText(),/student/);
  await page.setViewportSize({width:1280,height:900});
  await page.locator('#teamPlanApply').click();
  await page.locator('#teamPlanStatus').filter({hasText:'Plan ekip shranjen'}).waitFor();
  const saved = await month();
  assert.equal(saved.length,2);
  assert.equal(saved[0].note,'Napeljati kabel in označiti oba konca.');
  assert.deepEqual(saved[0].people.sort(),[email('lead2'),email('student')].sort());
  assert.equal(saved[0].teamId,undefined);
  assert.equal(saved[1].teamId,teamA.id);
  assert.equal(saved[1].note,'Preveriti domofon');
  await page.locator('#calGrid .cal-item').filter({hasText:'Napeljati kabel'}).locator('button[onclick*="editPlanItem"]').click();
  assert.equal(await page.inputValue('#pmDateFrom'),day);
  assert.ok(await page.locator('#pmTeam option[value="'+teamA.id+'"]').evaluate(option => option.disabled));
  assert.ok(await page.locator('#pmPeople input[value="'+email('lead')+'"]').isDisabled());
  await page.locator('#pmTeam').selectOption(teamB.id);
  assert.ok(await page.locator('#pmPeople input[value="'+email('contractor')+'"]').isChecked());
  const written = page.waitForResponse(r => r.url().endsWith('/workplan/month') && r.request().method()==='PUT');
  await page.click('#pmSave');
  assert.ok((await written).ok());
  assert.equal((await month())[0].teamId,teamB.id);
  assert.equal((await month())[0].note,saved[0].note);
  assert.deepEqual(errors,[]);
});

test('PLAN • staff an unassigned project manually, release people, keep merge bookings and reject an Owner-only account', async t => {
  const api = await session(t,'owner');
  const date = '2031-02-11';
  const project = await (await api.post('/projects',{data:{name:'Vezava omarice',requiredCrew:12}})).json();
  const projectId = project.id;
  const task = 'Prevezati sponke in opraviti meritve';
  assert.ok((await api.post('/projects/'+projectId+'/todos',{data:{text:task,audience:'workers'}})).ok());
  const apply = people => api.post('/workplan/team-plan/apply',{data:{
    from:date,to:date,mode:'merge',days:{[date]:[{projectId,people,note:'Priprava omarice'}]}
  }});
  const bad = await apply([email('owner')]);
  assert.equal(bad.status(),400);
  assert.equal((await bad.json()).code,'NOT_WORKER');
  assert.ok((await apply([email('worker')])).ok());
  const page = await newPage(t);
  await login(page,'ceo');
  await page.locator('#tabBtnPlan').click();
  await page.locator('#teamPlanFrom').fill(date);
  await page.locator('#teamPlanTo').fill(date);
  await page.locator('#teamPlanProjects input[value="'+projectId+'"]').check();
  await page.locator('#teamPlanPropose').click();
  const manual = page.getByRole('button',{name:'Razporedi ročno'});
  await manual.click();
  const dialog = page.locator('.team-crew-dialog');
  for (const role of ['owner','worker','accountant','tv']) assert.equal(await dialog.locator('input[value="'+email(role)+'"]').count(),0);
  const accept = dialog.getByRole('button',{name:'Uporabi v predlogu'});
  assert.ok(await accept.isDisabled());
  await dialog.locator('input[value="'+email('ceo')+'"]').check();
  await accept.click();
  assert.equal(await page.locator('.team-plan-note textarea').inputValue(),task);
  assert.match(await page.locator('.team-plan-warning').innerText(),/1\/11/);
  assert.doesNotMatch(await page.locator('.team-plan-free-list').innerText(),/ceo/);
  await page.locator('.team-plan-remove').click();
  assert.ok(await manual.isVisible());
  assert.match(await page.locator('.team-plan-free-list').innerText(),/ceo/);
  await page.locator('#teamPlanCancel').click();
  const result = await (await api.get('/workplan/month?start='+date)).json();
  assert.deepEqual(result.days[date].map(item => item.people),[[email('worker')]]);
});

test('OBR-01 • a delayed or failed settlement cannot replace a newer invoice',async t=>{
 const owner=await session(t,'owner');
 const response=await owner.post('/finance/settlement-editor',{data:{
  mode:'custom',periodFrom:'2026-04-01',periodTo:'2026-04-30',
  hours:[{hours:2,purchaseUnit:15,saleUnit:24,description:'Pregled napeljave'}]
 }});
 assert.ok(response.ok(),await response.text());
 const {id}=await response.json();
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await selectTab(page,'settlement');
 const button=page.locator('[data-open-settlement="'+id+'"]');
 assert.match(await button.locator('xpath=ancestor::tr').textContent(),/Osnutek/);
 const path='**/finance/settlement-editor/'+id;
 const {promise,resolve}=Promise.withResolvers();
 await page.route(path,route=>resolve(route),{times:1});
 await button.click();
 const request=await promise;
 await selectTab(page,'invoice');
 await page.click('.docs-add-btn');
 const beforePeriod=await page.inputValue('#settleFrom');
 const finished=page.waitForResponse(r=>r.url().endsWith('/settlement-editor/'+id));
 await request.continue();
 await (await finished).finished();
 assert.equal(await page.inputValue('#docType'),'invoice');
 assert.equal(await page.inputValue('#settleFrom'),beforePeriod);
 assert.equal(await page.locator('#obracunEditorBody .obracun-row').count(),0);
 await selectTab(page,'settlement');
 await page.route(path,route=>route.fulfill({status:404,json:{error:'Obračun ne obstaja.'}}),{times:1});
 await button.click();
 await page.locator('#toastHost .toast').filter({hasText:'Obračun ne obstaja.'}).waitFor();
 assert.ok(await page.locator('#view-docs.active').isVisible());
 await page.click('.docs-add-btn');
 assert.equal(await page.inputValue('#docType'),'internal');
 assert.equal(await page.locator('#builderStep2 #settleKind:visible').count(),1);
});

test('OBR-03 • transient PDF shows edits without writing, saved PDF and Excel downloads agree',async t=>{
 const owner=await session(t,'owner');
 const list=async()=> (await owner.get('/finance/settlement-editor')).json();
 const before=await list();
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await selectTab(page,'settlement');await page.click('.docs-add-btn');
 await page.selectOption('#settleKind','custom');
 await page.getByRole('button',{name:'+ Delo',exact:true}).click();
 const edit=key=>page.locator('#obracunEditorBody [data-row="hours"][data-field="'+key+'"]');
 await edit('hours').fill('2');
 await edit('description').fill('Kontrolni priklop');
 await edit('purchaseUnit').fill('13.50');
 await edit('saleUnit').fill('32');
 async function preview(){
  const wait=page.waitForResponse(r=>r.url().includes('/settlement-editor/preview')&&r.request().method()==='POST');
  await page.click('#obracunEditorPreview');
  const response=await wait;
  assert.equal(response.status(),200);
  const {PDFParse}=require('pdf-parse');
  const parser=new PDFParse({data:await response.body()});
  try{return (await parser.getText()).text;}finally{await parser.destroy();}
 }
 assert.match(await preview(),/Kontrolni priklop/);
 assert.deepEqual(await list(),before);
 const create=page.waitForResponse(r=>r.url().endsWith('/settlement-editor')&&r.request().method()==='POST');
 await page.click('#obracunEditorSave');
 const doc=await (await create).json();
 assert.equal(doc.totals.saleTotal,64);
 await page.locator('#obracunEditorStatus').filter({hasText:doc.number}).waitFor();
 for(const kind of ['Pdf','Excel']){
  const wait=page.waitForEvent('download');
  await page.click('#obracunEditor'+kind);
  const download=await wait;
  assert.equal(download.suggestedFilename(),doc.number+(kind==='Pdf'?'.pdf':'.xlsx'));
  const bytes=await fs.readFile(await download.path());
  if(kind==='Pdf'){
   const parser=new (require('pdf-parse').PDFParse)({data:bytes});
   try{assert.match((await parser.getText()).text,/64,00 EUR/);}finally{await parser.destroy();}
  }else{
   const wb=new (require('exceljs').Workbook)();
   await wb.xlsx.load(bytes);
   assert.equal(wb.getWorksheet('Povzetek').getCell('B10').value,64);
  }
 }
 await edit('description').fill('Še neshranjena sprememba');
 await page.click('#obracunEditorPdf');
 assert.match(await page.locator('#obracunEditorError').innerText(),/Pred prenosom shrani/);
 assert.match(await preview(),/Še neshranjena sprememba/);
 const stored=await (await owner.get('/finance/settlement-editor/'+doc.id)).json();
 assert.equal(stored.hours[0].description,'Kontrolni priklop');
});

test('OBR-04 • accounting keeps private notes untouched and an explicit subset becomes one invoice draft',async t=>{
 const owner=await session(t,'owner'),accountant=await session(t,'accountant');
 const root='/finance/settlement-editor';
 const data={mode:'project',periodFrom:'2026-03-01',periodTo:'2026-03-31',notes:'Interna opomba za upravo',
   hours:['Delo A','Delo B','Delo C'].map((description,i)=>({id:'obr-item-'+i,description,hours:2,purchaseUnit:8,saleUnit:24,billable:i!==2}))};
 const created=await owner.post(root,{data});
 assert.equal(created.status(),201);
 const doc=await created.json(),url=root+'/'+doc.id;
 const limited=await (await accountant.get(url)).json();
 assert.equal(limited.notes,'');
 const saved=await accountant.put(url,{data:{...limited,notes:'Zamenjaj'}});
 assert.equal(saved.status(),200);
 assert.equal((await saved.json()).notes,'');
 assert.equal((await (await owner.get(url)).json()).notes,data.notes);
 const privateView=await (await accountant.get(url+'/view?profile=external&showNotes=1')).json();
 assert.equal(privateView.notes,'');
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await selectTab(page,'settlement');await page.click('[data-open-settlement="'+doc.id+'"]');
 const boxes=page.locator('[data-invoice-row]');
 await boxes.first().waitFor();
 assert.equal(await boxes.count(),2);
 await page.click('#obracunEditorInvoice');
 assert.match(await page.locator('#obracunEditorError').innerText(),/Na račun/);
 await boxes.nth(1).check();
 const waiting=page.waitForResponse(r=>r.url().endsWith('/create-invoice'));
 await page.click('#obracunEditorInvoice');
 const result=await waiting;
 assert.equal(result.status(),201,await result.text());
 const invoice=await result.json();
 assert.equal(invoice.status,'Osnutek');assert.equal(invoice.no,'');
 assert.deepEqual(invoice.items.map(i=>i.desc),['Delo B']);
 assert.equal(invoice.totals.net,48);
 assert.equal((await owner.post(url+'/create-invoice',{data:{itemIds:['obr-item-1']}})).status(),409);
 assert.equal((await owner.post(url+'/create-invoice',{data:{itemIds:['obr-item-2']}})).status(),400);
 await selectTab(page,'invoice');
 assert.ok(await page.locator('[data-edit="'+invoice.id+'"]').isVisible());
});

test('OBR-X01 • one step, three visibility levels, restricted output on a phone and cancelled navigation', async t=>{
 const owner=await session(t,'owner');
 const root='/finance/settlement-editor';
 const data={mode:'custom',periodFrom:'2026-03-01',periodTo:'2026-03-31',notes:'Zaupno vodstvo',
  hours:['Vezava','Servis'].map((description,i)=>({person:'Oseba '+i,personEmail:email(i?'worker':'lead'),description,hours:2,purchaseUnit:11,saleUnit:24})),
  materials:[{description:'Preizkusni material',qty:1,purchaseUnit:3,saleUnit:5}]};
 const doc=await (await owner.post(root,{data})).json();
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await selectTab(page,'settlement');await page.click('[data-open-settlement="'+doc.id+'"]');
 await page.locator('#obracunEditorBody [data-row=hours]').first().waitFor();
 await page.setViewportSize({width:390,height:844});
 for(const selector of ['#settleKind','#settleFrom','#settleTo','#obracunEditorSave','#obracunProfile']){
  assert.equal(await page.locator('#builderStep2 '+selector+':visible').count(),1,selector);
 }
 assert.equal(await page.locator('#builderStep2 [data-open-settlement], #settleSave:visible, #builderEditor:visible, #settlePreview:visible, #settlePdfOptions:visible').count(),0);
 assert.equal(await page.locator('#obracunProfile option').count(),3);
 assert.equal(await page.inputValue('#settleKind'),'custom');
 assert.equal(await page.inputValue('#obracunProfile'),'ceo');
 assert.equal(await page.locator('#settleEdit').count(),0);
 const preview=async()=>{
  const ready=page.waitForResponse(r=>r.url().includes('/preview?')&&r.url().includes('settlement-editor'));
  await page.click('#obracunEditorPreview');const response=await ready;
  assert.equal(response.status(),200);
  const parser=new (require('pdf-parse').PDFParse)({data:await response.body()});
  try{return (await parser.getText()).text;}finally{await parser.destroy();}
 };
 assert.match(await preview(),/Zaupno vodstvo/);
 await page.selectOption('#obracunProfile','accounting');
 assert.doesNotMatch(await preview(),/Zaupno vodstvo/);
 await page.selectOption('#obracunProfile','third');
 assert.equal(await page.locator('#obracunEditorFrame').isVisible(),false);
 const external=await preview();
 assert.match(external,/Vezava/);
 assert.doesNotMatch(external,/Oseba 0|Oseba 1|Zaupno vodstvo|Nabav|Prodaj|Preizkusni material|EUR/);
 await page.check('[data-obr-part=material]');
 await page.uncheck('[data-obr-part=work]');
 await page.uncheck('[data-obr-part=summary]');
 const justMaterial=await preview();
 assert.match(justMaterial,/Preizkusni material/);
 assert.doesNotMatch(justMaterial,/Vezava|Servis|EUR/);
 await page.uncheck('[data-obr-part=material]');
 await page.click('#obracunEditorPreview');
 await page.locator('#obracunEditorError').filter({hasText:'Izberi vsaj en del'}).waitFor();
 await page.selectOption('#obracunRecipient','individual');
 await page.selectOption('#obracunPerson',email('worker'));
 const own=await preview();
 assert.match(own,/Servis/);assert.doesNotMatch(own,/Vezava|Zaupno vodstvo|Nabav|Preizkusni material/);
 const edit=page.locator('#obracunEditorBody textarea[data-field=description]').first();
 await edit.fill('Ročni popravek');
 page.once('dialog',dialog=>dialog.dismiss());
 await page.selectOption('#docType','invoice');
 assert.equal(await page.inputValue('#docType'),'internal');
 assert.equal(await edit.inputValue(),'Ročni popravek');
 assert.equal(await page.locator('#obracunEditor').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
});

test('OBR-X01 • keep restricted settings after the first save and export material only',async t=>{
 const page=await newPage(t);await login(page,'owner');await finance(page);
 await selectTab(page,'settlement'); await page.click('.docs-add-btn');
 await page.selectOption('#settleKind','custom');
 const host=page.locator('#obracunEditor');
 await host.getByRole('button',{name:'+ Delo',exact:true}).click();
 await host.getByRole('button',{name:'+ Material',exact:true}).click();
 async function fill(row,record){for(const [key,value] of Object.entries(record))await host.locator('[data-row="'+row+'"][data-field="'+key+'"]').fill(value)}
 await fill('hours',{person:'Serviser',hours:'2',purchaseUnit:'25',saleUnit:'34',description:'Delo samo za interno rabo'});
 await fill('materials',{description:'Kabel',qty:'10',purchaseUnit:'1.21',saleUnit:'1.6'});
 await page.selectOption('#obracunProfile','third');
 await page.check('[data-obr-part=material]');
 await page.uncheck('[data-obr-part=work]');
 await page.uncheck('[data-obr-part=summary]');
 const response=page.waitForResponse(r=>r.url().endsWith('/finance/settlement-editor')&&r.request().method()==='POST');
 await page.click('#obracunEditorSave');
 assert.equal((await response).status(),201);
 await page.locator('#obracunEditorStatus').filter({hasText:'Osnutek'}).waitFor();
 assert.equal(await page.inputValue('#obracunProfile'),'third');
 assert.equal(await page.isChecked('[data-obr-part=work]'),false);
 const dl=page.waitForEvent('download');await page.click('#obracunEditorExcel');
 const bytes=await fs.readFile(await (await dl).path());
 const wb=new (require('exceljs').Workbook)();await wb.xlsx.load(bytes);
 assert.deepEqual(wb.worksheets.map(s=>s.name),['Material']);
 const values=[];wb.worksheets[0].eachRow(row=>row.eachCell(c=>values.push(c.text)));
 assert.match(values.join(' '),/Kabel/);
 assert.doesNotMatch(values.join(' '),/Delo samo|Serviser|Nabav|Prodaj|Marža/);
 await selectTab(page,'settlement');await page.click('.docs-add-btn');
 await page.selectOption('#settleKind','projects');
 assert.equal(await page.locator('#settleBuild').isVisible(),true);
 assert.equal(await page.locator('#settleEdit').count(),0);
 assert.equal(await host.isVisible(),false);
});
