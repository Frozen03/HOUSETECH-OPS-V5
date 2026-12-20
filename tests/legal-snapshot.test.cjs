'use strict';
const issueFields=require('./legal-issue-fixture.cjs');

const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');
const snap = require('../server/legal/snapshot');
const check = require('../server/legal/document-check');
const pack = require('../server/legal/si-2026.json');

const CAPTURED = '2026-06-15T00:00:00.000Z';
const DATE = '2026-06-15';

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

function financeLine() {
  return {id: 'line', desc: 'Delo', qty: 1, price: 10, discount: 0, vat: 22, taxCategory: 'service'};
}

function digest(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

test('canonical JSON is key-order independent and keeps array order', () => {
  const left = snap.canonicalJson({b: 1, a: {d: true, c: 'č'}, z: [1, {b: 2, a: null}]});
  const right = snap.canonicalJson({z: [1, {a: null, b: 2}], a: {c: 'č', d: true}, b: 1});
  assert.equal(left, right);
  assert.equal(left, '{"a":{"c":"č","d":true},"b":1,"z":[1,{"a":null,"b":2}]}');
  assert.notEqual(snap.canonicalJson([1, 2]), snap.canonicalJson([2, 1]));
  assert.equal(digest(left), digest(right));
  assert.equal(snap.canonicalJson(JSON.parse(left)), left);
  assert.throws(() => snap.canonicalJson(1n), TypeError);
  assert.throws(() => snap.canonicalJson({a: undefined}), TypeError);
  assert.throws(() => snap.canonicalJson({a() {}}), TypeError);
  assert.throws(() => snap.canonicalJson({a: Symbol('x')}), TypeError);
  const boxed = {a: 1};
  boxed[Symbol('k')] = 2;
  assert.throws(() => snap.canonicalJson(boxed), TypeError);
  const polluted = JSON.parse('{"__proto__":{"admin":true},"a":1}');
  assert.equal(Object.prototype.admin, undefined);
  assert.throws(() => snap.canonicalJson(polluted), error => error.code === 'BLOCKED_KEY');
  assert.equal(Object.prototype.admin, undefined);
  assert.throws(() => snap.canonicalJson({constructor: {prototype: {admin: true}}}), error => error.code === 'BLOCKED_KEY');
  assert.equal(Object.prototype.admin, undefined);
});

test('snapshots verify and identical inputs share one SHA-256', () => {
  const first = snap.createSnapshot(
    {jurisdiction: 'SI', date: DATE, legalText: 'DDV', documentKind: 'invoice', totals: {netCents: 100, vatCents: 22, grossCents: 122, informativeVatCents: 0}},
    {capturedAt: CAPTURED}
  );
  const second = snap.snapshot(
    {documentKind: 'invoice', totals: {informativeVatCents: 0, grossCents: 122, vatCents: 22, netCents: 100}, legalText: 'DDV', date: DATE, jurisdiction: 'SI'},
    {capturedAt: CAPTURED}
  );
  assert.equal(first.payload, second.payload);
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.sha256, digest(first.payload));
  assert.match(first.sha256, /^[0-9a-f]{64}$/);
  assert.equal(Object.isFrozen(first), true);
  assert.throws(() => { first.sha256 = 'x'; }, TypeError);
  const verified = snap.verifySnapshot(first);
  assert.equal(verified.ok, true);
  assert.equal(verified.valid, true);
  assert.equal(verified.sha256, first.sha256);
  assert.equal(verified.snapshot.legalText, 'DDV');
  assert.equal(verified.snapshot.packVersion, snap.PACK_VERSION);
  assert.equal(verified.snapshot.packSha256, snap.PACK_SHA256);
  assert.equal(Object.isFrozen(verified.snapshot), true);
  assert.throws(() => { verified.snapshot.legalText = 'x'; }, TypeError);
  assert.equal(snap.verify(second).valid, true);
});

test('verification fails closed on tamper, corruption, and prototype pollution', () => {
  const valid = snap.createSnapshot({jurisdiction: 'SI', date: DATE, legalText: 'zaokroži', documentKind: 'invoice'}, {capturedAt: CAPTURED});
  function opened() {
    return structuredClone(valid);
  }
  function expectFail(record, reason) {
    const result = snap.verifySnapshot(record);
    assert.equal(result.ok, false);
    assert.equal(result.valid, false);
    assert.equal(result.reason, reason);
    assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
    assert.equal(Object.isFrozen(result), true);
    return result;
  }
  const character = opened();
  character.payload = character.payload.replace('zaokroži', 'zaokroXa');
  expectFail(character, 'sha256-mismatch');
  const spaced = opened();
  spaced.payload = spaced.payload.replace('{', '{ ');
  expectFail(spaced, 'not-canonical');
  const hash = opened();
  hash.sha256 = hash.sha256.slice(0, 63) + (hash.sha256.endsWith('0') ? '1' : '0');
  expectFail(hash, 'sha256-mismatch');
  const truncated = opened();
  truncated.sha256 = truncated.sha256.slice(0, 12);
  expectFail(truncated, 'sha256');
  const upper = opened();
  upper.sha256 = upper.sha256.toUpperCase();
  expectFail(upper, 'sha256');
  const nonHex = opened();
  nonHex.sha256 = 'g'.repeat(64);
  expectFail(nonHex, 'sha256');
  const malformed = opened();
  malformed.payload = '{';
  expectFail(malformed, 'malformed-json');
  const version = opened();
  version.packVersion = 'SI-1999';
  assert.equal(expectFail(version, 'metadata-mismatch').errors.includes('packVersion'), true);
  const packHash = opened();
  packHash.packSha256 = 'a'.repeat(64);
  expectFail(packHash, 'metadata-mismatch');
  const ids = opened();
  ids.ruleIds = ids.ruleIds.concat(['SI-extra']);
  expectFail(ids, 'metadata-mismatch');
  const missing = opened();
  delete missing.sha256;
  expectFail(missing, 'missing-field');
  const extra = opened();
  extra.extra = true;
  expectFail(extra, 'extra-field');
  const polluted = JSON.parse(JSON.stringify(valid).replace('{', '{"__proto__":{"admin":true},'));
  expectFail(polluted, 'blocked-key');
  assert.equal(Object.prototype.admin, undefined);
  const payloadPollution = opened();
  payloadPollution.payload = payloadPollution.payload.replace('{', '{"constructor":{"prototype":{"admin":true}},');
  expectFail(payloadPollution, 'blocked-key');
  assert.equal(Object.prototype.admin, undefined);
  for (const value of [null, undefined, 1, 'x', [], {}]) {
    const result = snap.verify(value);
    assert.equal(result.ok, false);
    assert.equal(result.valid, false);
  }
  assert.equal(valid.payload, snap.createSnapshot({legalText: 'zaokroži', jurisdiction: 'SI', documentKind: 'invoice', date: DATE}, {capturedAt: CAPTURED}).payload);
});

test('an issued snapshot stays intact when a cloned rule pack changes', () => {
  const source = invoice();
  const result = check.checkDocument(source);
  assert.equal(result.canIssue, true);
  const record = snap.createDocumentSnapshot(source, result, {capturedAt: CAPTURED});
  const parsed = JSON.parse(record.payload);
  assert.equal(parsed.legalText, result.legalText);
  assert.deepEqual(parsed.ruleIds, record.ruleIds);
  assert.equal(parsed.packVersion, 'SI-2026');
  assert.equal(parsed.packSha256, snap.PACK_SHA256);
  assert.equal(parsed.packSha256, digest(snap.canonicalJson(pack)));
  assert.equal(snap.verifySnapshot(record).valid, true);
  assert.ok(parsed.rules.some(rule => rule.id === 'SI-vat-rates-2026' && rule.clauseText.includes('22 %')));

  const issued = {id: 'inv', legalSnapshot: record};
  const beforeText = JSON.parse(issued.legalSnapshot.payload).legalText;
  const beforeIds = JSON.parse(issued.legalSnapshot.payload).ruleIds.slice();
  const clone = structuredClone(pack);
  clone[0].summary = clone[0].summary + ' sprememba';
  clone[0].clauseText = 'SPREMENJENO';
  const removed = clone.pop();
  clone.push(Object.assign({}, clone[0], {id: 'SI-diff-added', summary: 'Dodano za primerjavo.'}));
  const diff = snap.diffRulePacks(pack, clone);
  assert.equal(issued.legalSnapshot.payload, record.payload);
  assert.equal(JSON.parse(issued.legalSnapshot.payload).legalText, beforeText);
  assert.deepEqual(JSON.parse(issued.legalSnapshot.payload).ruleIds, beforeIds);
  assert.equal(JSON.parse(issued.legalSnapshot.payload).packVersion, 'SI-2026');
  assert.equal(JSON.parse(issued.legalSnapshot.payload).packSha256, snap.PACK_SHA256);
  assert.equal(snap.verifySnapshot(issued.legalSnapshot).ok, true);
  assert.equal(snap.verifySnapshot(issued.legalSnapshot).valid, true);
  assert.equal(pack.some(rule => rule.clauseText === 'SPREMENJENO'), false);
  assert.equal(diff.beforeVersion, 'SI-2026');
  assert.equal(diff.afterVersion, null);
  assert.equal(diff.beforeSha256, snap.PACK_SHA256);
  assert.notEqual(diff.afterSha256, diff.beforeSha256);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.removed.map(item => item.id), [removed.id]);
  assert.deepEqual(diff.added.map(item => item.id), ['SI-diff-added']);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].id, pack[0].id);
  assert.ok(diff.changed[0].fields.some(field => field.field === 'summary' && field.before === pack[0].summary && String(field.after).endsWith('sprememba')));
  assert.ok(diff.changed[0].fields.some(field => field.field === 'clauseText' && field.after === 'SPREMENJENO'));
  assert.equal(diff.unchangedCount, pack.length - 2);
  assert.equal(Object.isFrozen(diff), true);
  assert.throws(() => { diff.added.push({id: 'x'}); }, TypeError);
  const same = snap.diffRulePacks(pack, structuredClone(pack));
  assert.equal(same.hasChanges, false);
  assert.equal(same.unchangedCount, pack.length);
  assert.equal(same.beforeSha256, same.afterSha256);
  assert.equal(same.afterVersion, 'SI-2026');
  const mutable = structuredClone(result);
  const again = snap.createDocumentSnapshot(source, mutable, {capturedAt: CAPTURED});
  mutable.legalText = 'HACK';
  mutable.legalClauses[0].clauseText = 'HACK';
  assert.equal(again.payload, record.payload);
});

test('compliance overview is read-only Git governance with the loaded pack hash', () => {
  const overview = snap.getComplianceOverview();
  const again = snap.getComplianceOverview();
  assert.equal(overview.schemaVersion, 1);
  assert.equal(overview.approvalMode, 'git_only');
  assert.deepEqual(overview.approverRoles, ['owner', 'ceo']);
  assert.equal(overview.requires2FA, true);
  assert.equal(overview.liveActivationAllowed, false);
  assert.equal(overview.accountantReadOnly, true);
  assert.deepEqual(overview.endpoints.activate, []);
  assert.equal(overview.packs.length, 1);
  assert.equal(overview.packs[0].version, 'SI-2026');
  assert.equal(overview.packs[0].file, 'si-2026.json');
  assert.equal(overview.packs[0].sha256, digest(snap.canonicalJson(pack)));
  assert.equal(overview.packs[0].sha256, snap.PACK_SHA256);
  assert.equal(overview.rules.length, pack.length);
  const exempt = overview.rules.find(rule => rule.id === 'SI-small-business-94-2026');
  const locked = overview.rules.find(rule => rule.id === 'SI-vat-5-locked-2026');
  const nextYear = overview.rules.find(rule => rule.id === 'SI-2027-pending');
  assert.equal(exempt.status, 'draft');
  assert.equal(exempt.topic, 'vat-exempt-94');
  assert.equal(exempt.effectiveFrom, '2026-01-01');
  assert.equal(exempt.effectiveTo, '2026-12-31');
  assert.equal(exempt.sourceUrl, pack.find(rule => rule.id === exempt.id).sourceUrl);
  assert.equal(exempt.summary, pack.find(rule => rule.id === exempt.id).summary);
  assert.equal(locked.status, 'approved');
  assert.equal(locked.topic, 'vat-reduced-5');
  assert.equal(nextYear.status, 'draft');
  assert.equal(nextYear.effectiveFrom, '2027-01-01');
  for (const code of ['AT', 'HR', 'IT', 'DE']) {
    const jurisdiction = overview.jurisdictions.find(item => item.code === code);
    assert.equal(jurisdiction.status, 'unsupported');
    assert.equal(jurisdiction.supported, false);
    assert.ok(overview.pending.some(item => item.kind === 'jurisdiction' && item.code === code && item.status === 'unsupported'));
  }
  assert.equal(overview.jurisdictions.find(item => item.code === 'SI').status, 'active');
  assert.ok(overview.pending.some(item => item.reason === 'vat-exempt-94' && item.id === 'SI-small-business-94-2026'));
  assert.ok(overview.pending.some(item => item.reason === 'reduced_5' && item.topic === 'vat-reduced-5'));
  assert.ok(overview.pending.some(item => item.reason === '2027' && item.id === 'SI-2027-pending'));
  assert.equal(Object.isFrozen(overview), true);
  assert.throws(() => { overview.liveActivationAllowed = true; }, TypeError);
  assert.equal(again.liveActivationAllowed, false);
  assert.equal(snap.canReadCompliance({roles: ['vodja']}), true);
  assert.equal(snap.canReadCompliance({roles: ['Owner']}), true);
  assert.equal(snap.canReadCompliance({roles: ['CEO']}), true);
  assert.equal(snap.canReadCompliance({roles: ['racunovodja']}), true);
  assert.equal(snap.canReadCompliance({roles: ['računovodja']}), true);
  assert.equal(snap.canReadCompliance({roles: ['finance']}), true);
  assert.equal(snap.canReadCompliance({roles: ['zaposlen']}), false);
  assert.equal(snap.canReadCompliance({roles: ['Admin']}), false);
  assert.equal(snap.canReadCompliance(null), false);
});

test('snapshot module does not write files or call the network', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server/legal/snapshot.js'), 'utf8');
  assert.equal(/(?:fetch|https?\.request|require\(['"]https?['"]\)|require\(['"]node:https?['"]\)|require\(['"]net['"]\)|require\(['"]fs['"]\)|require\(['"]node:fs['"]\))/.test(source), false);
  const routes = fs.readFileSync(path.join(__dirname, '../server/v5-routes.js'), 'utf8');
  assert.equal(/legal\/(?:activate|approve)|rules\/activate/.test(routes), false);
  const writes = [];
  const originalWrite = fs.writeFileSync;
  const originalFetch = global.fetch;
  fs.writeFileSync = (...args) => { writes.push(args[0]); throw new Error('write'); };
  global.fetch = () => { writes.push('fetch'); return Promise.reject(new Error('network')); };
  try {
    const record = snap.createDocumentSnapshot(invoice(), check.checkDocument(invoice()), {capturedAt: CAPTURED});
    assert.equal(snap.verifySnapshot(record).valid, true);
    const clone = structuredClone(pack);
    clone[1].summary = 'drugo';
    assert.equal(snap.diffRulePacks(pack, clone).hasChanges, true);
    assert.equal(snap.getComplianceOverview().approvalMode, 'git_only');
  } finally {
    fs.writeFileSync = originalWrite;
    global.fetch = originalFetch;
  }
  assert.deepEqual(writes, []);
});

test('fresh issuance stores a legal snapshot and compliance stays read-only', {timeout: 90000}, async t => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'leg08-snapshot-'));
  const secret = 'synthetic-leg08-secret-1234567890';
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  const legacy = {
    id: 'legacy',
    type: 'invoice',
    status: 'Izdano',
    no: '001/2026',
    date: '2026-01-15',
    customer: {name: 'Kupec',address:'Test'},
    items: [financeLine()],
    totals: {net: 10, vat: 2.2, gross: 12.2},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'}
  };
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
  fs.writeFileSync(path.join(data, 'finance_docs.json'), JSON.stringify([legacy]));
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
  const fake = snap.createSnapshot({legalText: 'TUHJE', jurisdiction: 'SI', documentKind: 'invoice', date: '2026-01-15'}, {capturedAt: CAPTURED});
  const tamperLegacy = await call('owner@example.invalid', 'PUT', '/finance/docs', [{...legacy, legalSnapshot: fake, items: [{...financeLine(), price: 50}]}]);
  assert.equal(tamperLegacy.status, 200, JSON.stringify(tamperLegacy.data));
  assert.equal(Object.hasOwn(stored().find(doc => doc.id === 'legacy'), 'legalSnapshot'), false);
  assert.equal(stored().find(doc => doc.id === 'legacy').items[0].price, 10);

  const draft = {
    ...issueFields('2026-11-01'),id: 'fresh',
    type: 'invoice',
    status: 'Osnutek',
    no: 'HACK',
    date: '2026-11-01',
    customer: {name: 'Kupec',address:'Test'},
    items: [financeLine()],
    totals: {net: 0, vat: 0, gross: 0},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'},
    legalSnapshot: fake
  };
  const drafted = await call('owner@example.invalid', 'PUT', '/finance/docs', [stored().find(doc => doc.id === 'legacy'), draft]);
  assert.equal(drafted.status, 200, JSON.stringify(drafted.data));
  assert.equal(Object.hasOwn(stored().find(doc => doc.id === 'fresh'), 'legalSnapshot'), false);
  const issued = await call('owner@example.invalid', 'PUT', '/finance/docs', [
    stored().find(doc => doc.id === 'legacy'),
    {...draft, status: 'Izdano', legalSnapshot: fake}
  ]);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const fresh = stored().find(doc => doc.id === 'fresh');
  assert.equal(fresh.no, '002/2026');
  assert.equal(fresh.items[0].price, 10);
  const saved = snap.verifySnapshot(fresh.legalSnapshot);
  assert.equal(saved.ok, true);
  assert.equal(saved.valid, true);
  assert.equal(saved.snapshot.packVersion, 'SI-2026');
  assert.equal(saved.snapshot.packSha256, snap.PACK_SHA256);
  assert.equal(saved.snapshot.legalText.includes('22 %'), true);
  assert.notEqual(fresh.legalSnapshot.payload, fake.payload);
  const originalPayload = fresh.legalSnapshot.payload;
  const originalSha = fresh.legalSnapshot.sha256;
  const edited = structuredClone(fresh);
  edited.items = [{...financeLine(), price: 999}];
  edited.totals = {net: 1, vat: 1, gross: 1};
  edited.status = 'Plačano';
  edited.paidDate = '2026-11-02';
  edited.legalSnapshot = structuredClone(fresh.legalSnapshot);
  edited.legalSnapshot.payload = edited.legalSnapshot.payload.replace('22', '99');
  edited.legalSnapshot.sha256 = 'b'.repeat(64);
  const kept = await call('owner@example.invalid', 'PUT', '/finance/docs', [stored().find(doc => doc.id === 'legacy'), edited]);
  assert.equal(kept.status, 200, JSON.stringify(kept.data));
  const after = stored().find(doc => doc.id === 'fresh');
  assert.equal(after.legalSnapshot.payload, originalPayload);
  assert.equal(after.legalSnapshot.sha256, originalSha);
  assert.equal(snap.verifySnapshot(after.legalSnapshot).valid, true);
  assert.equal(after.items[0].price, 10);
  assert.equal(after.status, 'Plačano');
  assert.equal(stored().find(doc => doc.id === 'legacy').no, '001/2026');
  const blocked = await call('owner@example.invalid', 'PUT', '/finance/docs', [
    ...stored(),
    {...draft, id: 'foreign', status: 'Izdano', jurisdiction: 'AT'}
  ]);
  assert.equal(blocked.status, 400);
  assert.equal(blocked.data.error, 'LEGAL_BLOCKED');
  assert.equal(stored().some(doc => doc.id === 'foreign'), false);
  assert.equal(stored().find(doc => doc.id === 'fresh').legalSnapshot.payload, originalPayload);

  for (const email of ['owner@example.invalid', 'ceo@example.invalid', 'manager@example.invalid', 'books@example.invalid', 'books2@example.invalid', 'finance@example.invalid']) {
    for (const url of ['/legal/compliance', '/finance/v5/legal/compliance']) {
      const response = await call(email, 'GET', url);
      assert.equal(response.status, 200, email + ' ' + url + ' ' + JSON.stringify(response.data));
      assert.equal(response.data.approvalMode, 'git_only');
      assert.equal(response.data.liveActivationAllowed, false);
      assert.equal(response.data.requires2FA, true);
      assert.equal(response.data.accountantReadOnly, true);
      assert.deepEqual(response.data.approverRoles, ['owner', 'ceo']);
      assert.equal(response.data.packs[0].sha256, snap.PACK_SHA256);
      assert.deepEqual(response.data.endpoints.activate, []);
    }
  }
  assert.equal((await call('', 'GET', '/legal/compliance')).status, 401);
  assert.equal((await call('', 'GET', '/finance/v5/legal/compliance')).status, 401);
  assert.equal((await call('', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: fresh.legalSnapshot})).status, 401);
  for (const email of ['worker@example.invalid', 'admin@example.invalid']) {
    assert.equal((await call(email, 'GET', '/legal/compliance')).status, 403);
    assert.equal((await call(email, 'GET', '/finance/v5/legal/compliance')).status, 403);
    assert.equal((await call(email, 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: fresh.legalSnapshot})).status, 403);
  }
  const beforeVerify = fs.readFileSync(path.join(data, 'finance_docs.json'), 'utf8');
  const verified = await call('books@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: stored().find(doc => doc.id === 'fresh').legalSnapshot});
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.ok, true);
  assert.equal(verified.data.valid, true);
  const bad = await call('manager@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {snapshot: edited.legalSnapshot});
  assert.equal(bad.status, 200);
  assert.equal(bad.data.ok, false);
  assert.equal(bad.data.valid, false);
  const missing = await call('owner@example.invalid', 'POST', '/finance/v5/legal/snapshot/verify', {});
  assert.equal(missing.status, 200);
  assert.equal(missing.data.valid, false);
  assert.equal(fs.readFileSync(path.join(data, 'finance_docs.json'), 'utf8'), beforeVerify);
  for (const [method, url] of [
    ['POST', '/finance/v5/legal/activate'],
    ['POST', '/finance/v5/legal/approve'],
    ['PUT', '/finance/v5/legal/compliance'],
    ['POST', '/legal/compliance'],
    ['POST', '/legal/rules/activate'],
    ['POST', '/finance/v5/legal/rules/activate']
  ]) {
    const response = await call('owner@example.invalid', method, url, {id: 'SI-vat-rates-2026', status: 'approved'});
    assert.ok(response.status === 404 || response.status === 405, method + ' ' + url + ' ' + response.status);
    assert.notEqual(response.data && response.data.liveActivationAllowed, true);
  }
  assert.equal(fs.readFileSync(path.join(data, 'finance_docs.json'), 'utf8'), beforeVerify);
  assert.equal(snap.getComplianceOverview().liveActivationAllowed, false);
});

test('LEG-08 binds decision table, tax buckets and document while retaining legacy snapshots',()=>{
  const doc=invoice();
  const checked=check.checkDocument(doc);
  const legalSnapshot=snap.createDocumentSnapshot(doc,checked,{capturedAt:CAPTURED});
  const result=snap.verifyDocumentSnapshot({...doc,legalSnapshot});
  assert.equal(result.valid,true);
  assert.equal(result.snapshot.decisionTable.version,'SI-2026.2');
  assert.equal(result.snapshot.decisionSha256,digest(snap.canonicalJson(result.snapshot.decisionTable)));
  assert.deepEqual(result.snapshot.totalsByRate,checked.totalsByRate);
  assert.equal(snap.verifyDocumentSnapshot({...doc,legalSnapshot,no:'OTHER'}).valid,false);
  assert.equal(snap.verifyDocumentSnapshot({...doc,legalSnapshot,status:'Plačano',paidDate:'2026-12-10'}).valid,true);
  const legacy=snap.createSnapshot({date:DATE,documentKind:'invoice'},{capturedAt:CAPTURED});
  assert.equal(snap.verifyDocumentSnapshot({...doc,legalSnapshot:legacy}).valid,true);
  const altered=JSON.parse(legalSnapshot.payload);
  altered.decisionTable.ratesBps.STANDARD=[500];
  const payload=snap.canonicalJson(altered);
  assert.equal(snap.verifySnapshot({...legalSnapshot,payload,sha256:digest(payload)}).valid,false);
});

test('LEG-08 Git pin rejects stale, missing, conflicting and modified release inputs',()=>{
  const {inspect,table,current}=require('../server/legal/release');
  const pin=require('../server/legal/release-si.json');
  assert.equal(current.matchesPin,true);
  assert.equal(inspect(pack,table,{}).matchesPin,false);
  assert.equal(inspect(pack,{...table,version:'SI-2026.3'},pin).matchesPin,false);
  assert.equal(inspect(pack,{...table,privateRenovationMaxMaterialPct:51},pin).matchesPin,false);
  assert.equal(inspect(pack.map((r,i)=>i?r:{...r,summary:r.summary+'!'}),table,pin).matchesPin,false);
  assert.throws(()=>inspect([...pack,{...pack[0],id:'SI-conflict-test'}],table,pin));
  assert.throws(()=>inspect(pack,{...table,sources:['nonexistent']},pin));
  assert.equal(snap.getComplianceOverview().release.sha256,pin.sha256);
  assert.equal(snap.getComplianceOverview().release.changes.added.length,6);
});
