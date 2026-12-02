// In-memory Postgres stand-in for POST /projects/:id/files. Loaded with node -r.
const {PGlite} = require('@electric-sql/pglite');
const db = new PGlite();

class Client {
  async connect() {}
  on() {}
  async end() { try { await db.close(); } catch { /* ignore */ } }
  async query(sql, params) {
    const text = String(sql);
    if (text.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
    if (text.includes('CREATE TABLE') || text.includes('CREATE INDEX')) {
      await db.exec(text);
      return { rows: [] };
    }
    return db.query(text, params);
  }
}

const Module = require('module');
const original = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'pg') return { Client };
  return original.apply(this, arguments);
};
