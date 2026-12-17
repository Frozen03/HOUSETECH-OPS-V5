'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Zip = require('adm-zip');
const {create, parse, viesEndpoint} = require('../server/customer-register');

function poLine({tax, name, address='Ulica 1', scope='', star='*'}){
  return scope.padEnd(2) + String(star).padEnd(2) + tax + ''.padEnd(30) + name.padEnd(101) + address.padEnd(114);
}
function dejLine({tax, name, address='Cesta 2'}){
  return tax + ''.padEnd(19) + name.padEnd(281) + address.padEnd(114);
}
function foLine({tax, name, address='Cesta 2', scope=''}){
  return scope.padEnd(2) + tax + name.padEnd(62) + address.padEnd(110);
}
function zipBody(text){
  const zip = new Zip();
  zip.addFile('seznam.txt', Buffer.from(text, 'utf8'));
  const buf = zip.toBuffer();
  return {ok:true, body:(async function*(){ yield buf; })()};
}
async function indexed(lines, extra={}){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'furs-index-'));
  const cache = path.join(dir, 'public-register-cache');
  fs.mkdirSync(cache, {recursive:true});
  fs.writeFileSync(path.join(cache, 'PO.txt'), lines.map(line => line.endsWith('\n') ? line : line + '\n').join(''));
  const calls = [];
  const fetchImpl = async (url) => { calls.push(String(url)); throw new Error('network'); };
  const register = create(dir, {fetch:fetchImpl, silent:true, ...extra});
  await register.rebuildIndex();
  return {dir, cache, calls, register};
}

test('an 8-digit tax id uses VIES within the timeout and is cached for 30 days', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vat-cache-'));
  const calls = [];
  let clock = Date.parse('2026-05-01T00:00:00Z');
  const fetchImpl = async (url, options={}) => {
    calls.push(String(url));
    assert.equal(String(url), viesEndpoint);
    assert.ok(options.signal);
    return {ok:true, json:async()=>({valid:true, name:'TEM D.O.O.', address:'Cesta 1\n1000 Ljubljana'})};
  };
  const register = create(dir, {fetch:fetchImpl, now:()=>clock, silent:true});
  const first = await register.lookup('SI12345678');
  assert.equal(first.source, 'VIES');
  assert.equal(first.endpoint, viesEndpoint);
  assert.equal(first.candidates[0].vatStatus, 'regular-si');
  assert.match(first.note, /FURS/);
  assert.equal(calls.length, 1);
  const second = await register.lookup('12345678');
  assert.equal(second.source, 'Predpomnilnik');
  assert.equal(calls.length, 1);
  assert.equal(second.candidates[0].name, 'TEM D.O.O.');
  clock += 31 * 24 * 60 * 60 * 1000;
  const third = await register.lookup('12345678');
  assert.equal(third.source, 'VIES');
  assert.equal(calls.length, 2);
});

test('FIN-FURS1 name search never downloads and ranks the local index', async (t) => {
  const lines = [
    poLine({tax:'10000001', name:'Tem Čatež d.o.o.', address:'Ulica 1'}),
    poLine({tax:'10000002', name:'Tem Čatež Elektrika d.o.o.', address:'Ulica 2'}),
    poLine({tax:'10000003', name:'Elektro Tem d.d.', address:'Ulica 3', scope:'P', star:'*'}),
    poLine({tax:'10000004', name:'Tem Market s.p.', address:'Ulica 4', star:''}),
    poLine({tax:'10000005', name:'Hišna Elektrika d.o.o.', address:'Ulica 5'}),
    poLine({tax:'10000006', name:'Čatež Tem k.d.', address:'Ulica 6'})
  ];
  assert.equal(parse(lines[0], 'PO').name, 'Tem Čatež d.o.o.');
  assert.equal(parse(lines[3], 'PO').vatStatus, 'consumer');
  assert.equal(parse(lines[2], 'PO').vatStatus, 'atypical');
  const {calls, register, cache} = await indexed(lines);
  const started = Date.now();
  const ranked = await register.lookup('Tem Čatež');
  const elapsed = Date.now() - started;
  t.diagnostic('ranked name lookup ' + elapsed + ' ms');
  assert.ok(elapsed < 200, 'lookup took ' + elapsed + ' ms');
  assert.equal(calls.length, 0);
  assert.deepEqual(ranked.candidates.map(row => row.taxId), ['10000001', '10000002', '10000006', '10000003', '10000004']);
  assert.equal(ranked.candidates[0].vatStatus, 'regular-si');
  assert.equal(ranked.candidates[3].vatStatus, 'atypical');
  assert.equal(ranked.candidates[4].vatStatus, 'consumer');
  assert.equal(ranked.candidates.some(row => row.taxId === '10000005'), false);
  assert.ok(ranked.candidates.every(row => row.name && row.address && row.taxId && row.vatStatus));
  const exactName = await register.lookup('TEM ČATEŽ d.o.o.');
  assert.equal(exactName.candidates[0].taxId, '10000001');
  const reversed = await register.lookup('Čatež Tem');
  assert.equal(reversed.candidates[0].taxId, '10000006');
  assert.ok(reversed.candidates.findIndex(row => row.taxId === '10000001') > 0);
  const prefix = await register.lookup('100000');
  assert.equal(prefix.candidates.at(-1).taxId, '10000004');
  assert.equal(prefix.candidates.length, 6);
  const byId = await register.lookup('SI10000005');
  assert.equal(calls.length, 0);
  assert.equal(byId.cached, false);
  assert.equal(byId.candidates[0].name, 'Hišna Elektrika d.o.o.');
  assert.equal(byId.candidates[0].vatStatus, 'regular-si');
  const missing = await register.lookup('99999999');
  assert.equal(missing.candidates.length, 0);
  assert.equal(calls.length, 0);
  const many = Array.from({length:15}, (_, index) => poLine({tax:'110000' + String(index + 10), name:'Beta ' + String(index + 1).padStart(2, '0') + ' d.o.o.'}));
  fs.appendFileSync(path.join(cache, 'PO.txt'), many.map(line => line + '\n').join(''));
  await register.rebuildIndex();
  const capped = await register.lookup('Beta');
  assert.equal(capped.candidates.length, 12);
  assert.equal(capped.candidates.at(-1).name.startsWith('Beta 12'), true);
});

test('FIN-FURS1 returns the indexing state without a network call until the index exists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'furs-wait-'));
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('network'); };
  const register = create(dir, {fetch:fetchImpl, silent:true});
  const started = Date.now();
  const waiting = await register.lookup('Tem Čatež');
  assert.ok(Date.now() - started < 200);
  assert.equal(calls, 0);
  assert.equal(waiting.indexing, true);
  assert.deepEqual(waiting.candidates, []);
  assert.equal(waiting.note, 'Register FURS se pripravlja, poskusi čez minuto ali vpiši davčno številko.');
  await assert.rejects(() => register.lookup('12'), /davčn|3 znake/);
});

test('FIN-FURS1 rebuilds a corrupt or partial index without publishing the temp file', async () => {
  const line = poLine({tax:'10000001', name:'Tem Čatež d.o.o.', address:'Ulica 1'});
  const {dir, cache, register} = await indexed([line]);
  const index = path.join(cache, 'furs-index.ndjson');
  fs.writeFileSync(index + '.tmp', '{partial');
  const again = create(dir, {fetch:async () => { throw new Error('network'); }, silent:true});
  const kept = await again.lookup('Tem Čatež');
  assert.equal(kept.indexing, false);
  assert.equal(kept.candidates[0].taxId, '10000001');
  fs.writeFileSync(index, '{"version":1,"updatedAt":"2026-05-01T00:00:00.000Z","count":4}\n{"taxId":"10000001","tokens":["tem"]}\n');
  const broken = create(dir, {fetch:async () => { throw new Error('network'); }, silent:true});
  const pending = await broken.lookup('Tem Čatež');
  assert.equal(pending.indexing, true);
  await broken.settled();
  const healed = await broken.lookup('SI10000001');
  assert.equal(healed.candidates[0].name, 'Tem Čatež d.o.o.');
  assert.equal(fs.existsSync(index + '.tmp'), false);
  const header = fs.readFileSync(index, 'utf8').split(/\n/, 1)[0];
  assert.equal(JSON.parse(header).count, 1);
  assert.equal(broken.status().ready, true);
  assert.equal(broken.status().count, 1);
  fs.writeFileSync(index, '{');
  const corrupt = create(dir, {fetch:async () => { throw new Error('network'); }, silent:true});
  assert.equal((await corrupt.lookup('Tem')).indexing, true);
  await corrupt.settled();
  assert.equal((await corrupt.lookup('Tem Čatež')).candidates[0].taxId, '10000001');
  void register;
});

test('FIN-FURS1 keeps a sole trader name from DEJ and the VAT status from FO', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'furs-dej-'));
  const cache = path.join(dir, 'public-register-cache');
  fs.mkdirSync(cache, {recursive:true});
  fs.writeFileSync(path.join(cache, 'DEJ.txt'), dejLine({tax:'77777771', name:'Obrtnik Janez s.p.', address:'Trg 3'}) + '\n');
  fs.writeFileSync(path.join(cache, 'FO.txt'), foLine({tax:'77777771', name:'JANEZ NOVAK', address:'Druga 9'}) + '\n');
  const register = create(dir, {fetch:async () => { throw new Error('network'); }, silent:true});
  await register.rebuildIndex();
  const row = await register.lookup('77777771');
  assert.equal(row.candidates[0].name, 'Obrtnik Janez s.p.');
  assert.equal(row.candidates[0].address, 'Trg 3');
  assert.equal(row.candidates[0].vatStatus, 'regular-si');
  assert.equal(row.candidates[0].taxId, '77777771');
});

test('FIN-FURS1 a failed download keeps the previous register and retries with backoff', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'furs-sync-'));
  const cache = path.join(dir, 'public-register-cache');
  fs.mkdirSync(cache, {recursive:true});
  const original = poLine({tax:'10000001', name:'Stara Firma d.o.o.'}) + '\n';
  const file = path.join(cache, 'PO.txt');
  fs.writeFileSync(file, original);
  const stale = Date.now() / 1000 - 3 * 86400;
  fs.utimesSync(file, stale, stale);
  let mode = 'fail';
  const calls = [];
  const fetchImpl = async (url, options={}) => {
    calls.push(String(url));
    assert.ok(options.signal);
    assert.match(String(url), /DURS_zavezanci_/);
    if (mode === 'fail') throw new Error('Register ni dosegljiv.');
    const text = String(url).includes('PO.zip') ? poLine({tax:'10000009', name:'Nova Firma d.o.o.'}) + '\n' : '\n';
    return zipBody(text);
  };
  const register = create(dir, {fetch:fetchImpl, silent:true, delay:15, retryMs:20, retryMax:40});
  await assert.rejects(register.syncNow(), /dosegljiv|Register/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const still = await register.lookup('Stara Firma');
  assert.equal(still.candidates[0].taxId, '10000001');
  mode = 'ok';
  const before = calls.length;
  await register.syncNow();
  assert.equal(calls.length - before, 3);
  const fresh = await register.lookup('Nova Firma');
  assert.equal(fresh.candidates[0].taxId, '10000009');
  assert.equal(calls.length - before, 3);
  let background = 0;
  const delayed = create(fs.mkdtempSync(path.join(os.tmpdir(), 'furs-delay-')), {
    fetch:async () => { background += 1; throw new Error('later'); },
    silent:true, delay:30, retryMs:20, retryMax:40
  });
  delayed.start();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(background, 0);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.ok(background >= 2, 'retries=' + background);
});

test('FIN-FURS1 a few thousand local rows stay under 200 ms', async (t) => {
  const lines = [poLine({tax:'10000001', name:'Tem Čatež d.o.o.'})];
  for (let i = 0; i < 5000; i++) lines.push(poLine({tax:String(30000000 + i), name:'Firma ' + String(i).padStart(4, '0') + ' d.o.o.'}));
  const {register} = await indexed(lines);
  const started = Date.now();
  const broad = await register.lookup('Firma');
  const broadMs = Date.now() - started;
  const exactStarted = Date.now();
  const exact = await register.lookup('Tem Čatež');
  const exactMs = Date.now() - exactStarted;
  t.diagnostic('broad lookup ' + broadMs + ' ms; exact lookup ' + exactMs + ' ms');
  assert.equal(broad.candidates.length, 12);
  assert.equal(exact.candidates[0].taxId, '10000001');
  assert.ok(broadMs < 200, 'broad lookup took ' + broadMs + ' ms');
  assert.ok(exactMs < 200, 'exact lookup took ' + exactMs + ' ms');
});

test('FIN-FURS1 the customer modal aborts, debounces and renders register text without innerHTML', () => {
  const src = fs.readFileSync(path.join(__dirname, '../web/finance.js'), 'utf8');
  const search = src.slice(src.indexOf('const search=async'), src.indexOf('const queueLookup'));
  assert.equal(search.includes('innerHTML'), false);
  assert.match(search, /replaceChildren|createElement\('option'\)|textContent/);
  assert.match(src, /new AbortController/);
  assert.match(src, /signal:lookupAbort\.signal/);
  assert.match(src, /, 300\)/);
  assert.match(src, /name\.length>=3/);
  assert.match(src, /\\d\{8\}/);
  assert.match(src, /stopLookup\(\);return saveClick\.call/);
  assert.match(src, /result\.indexing/);
  const routes = fs.readFileSync(path.join(__dirname, '../server/v5-routes.js'), 'utf8');
  assert.match(routes, /\/customers\/register-status/);
  assert.match(routes, /\['Owner','CEO','finance'\]/);
});
