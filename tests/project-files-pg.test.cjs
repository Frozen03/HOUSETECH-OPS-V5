const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const {spawn} = require('child_process');
const {EventEmitter} = require('events');
const jwt = require('jsonwebtoken');
const thumbs = require('../server/thumbnails');
const sharp = require('sharp');

const repo = path.resolve(__dirname, '..');
const secret = 'synthetic-project-files-pg-secret-123456';
const storedName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$/i;

function stopped(child) {
  return new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', resolve);
  });
}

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

async function raster(width, height, format) {
  const image = sharp({create: {width, height, channels: 3, background: {r: 180, g: 40, b: 40}}});
  return format === 'jpg' ? image.jpeg().toBuffer() : image.png().toBuffer();
}

test('sharp pixel cache stays disabled for the small host', () => {
  const cache = sharp.cache();
  assert.equal(cache.memory.max, 0);
  assert.equal(cache.files.max, 0);
  assert.equal(cache.items.max, 0);
});

test('postgres lock detaches project file uploads and still serializes reads and finance', async t => {
  const storage = require('../server/v5-storage');
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = 'postgres';
  class Response extends EventEmitter {
    constructor() { super(); this.statusCode = 200; this.destroyed = false; }
    end() { this.ended = true; }
    removeHeader() {}
    setHeader() {}
    status(code) { this.statusCode = code; return this; }
    json(body) { this.body = body; this.end(); }
  }
  const heldRes = new Response();
  const readRes = new Response();
  const financeRes = new Response();
  t.after(async () => {
    if (previous === undefined) delete process.env.DATA_BACKEND;
    else process.env.DATA_BACKEND = previous;
    try { heldRes.end(); } catch { /* already ended */ }
    try { readRes.end(); } catch { /* already ended */ }
    try { financeRes.end(); } catch { /* already ended */ }
    await storage.close();
  });

  let heldStarted = false;
  storage.middleware({method: 'POST', path: '/jobs'}, heldRes, () => { heldStarted = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(heldStarted, true);

  const upload = {method: 'POST', path: '/projects/proj1/files'};
  let uploadStarted = false;
  storage.middleware(upload, new Response(), () => { uploadStarted = true; });
  assert.equal(uploadStarted, true);
  assert.equal(upload.v5Detached, true);

  const slashed = {method: 'POST', path: '/projects/proj1/files/'};
  let slashedStarted = false;
  storage.middleware(slashed, new Response(), () => { slashedStarted = true; });
  assert.equal(slashedStarted, true);
  assert.equal(slashed.v5Detached, true);

  const read = {method: 'GET', path: '/projects/proj1/files'};
  let readStarted = false;
  storage.middleware(read, readRes, () => { readStarted = true; });
  assert.equal(readStarted, false);
  assert.equal(read.v5Detached, undefined);

  const finance = {method: 'POST', path: '/finance/invoices'};
  let financeStarted = false;
  storage.middleware(finance, financeRes, () => { financeStarted = true; });
  assert.equal(financeStarted, false);
  assert.equal(finance.v5Detached, undefined);

  const removed = {method: 'DELETE', path: '/projects/proj1/files/file-1'};
  let removedStarted = false;
  const removedRes = new Response();
  storage.middleware(removed, removedRes, () => { removedStarted = true; });
  assert.equal(removedStarted, false);
  assert.equal(removed.v5Detached, undefined);

  heldRes.end('ok');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(readStarted, true);
  assert.equal(financeStarted, false);
  assert.equal(removedStarted, false);
  readRes.end('ok');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(financeStarted, true);
  assert.equal(removedStarted, false);
  financeRes.end('ok');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(removedStarted, true);
  removedRes.end('ok');
  await new Promise(resolve => setImmediate(resolve));
});

test('project file uploads survive local-json and postgres for Owner and Vodja', async t => {
  const png = await raster(80, 40, 'png');
  const jpg = await raster(800, 200, 'jpg');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const samples = [
    {name: 'doc.pdf', bytes: pdf, type: 'application/pdf', folder: 'Dokumenti', thumb: false},
    {name: 'foto.jpg', bytes: jpg, type: 'image/jpeg', folder: 'Fotografije', thumb: true},
    {name: 'foto.png', bytes: png, type: 'image/png', folder: 'Fotografije', thumb: true}
  ];
  for (const backend of ['local-json', 'postgres']) {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-project-files-'));
    const port = await freePort();
    fs.writeFileSync(path.join(data, 'users.json'), JSON.stringify({
      'owner@example.invalid': {name: 'Owner', roles: ['Owner']},
      'vodja@example.invalid': {name: 'Vodja', roles: ['vodja']}
    }));
    fs.writeFileSync(path.join(data, 'teams.json'), JSON.stringify([{
      id: 't1', name: 'A', leaderEmail: 'vodja@example.invalid', members: ['vodja@example.invalid'], projectIds: ['proj1']
    }]));
    fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{id: 'proj1', name: 'Hiša', locked: false, files: []}]));
    fs.writeFileSync(path.join(data, 'jobs.json'), '[]');
    const args = backend === 'postgres' ? ['-r', path.join(__dirname, 'project-files-pg-preload.cjs'), 'server/start.cjs'] : ['server/start.cjs'];
    const child = spawn(process.execPath, args, {
      cwd: repo,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: data,
        DATA_BACKEND: backend,
        NODE_ENV: 'test',
        JWT_SECRET: secret,
        FINANCE_REQUIRE_2FA: 'false',
        HT_SANDBOX: '',
        ONEDRIVE_CLIENT_ID: '',
        ONEDRIVE_CLIENT_SECRET: '',
        ONEDRIVE_DRIVE_ID: '',
        ONEDRIVE_REFRESH_TOKEN: '',
        DATABASE_URL: backend === 'postgres' ? 'postgresql://synthetic-only' : '',
        DATABASE_IMPORT_LOCAL: backend === 'postgres' ? 'true' : ''
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    t.after(async () => {
      child.kill();
      await stopped(child);
      fs.rmSync(data, {recursive: true, force: true});
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(backend + ' startup timeout: ' + errors)), 30000);
      child.stdout.on('data', chunk => {
        if (String(chunk).includes('Server running')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(Error(backend + ' exited ' + code + ' ' + errors)); });
    });

    function token(email) {
      return jwt.sign({sub: email, scope: 'access', ver: 0}, secret, {expiresIn: '5m', algorithm: 'HS256'});
    }
    async function send(email, urlPath, options = {}) {
      const res = await fetch('http://127.0.0.1:' + port + urlPath, {
        ...options,
        headers: {Authorization: 'Bearer ' + token(email), ...(options.headers || {})}
      });
      const body = Buffer.from(await res.arrayBuffer());
      let json = null;
      if (body.length) { try { json = JSON.parse(body.toString('utf8')); } catch { json = null; } }
      return {status: res.status, json, text: body.toString('utf8')};
    }
    async function upload(email, file) {
      const form = new FormData();
      form.append('file', new File([file.bytes], file.name, {type: file.type}));
      return send(email, '/projects/proj1/files', {method: 'POST', body: form});
    }

    const seen = [];
    for (const email of ['owner@example.invalid', 'vodja@example.invalid']) {
      for (const file of samples) {
        const saved = await upload(email, file);
        assert.equal(saved.status, 201, backend + ' ' + email + ' ' + file.name + ' ' + saved.text.slice(0, 300));
        assert.equal(Array.isArray(saved.json), true);
        assert.equal(saved.json.length, 1);
        const item = saved.json[0];
        assert.equal(item.originalName, file.name);
        assert.equal(item.folder, file.folder);
        assert.equal(item.by, email);
        assert.equal(item.type, file.type);
        assert.equal(item.url, '/uploads/projects/proj1/' + item.filename);
        assert.match(item.filename, storedName);
        assert.equal(fs.existsSync(path.join(data, 'uploads', 'projects', 'proj1', item.filename)), true);
        if (file.thumb) {
          assert.match(item.thumb, thumbs.THUMB_NAME_RE);
          assert.equal(fs.existsSync(path.join(data, 'uploads-thumbs', item.thumb)), true);
        } else {
          assert.equal(Object.hasOwn(item, 'thumb'), false);
        }
        seen.push(item);
        assert.equal(child.exitCode, null, backend + ' crashed after ' + file.name + '\n' + errors);
      }
    }

    const listed = await send('owner@example.invalid', '/projects/proj1/files');
    assert.equal(listed.status, 200, listed.text.slice(0, 300));
    assert.equal(listed.json.length, seen.length);
    for (const item of seen) {
      const row = listed.json.find(file => file.id === item.id);
      assert.equal(row.folder, item.folder);
      assert.equal(row.originalName, item.originalName);
      assert.equal(row.thumb, item.thumb);
    }
    const disk = JSON.parse(fs.readFileSync(path.join(data, 'projects.json'), 'utf8')).find(project => project.id === 'proj1');
    assert.equal(disk.files.length, seen.length);
    assert.equal(disk.files.some(file => Object.prototype.hasOwnProperty.call(file, 'folder')), false);
    for (const item of seen) {
      const row = disk.files.find(file => file.id === item.id);
      assert.equal(row.originalName, item.originalName);
      assert.equal(row.url, item.url);
      assert.equal(row.thumb, item.thumb);
    }
    const health = await send('owner@example.invalid', '/health');
    assert.equal(health.status, 200, health.text.slice(0, 180));
    assert.equal(health.json.ok, true);
    assert.equal(child.exitCode, null);
    assert.equal(errors.includes('Zapis v bazo brez konteksta'), false, errors);
    assert.equal(errors.includes('UnhandledPromiseRejection'), false, errors);
    assert.equal(/POST \/projects\/:id\/files error/.test(errors), false, errors);
    child.kill();
    await stopped(child);
  }
});
