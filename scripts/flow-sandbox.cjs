'use strict';

// Opt-in audit of synthetic records only. Uses neither an existing server nor an existing database.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const sandbox = require('./sandbox-init.cjs');

async function fixture(t, seed = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ops-flow-'));
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const env = {
    PATH: process.env.PATH, NODE_ENV: 'test', PORT: String(port), PUBLIC_URL: origin,
    DATA_BACKEND: 'local-json', DATA_DIR: dir, DATABASE_URL: '', DATABASE_IMPORT_LOCAL: 'false',
    HT_SANDBOX: 'true', HT_SANDBOX_OWNER_NAME: 'Owner', RENDER_SERVICE_NAME: 'local-audit',
    HT_PROD_DB_HOST: 'unused.invalid', HT_PROD_GOOGLE_CLIENT_ID: 'unused.invalid',
    JWT_SECRET: randomBytes(48).toString('hex'), HT_PROD_JWT_SHA256: randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: '', GROQ_API_KEY: '', ONEDRIVE_CLIENT_ID: '', ONEDRIVE_CLIENT_SECRET: '',
    ONEDRIVE_REFRESH_TOKEN: ''
  };
  let server;
  async function stop() {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill('SIGTERM');
      const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
      try { await closed; } finally { clearTimeout(timer); }
    }
  }
  t.after(async () => { await stop(); await fs.rm(dir, { recursive: true, force: true }); });
  const marker = await sandbox.run({ env, dataDir: dir });
  const admin = marker.email;
  const worker = 'worker@example.invalid';
  const write = (name, data) => fs.writeFile(path.join(dir, name + '.json'), JSON.stringify(data));
  await write('users', {
    [admin]: { name: 'Owner', roles: ['Owner'], authVersion: 0 },
    [worker]: { name: 'Test', roles: ['zaposlen'], authVersion: 0 }
  });
  for (const [key,value] of Object.entries(seed)) await write(key, value);
  async function restart() {
    await stop();
    server = spawn(process.execPath, ['server/start.cjs'], {
      cwd: path.resolve(__dirname, '..'), env, stdio: 'ignore', windowsHide: true
    });
    for (let attempt = 0; attempt < 120; attempt++) {
      assert.equal(server.exitCode, null, 'Local sandbox exited before startup');
      const res = await fetch(origin + '/sandbox/version', {
        redirect: 'error', signal: AbortSignal.timeout(1000)
      }).catch(() => null);
      if (!res) { await delay(100); continue; }
      const data = await res.json();
      assert.equal(data.sandbox, true);
      assert.equal(data.storage, 'local-json');
      assert.equal(data.markerCreatedAt, marker.createdAt);
      return;
    }
    throw new Error('Temporary sandbox did not start');
  }
  await restart();
  return { origin, admin, worker, restart, read: async name => JSON.parse(await fs.readFile(path.join(dir, name + '.json'))) };
}

module.exports = { fixture };
