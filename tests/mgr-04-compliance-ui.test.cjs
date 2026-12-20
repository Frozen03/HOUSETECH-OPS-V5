'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const vm = require('vm');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');
const snap = require('../server/legal/snapshot');

const rootDir = path.resolve(__dirname, '..');
const PAYLOAD = '<img src=x onerror=alert(1)>';
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt;';

function read(file) {
  return fs.readFileSync(path.join(rootDir, file), 'utf8');
}
function mediaBlocks(css, width) {
  const blocks = [];
  const re = new RegExp('@media\\s*\\(\\s*max-width\\s*:\\s*' + width + '\\s*\\)\\s*\\{', 'g');
  let match;
  while ((match = re.exec(css))) {
    let index = match.index + match[0].length;
    let depth = 1;
    const start = index;
    while (index < css.length && depth) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') depth -= 1;
      index += 1;
    }
    blocks.push(css.slice(start, index - 1));
  }
  return blocks.join('\n');
}
function withoutMedia(css) {
  return css.replace(/@media[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
}
function escapeText(value) {
  return String(value).replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
}
function serialize(node) {
  const attrs = Object.entries(node.attrs).map(([name, value]) => ' ' + name + '="' + escapeText(value) + '"').join('');
  const cls = node.className ? ' class="' + escapeText(node.className) + '"' : '';
  return '<' + node.tag + cls + attrs + '>' + node.children.map(serialize).join('') + escapeText(node._text || '') + '</' + node.tag + '>';
}
function matches(node, selector) {
  if (selector.charAt(0) === '.') return String(node.className || '').split(/\s+/).includes(selector.slice(1));
  if (selector.charAt(0) === '[' && selector.charAt(selector.length - 1) === ']') {
    const name = selector.slice(1, -1);
    return !!(node.attrs && Object.prototype.hasOwnProperty.call(node.attrs, name));
  }
  return node.tag === selector;
}
function queryAll(startNodes, selector) {
  const found = [];
  const seen = new Set();
  function visit(node) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (matches(node, selector)) found.push(node);
    for (const child of node.children || []) visit(child);
  }
  for (const node of startNodes || []) visit(node);
  return found;
}
function createNode(tag, nodes) {
  const classes = [];
  const node = {
    tag,
    children: [],
    attrs: {},
    id: '',
    value: '',
    type: '',
    title: '',
    hidden: false,
    open: false,
    disabled: false,
    _text: '',
    listeners: {},
    _onclick: null,
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    removeAttribute(name) { delete this.attrs[name]; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) {
      this.children.length = 0;
      this._text = '';
      for (const child of children) if (child) this.appendChild(child);
    },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    querySelectorAll(selector) { return queryAll(this.children, selector); },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    insertAdjacentHTML() { throw new Error('insertAdjacentHTML is forbidden'); },
    focus() {}
  };
  node.classList = {
    add(...names) { for (const name of names) if (name && !classes.includes(name)) classes.push(name); },
    remove(...names) { for (let i = classes.length - 1; i >= 0; i -= 1) if (names.includes(classes[i])) classes.splice(i, 1); },
    toggle(name, force) {
      const has = classes.includes(name);
      const on = force === undefined ? !has : !!force;
      if (on) this.add(name); else this.remove(name);
      return on;
    },
    contains(name) { return classes.includes(name); }
  };
  Object.defineProperty(node, 'className', {
    get() { return classes.join(' '); },
    set(value) { classes.splice(0, classes.length, ...String(value || '').split(/\s+/).filter(Boolean)); }
  });
  Object.defineProperty(node, 'textContent', {
    get() { return node._text; },
    set(value) { node._text = String(value ?? ''); node.children.length = 0; }
  });
  Object.defineProperty(node, 'innerHTML', {
    get() { return serialize(node); },
    set() { throw new Error('innerHTML assignment is forbidden'); }
  });
  Object.defineProperty(node, 'outerHTML', {
    get() { return serialize(node); },
    set() { throw new Error('outerHTML assignment is forbidden'); }
  });
  Object.defineProperty(node, 'onclick', {
    get() { return node._onclick; },
    set(fn) { node._onclick = fn; }
  });
  Object.defineProperty(node, 'dataset', {
    get() {
      const data = {};
      for (const [name, value] of Object.entries(node.attrs)) {
        if (!name.startsWith('data-')) continue;
        const key = name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        data[key] = value;
      }
      return data;
    }
  });
  nodes.push(node);
  return node;
}
function walk(node, fn) {
  if (!node) return;
  fn(node);
  for (const child of node.children || []) walk(child, fn);
}
function find(node, predicate) {
  const found = [];
  walk(node, item => { if (predicate(item)) found.push(item); });
  return found;
}
function textOf(node) {
  const parts = [];
  walk(node, item => { if (item._text) parts.push(item._text); });
  return parts.join(' ');
}
function hasClass(node, name) {
  return String(node && node.className || '').split(/\s+/).includes(name);
}
function buttonByText(node, text) {
  return find(node, item => item.tag === 'button' && item._text === text)[0];
}
function click(node) {
  for (const fn of (node.listeners && node.listeners.click) || []) fn({target: node, preventDefault() {}});
}
function section(node, name) {
  return find(node, item => item.getAttribute && item.getAttribute('data-section') === name)[0];
}
async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
    await new Promise(resolve => setImmediate(resolve));
  }
}

function bootCompliance() {
  const elements = {};
  const nodes = [];
  const document = {
    getElementById(id) {
      if (!elements[id]) {
        elements[id] = createNode('div', nodes);
        elements[id].id = id;
      }
      return elements[id];
    },
    createElement(tag) { return createNode(tag, nodes); }
  };
  const sandbox = {
    document,
    console,
    URL,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Error,
    calls: [],
    fetch: async url => { throw new Error('unexpected fetch ' + url); }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/manager-compliance.js'), sandbox);
  return {sandbox, api: sandbox.managerCompliance, root: document.getElementById('complianceRoot')};
}

test('Control.html wires Skladnost without removing Manager PRO views', () => {
  const html = read('web/Control.html').replace(/(\.js)\?v=[^"]+/g,'$1');
  const control = read('web/control.js');
  const complianceAt = html.indexOf('src="./manager-compliance.js"');
  const controlAt = html.indexOf('src="./control.js"');
  assert.ok(complianceAt > html.indexOf('src="./manager-admin.js"'));
  assert.ok(complianceAt > html.indexOf('src="./team-admin.js"'));
  const sessionAt = html.indexOf('src="./app-session.js"');
  assert.ok(sessionAt >= 0 && controlAt > sessionAt);
  assert.ok(controlAt > complianceAt);
  assert.match(html, /<script src="\.\/manager-compliance\.js" defer><\/script>/);
  const button = html.match(/<button[^>]*data-view="compliance"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(button, 'missing compliance nav button');
  assert.match(button[0], /fa-solid fa-scale-balanced/);
  assert.match(button[0], /<span>Skladnost<\/span>/);
  assert.match(html, /<section id="view-compliance" class="view"><div id="complianceRoot"><\/div><\/section>/);
  for (const id of ['view-dashboard', 'view-fleet', 'view-projects', 'view-business', 'view-admin', 'tab-admin', 'admUserDialog', 'admUserList', 'adminTeamList', 'adminSub']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  for (const view of ['dashboard', 'fleet', 'projects', 'business', 'users', 'teams', 'compliance']) {
    assert.match(html, new RegExp('data-view="' + view + '"'));
  }
  assert.equal((html.match(/data-view="teams"/g) || []).length, 1);
  assert.match(html, /data-view="users"[^>]*>Uporabniki</);
  assert.match(html, /data-view="teams"[^>]*>Ekipe</);
  assert.match(html, /src="\.\/manager-admin\.js"/);
  assert.match(html, /src="\.\/team-admin\.js"/);
  assert.doesNotMatch(html, /onclick\s*=/);
  assert.match(control, /view==='compliance'/);
  assert.match(control, /window\.managerCompliance\?\.load\?\.\(\)/);
  assert.match(control, /Skladnosti ni mogoče naložiti/);
  assert.doesNotMatch(control, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('compliance controller rejects unsafe source URLs and exports for tests', () => {
  const api = require('../web/manager-compliance.js');
  assert.equal(typeof api.load, 'function');
  assert.equal(typeof api.render, 'function');
  assert.equal(typeof api.safeSourceUrl, 'function');
  const accepted = [
    'https://pisrs.si/pregledPredpisa?id=ZAKO4701',
    'https://example.test/pot',
    'https://example.test/a?b=1&c=2#d'
  ];
  for (const url of accepted) {
    assert.equal(api.safeSourceUrl(url), url);
    assert.equal(new URL(api.safeSourceUrl(url)).protocol, 'https:');
  }
  assert.equal(api.safeSourceUrl(' https://example.test/pot '), 'https://example.test/pot');
  assert.equal(api.safeSourceUrl('HTTPS://example.test/Official'), 'https://example.test/Official');
  const rejected = [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'javascript:https://example.test',
    'http://example.test/a',
    'HTTP://example.test/a',
    'data:text/html,hi',
    'blob:https://example.test/uuid',
    'file:///tmp/a',
    '//example.test/a',
    '/relative',
    'https://user:pass@example.test/a',
    'https://example.test/a b',
    'https://example.test/a\njavascript:alert(1)',
    'https://example.test/"><script>',
    'not a url',
    'https://',
    'https://.',
    'https://example.test\\@evil.test',
    '',
    '   ',
    null,
    undefined,
    12
  ];
  for (const value of rejected) assert.equal(api.safeSourceUrl(value), '', 'accepted ' + JSON.stringify(value));
});

test('compliance source has no HTML injection, write method, or activation control', () => {
  const source = read('web/manager-compliance.js');
  assert.equal(source.includes('innerHTML'), false);
  assert.equal(source.includes('outerHTML'), false);
  assert.equal(source.includes('insertAdjacentHTML'), false);
  assert.equal(source.includes('document.write'), false);
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /new\s+Function\b/);
  assert.doesNotMatch(source, /['"`](?:POST|PUT|PATCH|DELETE)['"`]/);
  assert.doesNotMatch(source, /data-action=['"]activate['"]/);
  assert.doesNotMatch(source, /fetch\(\s*[^)]*sourceUrl/);
  assert.doesNotMatch(source, /fetchJSON\(\s*[^)]*sourceUrl/);
  assert.deepEqual(source.match(/['"`]\/[^'"`]+['"`]/g), ["'/legal/compliance'"]);
  assert.match(source, /document\.createElement/);
  assert.match(source, /textContent/);
  assert.match(source, /replaceChildren/);
  assert.match(source, /appendChild/);
  assert.match(source, /module\.exports/);
});

test('render shows Git governance, pack hash, jurisdictions, pending items, and https links', () => {
  const {api, root, sandbox} = bootCompliance();
  const overview = snap.getComplianceOverview();
  api.render(overview);
  assert.equal(sandbox.calls.length, 0);
  const governance = textOf(section(root, 'governance'));
  assert.match(governance, /izključno prek Git/);
  assert.match(governance, /git_only/);
  assert.match(governance, /Aktivacija v živo je onemogočena/);
  assert.match(governance, /Owner/);
  assert.match(governance, /CEO/);
  assert.match(governance, /2FA/);
  assert.match(governance, /Računovodja ima samo branje/);
  assert.match(governance, /niso nikoli aktivna/);
  assert.equal(find(section(root, 'governance'), item => item.tag === 'button').length, 0);

  const packs = textOf(section(root, 'packs'));
  const approved = overview.rules.filter(rule => rule.status === 'approved').length;
  const sha = find(root, item => hasClass(item, 'compliance-sha'))[0];
  assert.equal(overview.packs.length, 1);
  assert.match(packs, /si-2026\.json/);
  assert.match(packs, /\bSI\b/);
  assert.match(packs, /SI-2026/);
  assert.equal(sha._text, overview.packs[0].sha256);
  assert.match(sha._text, /^[0-9a-f]{64}$/);
  assert.match(packs, new RegExp('Potrjena pravila: ' + approved));
  assert.match(packs, new RegExp('Nepotrjena / v pregledu: ' + (overview.rules.length - approved)));
  assert.equal(buttonByText(root, 'Osveži').getAttribute('data-action'), 'reload');

  const si = find(root, item => item.getAttribute && item.getAttribute('data-code') === 'SI')[0];
  assert.equal(si.getAttribute('data-status'), 'active');
  assert.match(textOf(si), /active · Aktivna/);
  assert.match(textOf(si), /EUR/);
  assert.match(textOf(si), /\bsl\b/);
  assert.match(textOf(si), /si-2026\.json/);
  for (const code of ['AT', 'DE', 'HR', 'IT']) {
    const card = find(root, item => item.getAttribute && item.getAttribute('data-code') === code)[0];
    assert.equal(card.getAttribute('data-status'), 'unsupported');
    assert.match(textOf(card), /unsupported/);
    assert.match(textOf(card), /neaktivn/);
    assert.match(textOf(card), /—/);
  }

  for (const reason of ['draft', '2027', 'foreign', 'vat-exempt-94', 'reduced_5']) {
    const cards = find(root, item => item.getAttribute && item.getAttribute('data-reason') === reason);
    assert.ok(cards.length >= 1, reason);
    for (const card of cards) {
      assert.equal(card.getAttribute('data-active'), 'false');
      assert.match(textOf(card), /neaktivn/);
      assert.match(textOf(card), new RegExp(reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
  assert.match(textOf(section(root, 'pending')), /SI-2027-pending/);
  assert.match(textOf(section(root, 'pending')), /SI-cross-border-draft-2026/);
  assert.match(textOf(section(root, 'pending')), /\bAT\b/);

  for (const id of ['SI-2027-pending', 'SI-small-business-94-2026', 'SI-cross-border-draft-2026']) {
    const card = find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === id)[0];
    assert.equal(card.getAttribute('data-approved'), 'false');
    assert.equal(find(card, item => hasClass(item, 'compliance-badge'))[0]._text, 'Nepotrjeno');
    assert.doesNotMatch(textOf(card), /\baktivn|\bactive\b/i);
  }
  const locked = find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-vat-5-locked-2026')[0];
  assert.equal(find(locked, item => hasClass(item, 'compliance-badge'))[0]._text, 'Potrjeno');
  assert.match(textOf(locked), /Velja od/);
  assert.match(textOf(locked), /Velja do/);

  const links = find(root, item => item.tag === 'a');
  assert.equal(links.length, overview.rules.length);
  for (const link of links) {
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(new URL(link.getAttribute('href')).protocol, 'https:');
    assert.equal(link.getAttribute('href'), api.safeSourceUrl(link._text));
  }
  const labels = find(root, item => item.tag === 'button').map(item => item._text);
  assert.deepEqual(labels, ['Osveži', 'Vsa', 'Potrjena', 'Nepotrjena / v pregledu']);
});

test('status filter and search run on the client', () => {
  const {api, root} = bootCompliance();
  const overview = snap.getComplianceOverview();
  api.render(overview);
  const count = () => find(root, item => hasClass(item, 'compliance-rule')).length;
  const approved = overview.rules.filter(rule => rule.status === 'approved').length;
  assert.equal(count(), overview.rules.length);
  click(buttonByText(root, 'Potrjena'));
  assert.equal(count(), approved);
  assert.equal(find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-small-business-94-2026').length, 0);
  assert.equal(buttonByText(root, 'Potrjena').getAttribute('aria-pressed'), 'true');
  click(buttonByText(root, 'Nepotrjena / v pregledu'));
  assert.equal(count(), overview.rules.length - approved);
  assert.equal(find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-2027-pending').length, 1);
  for (const card of find(root, item => hasClass(item, 'compliance-rule'))) {
    assert.equal(card.getAttribute('data-approved'), 'false');
    assert.equal(find(card, item => hasClass(item, 'compliance-badge'))[0]._text, 'Nepotrjeno');
    assert.doesNotMatch(textOf(card), /\baktivn|\bactive\b/i);
  }
  click(buttonByText(root, 'Vsa'));
  const search = find(root, item => item.tag === 'input')[0];
  search.value = 'vat-rounding';
  for (const fn of search.listeners.input) fn({target: search});
  assert.equal(count(), 1);
  assert.equal(find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-rounding-139-2026').length, 1);
  search.value = 'SI-2027-PENDING';
  for (const fn of search.listeners.input) fn({target: search});
  assert.equal(find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-2027-pending').length, 1);
  search.value = 'enkrat od seštevka';
  for (const fn of search.listeners.input) fn({target: search});
  assert.equal(find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'SI-rounding-139-2026').length, 1);
  click(buttonByText(root, 'Potrjena'));
  search.value = 'SI-2027-pending';
  for (const fn of search.listeners.input) fn({target: search});
  assert.equal(count(), 0);
  assert.match(textOf(section(root, 'rules')), /Ni pravil za izbrani filter/);
});

test('hostile rule text stays text and unsafe source URLs are not anchors', () => {
  const {api, root} = bootCompliance();
  api.render({
    approvalMode: 'git_only',
    liveActivationAllowed: false,
    requires2FA: true,
    accountantReadOnly: true,
    packs: [{file: 'si-2026.json', jurisdiction: 'SI', version: 'SI-2026', sha256: 'ab'.repeat(32), rules: []}],
    jurisdictions: [{code: 'SI', status: 'active', currency: 'EUR', language: 'sl', packs: ['si-2026.json']}],
    pending: [{kind: 'rule', id: PAYLOAD, topic: PAYLOAD, status: 'draft', reason: 'draft'}],
    rules: [
      {id: PAYLOAD, topic: '<script>', status: 'draft', summary: PAYLOAD, sourceUrl: 'javascript:alert(1)', effectiveFrom: '<b>', effectiveTo: '2026-12-31'},
      {id: 'OK-1', topic: 'safe', status: 'approved', summary: 'varno', sourceUrl: 'https://example.test/vir', effectiveFrom: '2026-01-01', effectiveTo: null},
      {id: 'BAD-HTTP', topic: 'safe', status: 'approved', summary: 'http vir', sourceUrl: 'http://example.test/vir', effectiveFrom: null, effectiveTo: null},
      {id: 'BAD-DATA', topic: 'safe', status: 'in-review', summary: 'data vir', sourceUrl: 'data:text/html,x', effectiveFrom: null, effectiveTo: null},
      {id: 'BAD-MALFORMED', topic: 'safe', status: '', summary: 'pokvarjen vir', sourceUrl: 'https://', effectiveFrom: null, effectiveTo: null}
    ]
  });
  const html = root.innerHTML;
  assert.match(html, new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<b>/i);
  assert.doesNotMatch(html, /href="(?:javascript|data|http):/i);
  const hostile = find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === PAYLOAD)[0];
  assert.equal(hostile.getAttribute('data-approved'), 'false');
  assert.equal(find(hostile, item => item.getAttribute && item.getAttribute('data-rule-status') === 'unapproved').length, 1);
  assert.equal(find(hostile, item => item.tag === 'a').length, 0);
  assert.match(textOf(hostile), /javascript:alert\(1\)/);
  assert.doesNotMatch(textOf(hostile), /\baktivn|\bactive\b/i);
  for (const id of ['BAD-HTTP', 'BAD-DATA', 'BAD-MALFORMED']) {
    const card = find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === id)[0];
    assert.equal(find(card, item => item.tag === 'a').length, 0, id);
    if (id !== 'BAD-HTTP') {
      assert.equal(card.getAttribute('data-approved'), 'false');
      assert.equal(find(card, item => hasClass(item, 'compliance-badge'))[0]._text, 'Nepotrjeno');
    }
  }
  const safe = find(root, item => item.getAttribute && item.getAttribute('data-rule-id') === 'OK-1')[0];
  const link = find(safe, item => item.tag === 'a')[0];
  assert.equal(link.getAttribute('href'), 'https://example.test/vir');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  const pending = find(root, item => hasClass(item, 'compliance-pending'))[0];
  assert.match(textOf(pending), /neaktivn/);
  assert.match(pending.innerHTML, new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(pending.innerHTML, /<img/i);
});

test('load reads only GET /legal/compliance and reports errors in Slovenian', async () => {
  const {api, root, sandbox} = bootCompliance();
  const overview = snap.getComplianceOverview();
  sandbox.fetchJSON = async (url, options) => {
    sandbox.calls.push({url, options, via: 'fetchJSON'});
    return overview;
  };
  const loaded = await api.load();
  assert.equal(loaded.approvalMode, 'git_only');
  assert.equal(loaded.liveActivationAllowed, false);
  assert.deepEqual(sandbox.calls, [{url: '/legal/compliance', options: undefined, via: 'fetchJSON'}]);
  assert.match(textOf(root), /git_only/);
  click(buttonByText(root, 'Osveži'));
  await settle();
  assert.equal(sandbox.calls.length, 2);
  assert.equal(sandbox.calls[1].url, '/legal/compliance');
  assert.equal(sandbox.calls[1].options, undefined);

  sandbox.fetchJSON = async () => {
    const error = new Error('AUTH_REQUIRED');
    error.status = 401;
    throw error;
  };
  await assert.rejects(() => api.load(), /Za ogled skladnosti se morate prijaviti/);
  assert.match(textOf(root), /Za ogled skladnosti se morate prijaviti/);
  assert.doesNotMatch(textOf(root), /AUTH_REQUIRED/);

  sandbox.fetchJSON = async () => {
    const error = new Error('Ni dovoljenja');
    error.status = 403;
    throw error;
  };
  await assert.rejects(() => api.load(), /Nimate dovoljenja za ogled skladnosti/);
  assert.match(textOf(root), /Nimate dovoljenja za ogled skladnosti/);

  delete sandbox.fetchJSON;
  sandbox.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(() => api.load(), /Skladnosti ni mogoče naložiti/);
  assert.match(textOf(root), /Skladnosti ni mogoče naložiti/);

  sandbox.fetch = async (url, options) => {
    sandbox.calls.push({url, options, via: 'fetch'});
    return {ok: true, status: 200, json: async () => overview};
  };
  sandbox.calls.length = 0;
  await api.load();
  assert.equal(sandbox.calls.length, 1);
  assert.equal(sandbox.calls[0].url, '/legal/compliance');
  assert.equal(sandbox.calls[0].options.credentials, 'same-origin');
  assert.equal(Object.hasOwn(sandbox.calls[0].options, 'method'), false);
  assert.match(textOf(root), /SI-2026/);
});

test('opening Skladnost loads the panel and toasts a failure', async () => {
  const elements = {};
  const nodes = [];
  function ensure(id, tag) {
    if (!elements[id]) {
      elements[id] = createNode(tag || 'div', nodes);
      elements[id].id = id;
    }
    return elements[id];
  }
  const nav = ensure('sideNav', 'nav');
  for (const view of ['dashboard', 'fleet', 'projects', 'business', 'compliance', 'users', 'teams']) {
    const button = createNode('button', nodes);
    button.setAttribute('data-view', view);
    button.textContent = view === 'dashboard' ? 'Pregled' : view === 'compliance' ? 'Skladnost' : view;
    nav.appendChild(button);
  }
  const admin = ensure('adminSub', 'details');
  const summary = createNode('summary', nodes);
  summary.className = 'nav-btn';
  admin.appendChild(summary);
  nav.appendChild(admin);
  for (const name of ['dashboard', 'fleet', 'projects', 'business', 'compliance', 'admin']) {
    const view = ensure('view-' + name, 'section');
    view.className = name === 'dashboard' ? 'view active' : 'view';
  }
  ensure('complianceRoot', 'div');
  ensure('userBadge', 'div');
  ensure('gate', 'div');
  ensure('gateMessage', 'p');
  ensure('appShell', 'div').className = 'app-shell hidden';
  ensure('managerSidebar', 'aside');
  ensure('financeMenuToggle', 'button');
  ensure('sidebarToggle', 'button').appendChild(createNode('i', nodes));
  ensure('viewTitle', 'h1');
  ensure('logout', 'button');
  ensure('notice', 'p');
  const document = {
    getElementById(id) { return elements[id] || null; },
    createElement(tag) { return createNode(tag, nodes); },
    querySelectorAll(selector) { return queryAll(nodes, selector); },
    addEventListener() {}
  };
  const sandbox = {
    document,
    console,
    localStorage: {getItem() { return null; }, setItem() {}, removeItem() {}},
    confirm() { return false; },
    location: {replace() {}},
    __loads: 0,
    __fail: false,
    __toasts: [],
    __admin: [],
    addEventListener() {}
  };
  sandbox.window = sandbox;
  sandbox.managerCompliance = {
    load() {
      sandbox.__loads += 1;
      if (sandbox.__fail) throw new Error('Skladnosti ni mogoče naložiti.');
      return Promise.resolve({ok: true});
    }
  };
  sandbox.fetchJSON = async url => {
    if (url === '/auth/session') return {roles: ['CEO'], name: 'Direktor', email: 'ceo@example.invalid'};
    return {};
  };
  sandbox.isOwnerOrCeo = () => true;
  sandbox.toast = (message, error) => { sandbox.__toasts.push({message, error: error === true}); };
  sandbox.adminReload = async () => {};
  sandbox.adminShowPage = view => { sandbox.__admin.push(view); };
  vm.createContext(sandbox);
  sandbox.fetch = async url => ({ok:true,status:200,json:()=>sandbox.fetchJSON(url)});
  vm.runInContext(read('web/app-session.js'), sandbox);
  vm.runInContext(read('web/control.js'), sandbox);
  await settle();
  const button = nav.children.find(child => child.getAttribute('data-view') === 'compliance');
  assert.equal(typeof button.onclick, 'function', elements.gateMessage._text);
  button.onclick();
  await settle();
  assert.equal(sandbox.__loads, 1);
  assert.match(elements['view-compliance'].className, /\bactive\b/);
  assert.doesNotMatch(elements['view-dashboard'].className, /\bactive\b/);
  assert.equal(elements.viewTitle._text, 'Skladnost');
  sandbox.__fail = true;
  button.onclick();
  await settle();
  assert.equal(sandbox.__loads, 2);
  assert.deepEqual(sandbox.__toasts.at(-1), {message: 'Skladnosti ni mogoče naložiti.', error: true});
  sandbox.managerCompliance = undefined;
  const before = sandbox.__toasts.length;
  button.onclick();
  await settle();
  assert.equal(sandbox.__toasts.length, before);
  nav.children.find(child => child.getAttribute('data-view') === 'dashboard').onclick();
  assert.match(elements['view-dashboard'].className, /\bactive\b/);
  assert.equal(elements.viewTitle._text, 'Nadzorna plošča');
  nav.children.find(child => child.getAttribute('data-view') === 'teams').onclick();
  await settle();
  assert.match(elements['view-admin'].className, /\bactive\b/);
  assert.deepEqual(sandbox.__admin, ['teams']);
});

test('compliance styles stay inside the viewport in both themes', () => {
  const css = read('web/control.css');
  const desktop = withoutMedia(css);
  const mobile = mediaBlocks(css, '680px');
  for (const token of ['--card', '--panel', '--border', '--text', '--muted', '--primary', '--danger']) {
    assert.match(css, new RegExp('var\\(' + token + '\\)'));
  }
  assert.match(desktop, /#view-compliance[\s\S]*overflow-x:\s*hidden/);
  assert.match(desktop, /#complianceRoot[\s\S]*overflow-x:\s*hidden/);
  assert.match(desktop, /\.compliance-sha[\s\S]*word-break:\s*break-all/);
  assert.match(mobile, /#view-compliance[\s\S]*overflow-x:\s*hidden/);
  assert.match(mobile, /\.compliance-search[\s\S]*width:\s*100%/);
  assert.match(mobile, /max-width:\s*100%/);
});

test('GET /legal/compliance stays read-only for Owner, CEO, and accountant', {timeout: 60000}, async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mgr04-compliance-'));
  const secret = 'synthetic-mgr04-secret-1234567890';
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  fs.writeFileSync(path.join(data, 'users.json'), JSON.stringify({
    'owner@example.invalid': {roles: ['Owner']},
    'ceo@example.invalid': {roles: ['CEO']},
    'books@example.invalid': {roles: ['računovodja']},
    'worker@example.invalid': {roles: ['zaposlen']},
    'tv@example.invalid': {roles: ['TV']},
    'screen@example.invalid': {roles: ['TV zaslon']}
  }));
  const child = spawn(process.execPath, ['server/start.cjs'], {
    cwd: rootDir,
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
  async function call(email) {
    const headers = {};
    if (email) headers.Authorization = 'Bearer ' + token(email);
    const response = await fetch('http://127.0.0.1:' + port + '/legal/compliance', {headers});
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = text; }
    return {status: response.status, data: payload};
  }
  for (const email of ['owner@example.invalid', 'ceo@example.invalid', 'books@example.invalid']) {
    const response = await call(email);
    assert.equal(response.status, 200, email + ' ' + response.status);
    assert.equal(response.data.approvalMode, 'git_only');
    assert.equal(response.data.liveActivationAllowed, false);
    assert.equal(response.data.requires2FA, true);
    assert.equal(response.data.accountantReadOnly, true);
    assert.equal(response.data.endpoints.activate.length, 0);
    assert.equal(response.data.packs[0].sha256, snap.PACK_SHA256);
  }
  assert.equal((await call('')).status, 401);
  for (const email of ['worker@example.invalid', 'tv@example.invalid', 'screen@example.invalid']) {
    const response = await call(email);
    assert.equal(response.status, 403, email + ' ' + response.status);
    assert.notEqual(response.data && response.data.liveActivationAllowed, true);
  }
});
