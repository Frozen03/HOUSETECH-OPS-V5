const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs');

const FORBIDDEN_SHEET = /[\\/?*[\]:]/;
const PAGE_BREAK = '<div style="page-break-after: always;"></div>';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
}

function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text || '').join('');
    if (value.text != null) return String(value.text);
    if (value.result != null) return cellText(value.result);
  }
  return String(value);
}

function num(value) {
  return Math.round(Number(String(value).replace(',', '.')) * 100) / 100;
}

function sheetRows(ws) {
  const rows = [];
  ws.eachRow({includeEmpty: false}, row => {
    const line = [];
    row.eachCell({includeEmpty: true}, (cell, col) => { line[col] = cellText(cell.value); });
    rows.push(line.slice(1));
  });
  return rows;
}

function sheetBlob(ws) {
  return sheetRows(ws).map(row => row.join('\t')).join('\n');
}

function labeled(rows, label) {
  const row = rows.find(item => item[0] === label);
  assert.ok(row, label + ' missing: ' + JSON.stringify(rows.slice(0, 12)));
  return row;
}

function between(rows, startLabel, endLabel) {
  const start = rows.findIndex(row => row[0] === startLabel);
  assert.ok(start >= 0, startLabel);
  const out = [];
  for (let i = start + 1; i < rows.length; i++) {
    if (rows[i][0] === endLabel) break;
    out.push(rows[i]);
  }
  return out;
}

function materialsFor(block, project) {
  const start = block.findIndex(row => row.length === 1 && row[0] === project);
  assert.ok(start >= 0, project + ' missing in ' + JSON.stringify(block));
  const items = [];
  for (let i = start + 1; i < block.length; i++) {
    if (block[i].length === 1) break;
    if (!block[i][0] || block[i][0] === 'Material' || block[i][0] === 'Ni materiala.') continue;
    items.push({name: block[i][0], qty: num(block[i][1]), uom: block[i][2], value: num(block[i][3])});
  }
  return items;
}

function peopleHours(rows) {
  const block = between(rows, 'Ure po osebah', 'Material po objektih/projektih');
  const out = {};
  for (const row of block) {
    if (!row[0] || row[0] === 'Oseba' || row[0] === 'Ni ur.') continue;
    out[row[0]] = num(row[1]);
  }
  return out;
}

function totalMaterials(rows) {
  const start = rows.findIndex(row => row[0] === 'Skupaj material');
  assert.ok(start >= 0, 'Skupaj material');
  const items = [];
  for (let i = start + 1; i < rows.length; i++) {
    if (!rows[i][0] || rows[i][0] === 'Material' || rows[i][0] === 'Ni materiala.') continue;
    if (rows[i].length === 1) break;
    items.push({name: rows[i][0], qty: num(rows[i][1]), uom: rows[i][2], value: num(rows[i][3])});
  }
  return items;
}

function dayRows(rows) {
  const headerIndex = rows.findIndex(row => row[0] === 'Datum' && row.includes('Ure'));
  assert.ok(headerIndex >= 0);
  const header = rows[headerIndex];
  const cols = Object.fromEntries(header.map((name, index) => [name, index]));
  return {
    cols,
    rows: rows.slice(headerIndex + 1).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row[cols.Datum] || ''))
  };
}

function filenameOf(response) {
  const header = response.headers.get('content-disposition');
  assert.equal(typeof header, 'string');
  assert.equal(/[\r\n]/.test(header), false, header);
  assert.match(header, /^attachment;/);
  assert.match(header, /filename="/);
  assert.match(header, /filename\*=UTF-8''/i);
  const star = header.match(/filename\*=UTF-8''([^;\s]+)/i);
  assert.ok(star, header);
  const name = decodeURIComponent(star[1]);
  const ascii = header.match(/filename="([^"]*)"/);
  assert.ok(ascii, header);
  assert.equal(/[^\u0000-\u007f]/.test(ascii[1]), false, ascii[1]);
  assert.equal(/[\\/:*?"<>|]/.test(name), false, name);
  return name;
}

function assertSheetNames(wb) {
  const names = wb.worksheets.map(ws => ws.name);
  assert.equal(names[0], 'Dnevniki');
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, names.length);
  for (const name of names) {
    assert.ok(name.length >= 1 && name.length <= 31, name);
    assert.equal(FORBIDDEN_SHEET.test(name), false, name);
    assert.equal(/^'/.test(name) || /'$/.test(name), false, name);
    assert.notEqual(name.toLowerCase(), 'history');
  }
}

async function loadWorkbook(body) {
  assert.equal(body[0], 0x50);
  assert.equal(body[1], 0x4b);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body);
  return wb;
}

function sectionByHeading(html, heading) {
  const token = '<h2>' + heading + '</h2>';
  const start = html.indexOf(token);
  assert.ok(start >= 0, token);
  const rest = html.slice(start);
  const end = rest.indexOf(PAGE_BREAK);
  assert.ok(end > 0, heading);
  return rest.slice(0, end);
}

test('EVI-01 journal exports separate projects and keep filters', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evi-01-journals-'));
  const secret = 'synthetic-evi-01-secret-1234567890';
  const port = await freePort();
  const email = key => key + '@example.invalid';
  const blankName = '\\/?*[]:';
  const xssName = 'Hiša </h2><script>alert(1)</script>';
  const xssObject = 'Okno <img src=x onerror=alert(1)>';
  const xssActivity = '<script>alert(1)</script>\nDruga vrstica';
  const wireName = '<b>Žica</b>';
  const longA = 'Ž' + 'A'.repeat(40);
  const longB = 'Ž' + 'A'.repeat(39) + 'B';
  const from = Date.parse('2026-06-01T00:00:00+02:00');
  const to = Date.parse('2026-06-30T23:59:59+02:00');
  const period = '2026-06-01_2026-06-30';
  const day = n => Date.parse('2026-06-' + String(n).padStart(2, '0') + 'T12:00:00Z');
  const users = {
    [email('owner')]: {name: 'Owner Test', roles: ['Owner']},
    [email('ceo')]: {name: 'Ceo Test', roles: ['CEO']},
    [email('vodja')]: {name: 'Vodja Ena', roles: ['vodja']},
    [email('ana')]: {name: 'Ana Žagar', roles: ['zaposlen']},
    [email('vodja2')]: {name: 'Vodja Dva', roles: ['vodja']},
    [email('bor')]: {name: 'Bor Horvat', roles: ['zaposlen']},
    [email('books')]: {name: 'Računovodstvo', roles: ['racunovodja']},
    [email('books2')]: {name: 'Knjige', roles: ['računovodja']},
    [email('zaposlen')]: {name: 'Zaposlen Test', roles: ['zaposlen']},
    [email('screen')]: {name: 'Zaslon', roles: ['TV zaslon']}
  };
  const projects = [
    {id: 'hisa', name: 'Hiša Šmarje', objects: [{id: 'streha', name: 'Streha'}, {id: 'fasada', name: 'Fasada'}]},
    {id: 'garaza', name: 'Garaža', objects: [{id: 'vrata', name: 'Vrata'}]},
    {id: 'xss', name: xssName, objects: [{id: 'okno', name: xssObject}]},
    {id: 'blank', name: blankName, objects: []},
    {id: 'long-a', name: longA, objects: []},
    {id: 'long-b', name: longB, objects: []}
  ];
  const teams = [
    {id: 'team-a', name: 'Ekipa A', leaderEmail: email('vodja'), members: [email('vodja'), email('ana')], projectIds: ['hisa', 'xss', 'blank']},
    {id: 'team-b', name: 'Ekipa B', leaderEmail: email('vodja2'), members: [email('vodja2'), email('bor')], projectIds: ['garaza']}
  ];
  const job = (id, projectId, objectId, who, hours, ts, activity, materials) => ({
    id, projectId, objectId, email: email(who), employee: users[email(who)].name, hours, ts, activity, materials
  });
  const jobs = [
    job('j-streha-1', 'hisa', 'streha', 'ana', 5, day(2), 'Montaža & strehe', [{name: 'Vijaki', qty: 6, uom: 'kos'}]),
    job('j-streha-2', 'hisa', 'streha', 'ana', 3, day(2), 'Zaključek strehe', [{name: 'Vijaki', qty: 4, uom: 'kos'}]),
    job('j-fasada', 'hisa', 'fasada', 'ana', 4, day(3), 'Barvanje fasade', [{name: 'Barva', qty: 2.5, uom: 'l', price: 12}]),
    job('j-bor-streha', 'hisa', 'streha', 'bor', 3, day(4), 'Pomoč na strehi', [{name: 'Vijaki', qty: 4, uom: 'kos', price: 0.5}]),
    job('j-vrata-bor', 'garaza', 'vrata', 'bor', 6, day(5), 'Montaža vrat', [{name: 'Kabel', qty: 4, uom: 'm', price: 3}]),
    job('j-vrata-ana', 'garaza', 'vrata', 'ana', 2, day(6), 'Pomoč pri vratih', [{name: 'Kabel', qty: 1, uom: 'm', price: 3}]),
    job('j-xss', 'xss', 'okno', 'ana', 1.5, day(7), xssActivity, [{name: wireName, qty: 2, uom: 'm', price: 1.25}]),
    job('j-blank', 'blank', '', 'ana', 1, day(8), 'Priprava', []),
    job('j-long-a', 'long-a', '', 'ana', 0, day(9), 'Meritev ena', []),
    job('j-long-b', 'long-b', '', 'ana', 0, day(10), 'Meritev dve', []),
    job('j-old', 'hisa', 'streha', 'ana', 5, Date.parse('2026-05-15T12:00:00Z'), 'Staro delo', [{name: 'Vijaki', qty: 100, uom: 'kos', price: 0.5}])
  ];
  fs.writeFileSync(path.join(root, 'users.json'), JSON.stringify(users));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify(projects));
  fs.writeFileSync(path.join(root, 'teams.json'), JSON.stringify(teams));
  fs.writeFileSync(path.join(root, 'jobs.json'), JSON.stringify(jobs));
  fs.writeFileSync(path.join(root, 'materials.json'), JSON.stringify([{name: 'Vijaki', uom: 'kos', price: 0.5, qty: 0}]));
  const child = spawn(process.execPath, ['server/start.cjs'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: root,
      DATA_BACKEND: 'local-json',
      NODE_ENV: 'test',
      JWT_SECRET: secret,
      FINANCE_REQUIRE_2FA: 'false',
      HT_SANDBOX: '',
      DATABASE_URL: '',
      V5_IMPORT_REFERENCE_CATALOG: '',
      GROQ_API_KEY: '',
      OPENAI_API_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  t.after(async () => {
    child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    fs.rmSync(root, {recursive: true, force: true});
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + errors)), 25000);
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('Server running')) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + ' ' + errors)); });
  });

  async function request(who, urlPath) {
    const token = jwt.sign({sub: email(who), scope: 'access'}, secret, {expiresIn: '5m'});
    const res = await fetch('http://127.0.0.1:' + port + urlPath, {headers: {Authorization: 'Bearer ' + token}});
    const body = Buffer.from(await res.arrayBuffer());
    return {status: res.status, headers: res.headers, body, text: body.toString('utf8')};
  }
  function query(params) {
    return '?' + new URLSearchParams(Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)]))).toString();
  }
  const range = {from, to};

  await t.test('Excel overview plus one sheet per project', async () => {
    const result = await request('owner', '/journals/export' + query(range));
    assert.equal(result.status, 200, result.text.slice(0, 300));
    assert.match(result.headers.get('content-type'), /spreadsheetml\.sheet/);
    assert.equal(filenameOf(result), 'Dnevniki_' + period + '.xlsx');
    const wb = await loadWorkbook(result.body);
    assertSheetNames(wb);
    assert.equal(wb.worksheets.length, 7);
    const overview = wb.getWorksheet('Dnevniki');
    assert.equal(overview.getCell('B1').value, 'Obračunski list');
    assert.ok(overview.getImages().length >= 1);
    const rows = sheetRows(overview);
    assert.equal(num(labeled(rows, 'Skupaj ure')[1]), 25.5);
    assert.equal(num(labeled(rows, 'Skupna vrednost materiala')[1]), 54.5);
    assert.deepEqual(peopleHours(rows), {'Ana Žagar': 16.5, 'Bor Horvat': 9});
    const byObject = between(rows, 'Material po objektih/projektih', 'Skupaj material');
    assert.deepEqual(materialsFor(byObject, 'Hiša Šmarje / Streha'), [{name: 'Vijaki', qty: 14, uom: 'kos', value: 7}]);
    assert.deepEqual(materialsFor(byObject, 'Hiša Šmarje / Fasada'), [{name: 'Barva', qty: 2.5, uom: 'l', value: 30}]);
    assert.deepEqual(materialsFor(byObject, 'Garaža / Vrata'), [{name: 'Kabel', qty: 5, uom: 'm', value: 15}]);
    assert.deepEqual(materialsFor(byObject, xssName + ' / ' + xssObject), [{name: wireName, qty: 2, uom: 'm', value: 2.5}]);
    assert.deepEqual(totalMaterials(rows).sort((a, b) => a.name.localeCompare(b.name)), [
      {name: 'Barva', qty: 2.5, uom: 'l', value: 30},
      {name: 'Kabel', qty: 5, uom: 'm', value: 15},
      {name: 'Vijaki', qty: 14, uom: 'kos', value: 7},
      {name: wireName, qty: 2, uom: 'm', value: 2.5}
    ].sort((a, b) => a.name.localeCompare(b.name)));
    const days = dayRows(rows);
    const second = days.rows.filter(row => row[days.cols.Datum] === '2026-06-02');
    assert.equal(second.length, 1);
    assert.equal(num(second[0][days.cols.Ure]), 8);
    assert.match(second[0][days.cols.Aktivnost], /Montaža & strehe/);
    assert.match(second[0][days.cols.Aktivnost], /Zaključek strehe/);
    assert.equal(second[0][days.cols.Projekt], 'Hiša Šmarje / Streha');
    assert.equal(second[0][days.cols.Zaposleni], 'Ana Žagar');
    assert.equal(sheetBlob(overview).includes('Staro delo'), false);
    assert.equal(sheetBlob(overview).includes('100'), false);

    const hisa = wb.getWorksheet('Hiša Šmarje');
    assert.ok(hisa);
    assert.equal(hisa.getCell('B1').value, 'Hiša Šmarje');
    assert.ok(hisa.getImages().length >= 1);
    const hisaRows = sheetRows(hisa);
    assert.equal(num(labeled(hisaRows, 'Skupaj ure')[1]), 15);
    assert.deepEqual(peopleHours(hisaRows), {'Ana Žagar': 12, 'Bor Horvat': 3});
    const hisaObjects = between(hisaRows, 'Material po objektih/projektih', 'Skupaj material');
    assert.deepEqual(materialsFor(hisaObjects, 'Hiša Šmarje / Streha'), [{name: 'Vijaki', qty: 14, uom: 'kos', value: 7}]);
    assert.deepEqual(materialsFor(hisaObjects, 'Hiša Šmarje / Fasada'), [{name: 'Barva', qty: 2.5, uom: 'l', value: 30}]);
    assert.equal(hisaObjects.some(row => row[0] === 'Garaža / Vrata'), false);
    const hisaDays = dayRows(hisaRows);
    assert.equal(hisaDays.rows.filter(row => row[hisaDays.cols.Datum] === '2026-06-02').length, 1);
    assert.equal(num(hisaDays.rows.find(row => row[hisaDays.cols.Datum] === '2026-06-02')[hisaDays.cols.Ure]), 8);
    assert.equal(hisaDays.rows.find(row => row[hisaDays.cols.Datum] === '2026-06-02')[hisaDays.cols.Objekt], 'Streha');
    assert.equal(sheetBlob(hisa).includes('Kabel'), false);

    const blank = wb.getWorksheet('Projekt 1');
    assert.ok(blank, wb.worksheets.map(ws => ws.name).join(', '));
    assert.equal(blank.getCell('B1').value, blankName);
    assert.match(sheetBlob(blank), /Priprava/);
    const xssSheet = wb.worksheets.find(ws => String(ws.getCell('B1').value || '') === xssName);
    assert.ok(xssSheet);
    assert.notEqual(xssSheet.name, 'Hiša Šmarje');
    assert.match(sheetBlob(xssSheet), /<script>alert\(1\)<\/script>/);
    const longSheets = wb.worksheets.filter(ws => String(ws.getCell('B1').value || '').startsWith('ŽA'));
    assert.equal(longSheets.length, 2);
    assert.equal(new Set(longSheets.map(ws => ws.name)).size, 2);
    assert.equal(longSheets.some(ws => ws.name === longA || ws.name === longB), false);
    const ceo = await request('ceo', '/journals/export' + query(range));
    assert.equal(ceo.status, 200, ceo.text.slice(0, 180));
    const ceoBook = await loadWorkbook(ceo.body);
    assert.equal(num(labeled(sheetRows(ceoBook.getWorksheet('Dnevniki')), 'Skupaj ure')[1]), 25.5);
  });

  await t.test('Word groups each project on its own page and escapes text', async () => {
    const result = await request('owner', '/journals/export-word' + query(range));
    assert.equal(result.status, 200, result.text.slice(0, 300));
    assert.match(result.headers.get('content-type'), /application\/msword/);
    assert.equal(filenameOf(result), 'Dnevniki_' + period + '.doc');
    const html = result.text;
    assert.match(html, /<!DOCTYPE html>/);
    assert.match(html, /data:image\/png;base64,/);
    assert.equal(html.split(PAGE_BREAK).length - 1, 6);
    assert.equal(html.includes('<script'), false);
    assert.equal(html.includes('</script>'), false);
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('<b>'), false);
    assert.equal(html.includes('</h2><script'), false);
    assert.match(html, /Montaža &amp; strehe<br>Zaključek strehe/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;<br>Druga vrstica/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /&lt;b&gt;Žica&lt;\/b&gt;/);
    assert.equal(html.includes('Staro delo'), false);
    const hisa = sectionByHeading(html, 'Hiša Šmarje');
    assert.match(hisa, /<th>Skupaj ure<\/th><td style="text-align:right;">15<\/td><td>h<\/td>/);
    assert.match(hisa, /<td>Ana Žagar<\/td><td style="text-align:right;">12<\/td>/);
    assert.match(hisa, /<td>Bor Horvat<\/td><td style="text-align:right;">3<\/td>/);
    assert.match(hisa, /<h3>Hiša Šmarje \/ Streha<\/h3>/);
    assert.match(hisa, /<td>Vijaki<\/td><td style="text-align:right;">14<\/td><td>kos<\/td><td style="text-align:right;">7\.00<\/td>/);
    assert.match(hisa, /<td>Barva<\/td><td style="text-align:right;">2\.5<\/td><td>l<\/td><td style="text-align:right;">30\.00<\/td>/);
    assert.equal(hisa.includes('Kabel'), false);
    assert.equal((hisa.match(/2026-06-02/g) || []).length, 1);
    const xss = sectionByHeading(html, escHtml(xssName));
    assert.match(xss, /<th>Skupaj ure<\/th><td style="text-align:right;">1\.5<\/td>/);
    assert.match(xss, /<td>Ana Žagar<\/td><td style="text-align:right;">1\.5<\/td>/);
    assert.match(xss, /&lt;b&gt;Žica&lt;\/b&gt;/);
    assert.match(sectionByHeading(html, 'Garaža'), /<td>Kabel<\/td><td style="text-align:right;">5<\/td><td>m<\/td><td style="text-align:right;">15\.00<\/td>/);
    assert.match(sectionByHeading(html, escHtml(blankName)), /Priprava/);
    assert.match(html, new RegExp('<h2>' + longA + '</h2>'));
    assert.match(html, new RegExp('<h2>' + longB + '</h2>'));
    const summary = html.split(PAGE_BREAK).at(-1);
    assert.match(summary, /<h2>Skupni povzetek<\/h2>/);
    assert.match(summary, /<th>Skupaj ure<\/th><td style="text-align:right;">25\.5<\/td><td>h<\/td>/);
    assert.match(summary, /<th>Skupaj vrednost materiala<\/th><td style="text-align:right;">54\.50<\/td>/);
    assert.match(summary, /<td>Ana Žagar<\/td><td style="text-align:right;">16\.5<\/td>/);
    assert.match(summary, /<td>Bor Horvat<\/td><td style="text-align:right;">9<\/td>/);
    assert.match(summary, /<h2>Ure po osebah<\/h2>/);
    assert.match(summary, /<h2>Material po objektih\/projektih<\/h2>/);
    assert.match(summary, /<h2>Skupaj material<\/h2>/);
    assert.match(summary, /<td>Vijaki<\/td><td style="text-align:right;">14<\/td><td>kos<\/td><td style="text-align:right;">7\.00<\/td>/);
    assert.match(summary, /<h3>Garaža \/ Vrata<\/h3>/);
    assert.equal(summary.includes('<h2>Hiša Šmarje</h2>'), false);
  });

  await t.test('project and employee filters narrow rows and filenames', async () => {
    const hisaXlsx = await request('owner', '/journals/export' + query({...range, projectId: 'hisa'}));
    const hisaDoc = await request('owner', '/journals/export-word' + query({...range, projectId: 'hisa'}));
    assert.equal(hisaXlsx.status, 200, hisaXlsx.text.slice(0, 200));
    assert.equal(hisaDoc.status, 200, hisaDoc.text.slice(0, 200));
    assert.equal(filenameOf(hisaXlsx), 'Dnevnik_Hiša_Šmarje_' + period + '.xlsx');
    assert.equal(filenameOf(hisaDoc), 'Dnevnik_Hiša_Šmarje_' + period + '.doc');
    const hisaBook = await loadWorkbook(hisaXlsx.body);
    assert.deepEqual(hisaBook.worksheets.map(ws => ws.name), ['Dnevniki', 'Hiša Šmarje']);
    const hisaRows = sheetRows(hisaBook.getWorksheet('Dnevniki'));
    const hisaHeader = hisaRows.find(row => row[0] === 'Datum');
    assert.equal(hisaHeader.includes('Projekt'), false);
    assert.equal(hisaHeader.includes('Zaposleni'), true);
    assert.equal(num(labeled(hisaRows, 'Skupaj ure')[1]), 15);
    assert.equal(hisaDoc.text.split(PAGE_BREAK).length - 1, 1);
    assert.match(sectionByHeading(hisaDoc.text, 'Hiša Šmarje'), /<th>Skupaj ure<\/th><td style="text-align:right;">15<\/td>/);
    assert.equal(hisaDoc.text.includes('Garaža'), false);
    assert.equal(hisaDoc.text.includes('Kabel'), false);

    const anaXlsx = await request('owner', '/journals/export' + query({...range, email: email('ana')}));
    const anaDoc = await request('owner', '/journals/export-word' + query({...range, email: email('ana')}));
    assert.equal(filenameOf(anaXlsx), 'Dnevniki_Ana_Žagar_' + period + '.xlsx');
    assert.equal(filenameOf(anaDoc), 'Dnevniki_Ana_Žagar_' + period + '.doc');
    const anaBook = await loadWorkbook(anaXlsx.body);
    const anaOverview = sheetRows(anaBook.getWorksheet('Dnevniki'));
    const anaHeader = anaOverview.find(row => row[0] === 'Datum');
    assert.equal(anaHeader.includes('Zaposleni'), false);
    assert.equal(anaHeader.includes('Projekt'), true);
    assert.equal(num(labeled(anaOverview, 'Skupaj ure')[1]), 16.5);
    assert.deepEqual(peopleHours(anaOverview), {'Ana Žagar': 16.5});
    assert.equal(sheetBlob(anaBook.getWorksheet('Dnevniki')).includes('Bor Horvat'), false);
    assert.equal(sheetBlob(anaBook.getWorksheet('Dnevniki')).includes('Montaža vrat'), false);
    const anaProjectHeader = sheetRows(anaBook.getWorksheet('Hiša Šmarje')).find(row => row[0] === 'Datum');
    assert.equal(anaProjectHeader.includes('Zaposleni'), false);
    assert.equal(num(labeled(sheetRows(anaBook.getWorksheet('Garaža')), 'Skupaj ure')[1]), 2);
    assert.deepEqual(materialsFor(between(sheetRows(anaBook.getWorksheet('Garaža')), 'Material po objektih/projektih', 'Skupaj material'), 'Garaža / Vrata'), [{name: 'Kabel', qty: 1, uom: 'm', value: 3}]);
    assert.equal(anaDoc.text.includes('Bor Horvat'), false);
    assert.match(sectionByHeading(anaDoc.text, 'Garaža'), /<th>Skupaj ure<\/th><td style="text-align:right;">2<\/td>/);

    const bothXlsx = await request('owner', '/journals/export' + query({...range, projectId: 'hisa', email: email('ana')}));
    const bothDoc = await request('owner', '/journals/export-word' + query({...range, projectId: 'hisa', email: email('ana')}));
    assert.equal(filenameOf(bothXlsx), 'Dnevnik_Hiša_Šmarje_Ana_Žagar_' + period + '.xlsx');
    assert.equal(filenameOf(bothDoc), 'Dnevnik_Hiša_Šmarje_Ana_Žagar_' + period + '.doc');
    const bothBook = await loadWorkbook(bothXlsx.body);
    assert.deepEqual(bothBook.worksheets.map(ws => ws.name), ['Dnevniki', 'Hiša Šmarje']);
    const bothRows = sheetRows(bothBook.getWorksheet('Hiša Šmarje'));
    assert.equal(num(labeled(bothRows, 'Skupaj ure')[1]), 12);
    assert.deepEqual(peopleHours(bothRows), {'Ana Žagar': 12});
    assert.deepEqual(materialsFor(between(bothRows, 'Material po objektih/projektih', 'Skupaj material'), 'Hiša Šmarje / Streha'), [{name: 'Vijaki', qty: 10, uom: 'kos', value: 5}]);
    assert.equal(bothDoc.text.includes('Bor Horvat'), false);
    assert.match(sectionByHeading(bothDoc.text, 'Hiša Šmarje'), /<td>Vijaki<\/td><td style="text-align:right;">10<\/td><td>kos<\/td><td style="text-align:right;">5\.00<\/td>/);
  });

  await t.test('zaposlen and TV are denied and vodja stays inside the team', async () => {
    const worker = await request('zaposlen', '/journals/export' + query(range));
    const workerDoc = await request('zaposlen', '/journals/export-word' + query(range));
    assert.equal(worker.status, 403);
    assert.equal(workerDoc.status, 403);
    assert.deepEqual(JSON.parse(worker.text), {error: 'Ni dovoljenja'});
    assert.deepEqual(JSON.parse(workerDoc.text), {error: 'Ni dovoljenja'});
    assert.equal(worker.text.includes('Montaža'), false);
    const screen = await request('screen', '/journals/export' + query(range));
    const screenDoc = await request('screen', '/journals/export-word' + query(range));
    assert.equal(screen.status, 403);
    assert.equal(screenDoc.status, 403);
    assert.deepEqual(JSON.parse(screen.text), {error: 'TV_READ_ONLY'});
    assert.equal(screen.text.includes('Ana'), false);
    assert.equal(screenDoc.text.includes('Garaža'), false);

    const lead = await request('vodja', '/journals/export' + query(range));
    const leadDoc = await request('vodja', '/journals/export-word' + query(range));
    assert.equal(lead.status, 200, lead.text.slice(0, 200));
    assert.equal(leadDoc.status, 200, leadDoc.text.slice(0, 200));
    const leadBook = await loadWorkbook(lead.body);
    assert.deepEqual(leadBook.worksheets.map(ws => ws.name).filter(name => name === 'Garaža' || name.startsWith('ŽA')), []);
    assert.ok(leadBook.getWorksheet('Hiša Šmarje'));
    assert.ok(leadBook.getWorksheet('Projekt 1'));
    const leadRows = sheetRows(leadBook.getWorksheet('Dnevniki'));
    assert.equal(num(labeled(leadRows, 'Skupaj ure')[1]), 14.5);
    assert.deepEqual(peopleHours(leadRows), {'Ana Žagar': 14.5});
    assert.equal(sheetBlob(leadBook.getWorksheet('Dnevniki')).includes('Bor Horvat'), false);
    assert.equal(sheetBlob(leadBook.getWorksheet('Dnevniki')).includes('Montaža vrat'), false);
    assert.equal(sheetBlob(leadBook.getWorksheet('Dnevniki')).includes('Pomoč pri vratih'), false);
    assert.equal(sheetBlob(leadBook.getWorksheet('Dnevniki')).includes('Pomoč na strehi'), false);
    assert.equal(sheetBlob(leadBook.getWorksheet('Dnevniki')).includes('Staro delo'), false);
    assert.deepEqual(materialsFor(between(leadRows, 'Material po objektih/projektih', 'Skupaj material'), 'Hiša Šmarje / Streha'), [{name: 'Vijaki', qty: 10, uom: 'kos', value: 5}]);
    assert.equal(leadDoc.text.includes('Garaža'), false);
    assert.equal(leadDoc.text.includes('Bor Horvat'), false);
    assert.equal(leadDoc.text.split(PAGE_BREAK).length - 1, 3);
    assert.match(sectionByHeading(leadDoc.text, 'Hiša Šmarje'), /<th>Skupaj ure<\/th><td style="text-align:right;">12<\/td>/);
    assert.equal(leadDoc.text.includes('<script'), false);

    const otherTeam = await request('vodja', '/journals/export' + query({...range, projectId: 'garaza', email: email('bor')}));
    const otherDoc = await request('vodja', '/journals/export-word' + query({...range, projectId: 'garaza'}));
    assert.equal(otherTeam.status, 200, otherTeam.text.slice(0, 200));
    const otherBook = await loadWorkbook(otherTeam.body);
    assert.deepEqual(otherBook.worksheets.map(ws => ws.name), ['Dnevniki']);
    assert.equal(num(labeled(sheetRows(otherBook.getWorksheet('Dnevniki')), 'Skupaj ure')[1]), 0);
    assert.match(otherDoc.text, /Ni dnevnikov za izbrani filter/);
    assert.equal(otherDoc.text.includes('Montaža vrat'), false);
    const ownProject = await request('vodja', '/journals/export' + query({...range, projectId: 'hisa'}));
    const ownRows = sheetRows((await loadWorkbook(ownProject.body)).getWorksheet('Hiša Šmarje'));
    assert.equal(num(labeled(ownRows, 'Skupaj ure')[1]), 12);
    assert.deepEqual(peopleHours(ownRows), {'Ana Žagar': 12});

    const otherLead = await request('vodja2', '/journals/export-word' + query(range));
    assert.equal(otherLead.status, 200, otherLead.text.slice(0, 200));
    assert.match(sectionByHeading(otherLead.text, 'Garaža'), /<th>Skupaj ure<\/th><td style="text-align:right;">6<\/td>/);
    assert.match(otherLead.text, /<td>Bor Horvat<\/td><td style="text-align:right;">6<\/td>/);
    assert.match(otherLead.text, /<td>Kabel<\/td><td style="text-align:right;">4<\/td>/);
    assert.equal(otherLead.text.includes('Ana Žagar'), false);
    assert.equal(otherLead.text.includes('Hiša Šmarje'), false);
    assert.equal(otherLead.text.includes('Pomoč pri vratih'), false);
    assert.equal(otherLead.text.split(PAGE_BREAK).length - 1, 1);

    for (const who of ['books', 'books2']) {
      const allowed = await request(who, '/journals/export' + query(range));
      const allowedDoc = await request(who, '/journals/export-word' + query(range));
      assert.equal(allowed.status, 200, who + ' ' + allowed.text.slice(0, 180));
      assert.equal(allowedDoc.status, 200, who + ' ' + allowedDoc.text.slice(0, 180));
      await loadWorkbook(allowed.body);
      assert.match(allowedDoc.text, /<!DOCTYPE html>/);
    }
  });

  await t.test('empty and inverted ranges stay valid exports', async () => {
    const emptyFrom = Date.parse('2026-01-10T00:00:00+01:00');
    const emptyTo = Date.parse('2026-01-20T23:59:59+01:00');
    const emptyXlsx = await request('owner', '/journals/export' + query({from: emptyFrom, to: emptyTo}));
    const emptyDoc = await request('owner', '/journals/export-word' + query({from: emptyFrom, to: emptyTo}));
    assert.equal(emptyXlsx.status, 200, emptyXlsx.text.slice(0, 200));
    assert.equal(emptyDoc.status, 200, emptyDoc.text.slice(0, 200));
    assert.equal(filenameOf(emptyXlsx), 'Dnevniki_2026-01-10_2026-01-20.xlsx');
    assert.equal(filenameOf(emptyDoc), 'Dnevniki_2026-01-10_2026-01-20.doc');
    const emptyBook = await loadWorkbook(emptyXlsx.body);
    assert.deepEqual(emptyBook.worksheets.map(ws => ws.name), ['Dnevniki']);
    assert.equal(num(labeled(sheetRows(emptyBook.getWorksheet('Dnevniki')), 'Skupaj ure')[1]), 0);
    assert.match(emptyDoc.text, /Ni dnevnikov za izbrani filter/);
    assert.match(emptyDoc.text, /<th>Skupaj ure<\/th><td style="text-align:right;">0<\/td>/);
    assert.equal(emptyDoc.text.includes(PAGE_BREAK), false);
    assert.equal(emptyDoc.text.includes('<script'), false);

    const inverted = await request('owner', '/journals/export' + query({from: emptyTo, to: emptyFrom}));
    const invertedDoc = await request('owner', '/journals/export-word' + query({from: emptyTo, to: emptyFrom}));
    assert.equal(inverted.status, 200, inverted.text.slice(0, 200));
    assert.equal(invertedDoc.status, 200, invertedDoc.text.slice(0, 200));
    assert.equal(filenameOf(inverted), 'Dnevniki_2026-01-20_2026-01-10.xlsx');
    assert.equal(filenameOf(invertedDoc), 'Dnevniki_2026-01-20_2026-01-10.doc');
    assert.deepEqual((await loadWorkbook(inverted.body)).worksheets.map(ws => ws.name), ['Dnevniki']);
    assert.match(invertedDoc.text, /Ni dnevnikov za izbrani filter/);

    const bogus = await request('owner', '/journals/export?from=nope&to=nope');
    const bogusDoc = await request('owner', '/journals/export-word?from=nope&to=nope');
    assert.equal(bogus.status, 200, bogus.text.slice(0, 200));
    assert.equal(bogusDoc.status, 200, bogusDoc.text.slice(0, 200));
    assert.equal(filenameOf(bogus), 'Dnevniki.xlsx');
    assert.equal(filenameOf(bogusDoc), 'Dnevniki.doc');
    assert.equal(num(labeled(sheetRows((await loadWorkbook(bogus.body)).getWorksheet('Dnevniki')), 'Skupaj ure')[1]), 0);
  });
});
