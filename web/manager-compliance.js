'use strict';

// Read-only Manager PRO compliance panel.
// Rule approval stays in Git (Owner/CEO with 2FA). This file never activates a rule
// and never requests a source URL.

(function (root) {
  const COMPLIANCE_URL = '/legal/compliance';

  function safeSourceUrl(url) {
    if (typeof url !== 'string') return '';
    const value = url.trim();
    if (!value || value.length > 2048) return '';
    if (!/^https:\/\//i.test(value)) return '';
    if (/[\u0000-\u001F\u007F\s<>"'`\\]/.test(value)) return '';
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      return '';
    }
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    if (!parsed.hostname || parsed.hostname === '.') return '';
    const href = parsed.href;
    if (typeof href !== 'string' || href.slice(0, 8).toLowerCase() !== 'https://') return '';
    return href;
  }

  function complianceHost() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
    return document.getElementById('complianceRoot');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text) {
    const node = el('button', className, text);
    node.type = 'button';
    node.setAttribute('type', 'button');
    return node;
  }

  function appendAll(parent, children) {
    for (let i = 0; i < children.length; i++) parent.appendChild(children[i]);
    return parent;
  }

  function kv(parent, label, value) {
    const row = el('div', 'compliance-kv');
    row.appendChild(el('span', 'compliance-k', label));
    const shown = value == null || value === '' ? '—' : String(value);
    row.appendChild(el('span', 'compliance-v', shown));
    parent.appendChild(row);
    return row;
  }

  function slovenianError(error) {
    const status = error && typeof error.status === 'number' ? error.status : 0;
    if (status === 401) return 'Za ogled skladnosti se morate prijaviti.';
    if (status === 403) return 'Nimate dovoljenja za ogled skladnosti.';
    return 'Skladnosti ni mogoče naložiti.';
  }

  function reader() {
    if (typeof fetchJSON === 'function') return fetchJSON;
    if (root && typeof root.fetchJSON === 'function') return root.fetchJSON;
    return null;
  }

  async function readCompliance() {
    const read = reader();
    if (read) return read(COMPLIANCE_URL);
    if (typeof fetch !== 'function') {
      const missing = new Error('Skladnosti ni mogoče naložiti.');
      missing.status = 0;
      throw missing;
    }
    const response = await fetch(COMPLIANCE_URL, {credentials: 'same-origin', cache: 'no-store'});
    if (!response || response.ok !== true) {
      const failed = new Error('Skladnosti ni mogoče naložiti.');
      failed.status = response && typeof response.status === 'number' ? response.status : 0;
      throw failed;
    }
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  function governanceBanner(data) {
    const banner = el('section', 'compliance-panel compliance-banner');
    banner.setAttribute('data-section', 'governance');
    banner.appendChild(el('h2', null, 'Upravljanje potrditve'));
    if (data.approvalMode === 'git_only') {
      banner.appendChild(el('p', null, 'Potrditev pravil je izključno prek Git (način git_only). V tem pogledu ni gumba za potrditev.'));
    } else {
      banner.appendChild(el('p', null, 'Potrditev v tem pogledu ni na voljo. Način v posnetku: ' + String(data.approvalMode || 'neznan') + '.'));
    }
    if (data.liveActivationAllowed === false) {
      banner.appendChild(el('p', null, 'Aktivacija v živo je onemogočena.'));
    } else {
      banner.appendChild(el('p', null, 'Vključitev pravil v živo v tem pogledu ni na voljo.'));
    }
    banner.appendChild(el('p', null, data.requires2FA === true
      ? 'Pravila potrjuje izključno Owner ali CEO z dvostopenjsko prijavo (2FA).'
      : 'Pravila potrjuje izključno Owner ali CEO.'));
    banner.appendChild(el('p', null, data.accountantReadOnly === true
      ? 'Računovodja ima samo branje.'
      : 'Računovodja v tem pogledu nima pravice do sprememb.'));
    banner.appendChild(el('p', null, 'Nepotrjena in čakajoča pravila niso nikoli aktivna.'));
    return banner;
  }

  function packCard(pack) {
    const card = el('article', 'compliance-pack');
    const rules = Array.isArray(pack.rules) ? pack.rules : [];
    let approved = 0;
    for (let i = 0; i < rules.length; i++) if (rules[i] && rules[i].status === 'approved') approved += 1;
    kv(card, 'Datoteka', pack.file || '—');
    kv(card, 'Jurisdikcija', pack.jurisdiction || '—');
    kv(card, 'Verzija', pack.version || '—');
    card.appendChild(el('span', 'compliance-k', 'SHA-256'));
    card.appendChild(el('code', 'compliance-sha', pack.sha256 || '—'));
    card.appendChild(el('p', 'compliance-count', 'Potrjena pravila: ' + approved));
    card.appendChild(el('p', 'compliance-count', 'Nepotrjena / v pregledu: ' + (rules.length - approved)));
    return card;
  }

  function packsSection(data) {
    const section = el('section', 'compliance-panel compliance-packs');
    section.setAttribute('data-section', 'packs');
    const head = el('div', 'compliance-head');
    head.appendChild(el('h2', null, 'Paketi pravil in verzije'));
    const refresh = button('btn compliance-refresh', 'Osveži');
    refresh.setAttribute('data-action', 'reload');
    refresh.addEventListener('click', () => {
      const pending = load();
      if (pending && typeof pending.then === 'function') pending.then(() => {}, () => {});
    });
    head.appendChild(refresh);
    section.appendChild(head);
    section.appendChild(el('p', 'compliance-note', 'Prikaz je samo za branje. Osveži znova prebere pregled skladnosti.'));
    const packs = Array.isArray(data.packs) ? data.packs : [];
    if (!packs.length) {
      section.appendChild(el('p', 'compliance-empty', 'Ni paketov pravil.'));
      return section;
    }
    const grid = el('div', 'compliance-grid');
    for (let i = 0; i < packs.length; i++) grid.appendChild(packCard(packs[i] || {}));
    section.appendChild(grid);
    const release=data.release;
    if (release) {
      section.appendChild(el('h3',null,'Odločitvena tabela '+release.version));
      section.appendChild(el('code','compliance-sha',release.sha256));
      section.appendChild(el('p',release.matchesPin?'compliance-note':'compliance-error',release.matchesPin
        ? 'Različica se ujema z zapisom v Git. Potrditev računovodje se vodi ločeno.'
        : 'Različica je spremenjena. Izdaja je blokirana do pregleda sprememb v Git.'));
      if (release.changes) {
        section.appendChild(el('h3', null, 'Spremembe glede na '+release.changes.base));
        for (const [label,keys] of [['Dodano',release.changes.added],['Spremenjeno',release.changes.changed],['Odstranjeno',release.changes.removed]]) {
          if (Array.isArray(keys)&&keys.length) kv(section,label,keys.join(', '));
        }
      }
    }
    return section;
  }

  function jurisdictionStatus(status) {
    if (status === 'active') return 'active · Aktivna';
    if (status === 'unsupported') return 'unsupported · Nepodprta · neaktivna';
    return String(status || 'pending') + ' · neaktivna';
  }

  function jurisdictionCard(item) {
    const card = el('article', 'compliance-jurisdiction');
    card.setAttribute('data-code', item.code || '');
    card.setAttribute('data-status', item.status || '');
    kv(card, 'Koda', item.code || '—');
    kv(card, 'Status', jurisdictionStatus(item.status));
    kv(card, 'Valuta', item.currency || '—');
    kv(card, 'Jezik', item.language || '—');
    const packs = Array.isArray(item.packs) ? item.packs.filter(name => typeof name === 'string') : [];
    kv(card, 'Paketi', packs.length ? packs.join(', ') : '—');
    return card;
  }

  function jurisdictionsSection(data) {
    const section = el('section', 'compliance-panel compliance-jurisdictions');
    section.setAttribute('data-section', 'jurisdictions');
    section.appendChild(el('h2', null, 'Jurisdikcije'));
    const items = Array.isArray(data.jurisdictions) ? data.jurisdictions : [];
    if (!items.length) {
      section.appendChild(el('p', 'compliance-empty', 'Ni jurisdikcij.'));
      return section;
    }
    const grid = el('div', 'compliance-grid');
    for (let i = 0; i < items.length; i++) grid.appendChild(jurisdictionCard(items[i] || {}));
    section.appendChild(grid);
    return section;
  }

  function pendingCard(item) {
    const card = el('article', 'compliance-pending');
    card.setAttribute('data-kind', item.kind || '');
    card.setAttribute('data-reason', item.reason || '');
    card.setAttribute('data-active', 'false');
    card.appendChild(el('span', 'pill bad compliance-inactive', 'neaktivna'));
    kv(card, 'Vrsta', item.kind || '—');
    kv(card, 'ID', item.id || '—');
    kv(card, 'Koda', item.code || '—');
    kv(card, 'Tema', item.topic || '—');
    kv(card, 'Status', item.status || '—');
    kv(card, 'Razlog', item.reason || '—');
    return card;
  }

  function pendingSection(data) {
    const section = el('section', 'compliance-panel compliance-pending-list');
    section.setAttribute('data-section', 'pending');
    section.appendChild(el('h2', null, 'Čakajoča in nepotrjena pravila / spremembe'));
    section.appendChild(el('p', 'compliance-note', 'Spodnje postavke so neaktivne. Osnutek (draft), leto 2027 in tuja jurisdikcija (foreign) ostanejo neaktivni.'));
    const items = Array.isArray(data.pending) ? data.pending : [];
    if (!items.length) {
      section.appendChild(el('p', 'compliance-empty', 'Ni čakajočih ali nepotrjenih sprememb.'));
      return section;
    }
    const grid = el('div', 'compliance-grid');
    for (let i = 0; i < items.length; i++) grid.appendChild(pendingCard(items[i] || {}));
    section.appendChild(grid);
    return section;
  }

  function statusBadge(status) {
    const approved = status === 'approved';
    const badge = el('span', approved ? 'pill ok compliance-badge' : 'pill warn compliance-badge');
    badge.textContent = approved ? 'Potrjeno' : 'Nepotrjeno';
    badge.setAttribute('data-rule-status', approved ? 'approved' : 'unapproved');
    return badge;
  }

  function sourceLine(url) {
    const line = el('p', 'compliance-source');
    line.appendChild(el('span', 'compliance-k', 'Uradni vir: '));
    const safe = safeSourceUrl(url);
    if (safe) {
      const link = el('a', 'compliance-link', String(url).trim());
      link.setAttribute('href', safe);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      line.appendChild(link);
      return line;
    }
    if (typeof url === 'string' && url.trim()) line.appendChild(el('span', 'compliance-source-text', url));
    else line.appendChild(el('span', 'compliance-source-text', 'ni naveden'));
    return line;
  }

  function ruleCard(rule) {
    const approved = !!(rule && rule.status === 'approved');
    const card = el('article', 'compliance-rule');
    card.setAttribute('data-rule-id', rule && rule.id ? String(rule.id) : '');
    card.setAttribute('data-approved', approved ? 'true' : 'false');
    const head = el('div', 'compliance-rule-head');
    head.appendChild(el('h3', 'compliance-rule-id', rule && rule.id ? String(rule.id) : '—'));
    head.appendChild(statusBadge(rule && rule.status));
    card.appendChild(head);
    kv(card, 'Tema', rule && rule.topic ? String(rule.topic) : '—');
    if(rule?.article)kv(card, 'Vir', rule.article);
    if(rule?.verifiedOn)kv(card, 'Preverjeno', rule.verifiedOn);
    kv(card, 'Velja od', rule && rule.effectiveFrom ? String(rule.effectiveFrom) : '—');
    kv(card, 'Velja do', rule && rule.effectiveTo ? String(rule.effectiveTo) : '—');
    card.appendChild(el('p', 'compliance-summary', rule && rule.summary ? String(rule.summary) : '—'));
    card.appendChild(sourceLine(rule && rule.sourceUrl));
    return card;
  }

  function matchesRule(rule, filter, query) {
    const approved = !!(rule && rule.status === 'approved');
    if (filter === 'approved' && !approved) return false;
    if (filter === 'unapproved' && approved) return false;
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return true;
    const haystack = [rule && rule.id, rule && rule.topic, rule && rule.article, rule && rule.summary].join('\n').toLowerCase();
    return haystack.indexOf(needle) !== -1;
  }

  function rulesSection(data) {
    const section = el('section', 'compliance-panel compliance-rules');
    section.setAttribute('data-section', 'rules');
    section.appendChild(el('h2', null, 'Register pravil in uradnih virov'));
    const toolbar = el('div', 'compliance-toolbar');
    const filters = el('div', 'compliance-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filter statusa');
    const choices = [
      {id: 'all', label: 'Vsa'},
      {id: 'approved', label: 'Potrjena'},
      {id: 'unapproved', label: 'Nepotrjena / v pregledu'}
    ];
    const buttons = [];
    let filter = 'all';
    let query = '';
    const list = el('div', 'compliance-rule-list');
    const rules = Array.isArray(data.rules) ? data.rules : [];

    function paint() {
      const shown = [];
      for (let i = 0; i < rules.length; i++) if (matchesRule(rules[i], filter, query)) shown.push(rules[i]);
      list.replaceChildren();
      if (!shown.length) {
        list.appendChild(el('p', 'compliance-empty', 'Ni pravil za izbrani filter.'));
        return;
      }
      for (let i = 0; i < shown.length; i++) list.appendChild(ruleCard(shown[i]));
    }

    function select(next, activeButton) {
      filter = next;
      for (let i = 0; i < buttons.length; i++) {
        const on = buttons[i] === activeButton;
        buttons[i].classList.toggle('is-active', on);
        buttons[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      paint();
    }

    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i];
      const control = button('btn compliance-filter' + (choice.id === 'all' ? ' is-active' : ''), choice.label);
      control.setAttribute('data-filter', choice.id);
      control.setAttribute('aria-pressed', choice.id === 'all' ? 'true' : 'false');
      control.addEventListener('click', () => select(choice.id, control));
      buttons.push(control);
      filters.appendChild(control);
    }
    const search = el('input', 'compliance-search');
    search.type = 'search';
    search.setAttribute('type', 'search');
    search.setAttribute('placeholder', 'ID, tema ali povzetek');
    search.setAttribute('aria-label', 'Iskanje pravil po ID, temi ali povzetku');
    search.addEventListener('input', () => {
      query = String(search.value || '');
      paint();
    });
    toolbar.appendChild(filters);
    toolbar.appendChild(search);
    section.appendChild(toolbar);
    section.appendChild(list);
    paint();
    return section;
  }

  function render(data) {
    const host = complianceHost();
    if (!host) return;
    host.replaceChildren();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      const alert = el('p', 'compliance-error', 'Skladnosti ni mogoče prikazati.');
      alert.setAttribute('role', 'alert');
      host.appendChild(alert);
      return;
    }
    appendAll(host, [
      governanceBanner(data),
      packsSection(data),
      jurisdictionsSection(data),
      pendingSection(data),
      rulesSection(data)
    ]);
  }

  async function load() {
    const host = complianceHost();
    if (host) host.replaceChildren(el('p', 'compliance-loading', 'Nalaganje skladnosti …'));
    try {
      const data = await readCompliance();
      render(data);
      return data;
    } catch (error) {
      const message = slovenianError(error);
      if (host) {
        const alert = el('p', 'compliance-error', message);
        alert.setAttribute('role', 'alert');
        host.replaceChildren(alert);
      }
      const wrapped = new Error(message);
      if (error && typeof error.status === 'number') wrapped.status = error.status;
      throw wrapped;
    }
  }

  const api = {load, render, safeSourceUrl};
  root.managerCompliance = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
