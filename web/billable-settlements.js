'use strict';
window.HTBillableSettlements = (() => {
  const root = '/finance/billable-settlements';
  const byId = id => document.getElementById(id);
  const number = n => new Intl.NumberFormat('sl-SI', {maximumFractionDigits: 6}).format(n);
  const text = value => String(value ?? '').toLocaleLowerCase('sl-SI');
  const decimal = value => /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.replace(',', '.')) : NaN;
  let previous, api;

  // Retry a lost response with the same idempotency key. A changed selection is a new intent.
  async function createInvoice(id, selection) {
    const key = JSON.stringify([id, selection]);
    if (previous?.key !== key) previous = { key, requestId: api.uid() };
    return api.fetchJSON(root + '/' + encodeURIComponent(id) + '/create-invoice', {
      method: 'POST', timeout: 30000,
      body: { ...selection, confirmed: true, requestId: previous.requestId }
    });
  }

  function init(config) {
    api = config;
    const { esc, money, displayDate } = config;
    const modal = byId('billDialog'), status = byId('billStatus'), error = byId('billError');
    const results = byId('billResults'), search = byId('billSearch'), lines = byId('billLines');
    const confirm = byId('billConfirm'), resume = byId('billResume'), reload = byId('billReload');
    const detail = byId('billDetail'), info = byId('billInfo'), close = byId('billClose');
    let all = [], selected, generation = 0, pending = false;
    const narrow = matchMedia('(max-width: 700px)');
    const label = s => [s.number, s.project || s.title || 'Obračun', s.object].filter(Boolean).join(' · ');
    const period = s => [s.from, s.to].filter(Boolean).map(displayDate).join(' – ');
    const controls = () => {
      resume.hidden = !selected?.draftId;
      confirm.hidden = !selected || !!selected.reason || !selected.rows.some(r => !r.reason && r.remaining > 0);
    };
    function renderList() {
      const match = text(search.value.trim());
      const shown = all.filter(s => text([label(s), s.customer, s.status, period(s)].join(' ')).includes(match));
      results.replaceChildren();
      for (const s of shown) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.billSource = s.id;
        button.setAttribute('aria-pressed', String(s === selected));
        button.innerHTML = '<strong>' + esc(label(s)) + '</strong><span>' +
          esc([s.customer || 'Brez stranke', period(s)].filter(Boolean).join(' · ')) +
          '</span><span>' + esc(s.status) + ' · Preostanek ' + esc(money(s.remaining)) + '</span>';
        button.onclick = () => select(s);
        results.append(button);
      }
      if (!shown.length) results.textContent = match ? 'Ni zadetkov. Spremeni iskanje.' : 'Ni shranjenih obračunov.';
    }
    function select(s) {
      if (s && s === selected) {
        modal.classList.add('has-choice');
        if (narrow.matches) byId('billBack').focus();
        return;
      }
      selected = s;
      error.textContent = '';
      for (const el of results.children) el.setAttribute('aria-pressed', String(el.dataset.billSource === s?.id));
      lines.replaceChildren();
      controls();
      if (!s) {
        info.textContent = 'Izberi obračun na seznamu.';
        modal.classList.remove('has-choice');
        return;
      }
      modal.classList.add('has-choice');
      info.innerHTML = '<h3>' + esc(label(s)) + '</h3><p>' + esc(s.customer || 'Brez stranke') +
        ' · ' + esc(period(s)) + '</p><p>' + esc(s.status) + ' · Preostanek brez DDV <b>' +
        esc(money(s.remaining)) + '</b></p>';
      if (/^osnutek$/i.test(s.status)) {
        info.insertAdjacentHTML('beforeend', '<p>Obračun je še osnutek. Pred prenosom preveri shranjene vrstice in potrdi izbor.</p>');
      }
      if (s.reason || confirm.hidden) {
        info.insertAdjacentHTML('beforeend', '<p>' + esc(s.reason || 'Za prenos ni preostalih postavk.') + '</p>');
      } else {
        info.insertAdjacentHTML('beforeend', '<p>Preveri izbor, količine in enote. Osnutek rezervira izbrane količine. Številko računa dobiš šele ob izdaji.</p>');
      }
      for (const row of s.rows) {
        const disabled = s.reason || row.reason || !(row.remaining > 0);
        const box = document.createElement('div');
        box.className = 'bill-line';
        box.innerHTML = '<label><input type="checkbox" ' + (disabled ? 'disabled' : 'checked') + '> <b>' +
          esc(row.desc) + '</b></label><small>' + esc(row.reason || 'Preostane ' + number(row.remaining) +
          ' od ' + number(row.qty) + ' ' + (row.uom || '') + (row.price == null ? '' : ' · ' + money(row.price) + ' na enoto')) + '</small>';
        if (!disabled) {
          box.insertAdjacentHTML('beforeend', '<label class="field">Na račun<input data-bill-qty inputmode="decimal" value="' +
            esc(String(row.remaining).replace('.', ',')) + '"></label><label class="field">Enota<input data-bill-unit maxlength="24" value="' +
            esc(row.uom) + '" placeholder="Vpiši enoto" ' + (row.uom ? 'readonly' : '') + '></label>');
          box.querySelector('input').onchange = e => {
            for (const input of box.querySelectorAll('.field input')) input.disabled = !e.target.checked;
          };
        }
        lines.append(box);
      }
      detail.scrollTop = 0;
      if (narrow.matches) byId('billBack').focus();
    }
    async function load(id) {
      const current = ++generation;
      all = [];
      select(null);
      results.replaceChildren();
      error.textContent = '';
      status.textContent = 'Nalagam obračune …';
      try {
        const records = await api.fetchJSON(root, { timeout: 15000 });
        if (generation !== current || !modal.open) return;
        all = records;
        status.textContent = '';
        renderList();
        const active = all.find(x => x.id === id);
        if (id && !active) error.textContent = 'Obračuna ni na seznamu. Preveri vrsto in stanje obračuna.';
        if (active || (!narrow.matches && all.length)) select(active || all[0]);
      } catch {
        if (generation === current) status.textContent = 'Seznama ni mogoče prebrati. Preveri povezavo in osveži seznam.';
      }
    }
    async function submit(action) {
      if (pending) return;
      pending = true;
      error.textContent = '';
      status.textContent = 'Odpiram osnutek …';
      for (const el of [close, confirm, resume, reload]) el.disabled = true;
      modal.querySelector('.bill-columns').inert = true;
      try {
        const doc = await action();
        if (!doc?.id || doc.status !== 'Osnutek') throw new Error();
        api.openDraft(doc);
        modal.close();
      } catch (e) {
        status.textContent = '';
        error.textContent = api.errorMessage(e);
      } finally {
        pending = false;
        for (const el of [close, confirm, resume, reload]) el.disabled = false;
        modal.querySelector('.bill-columns').inert = false;
      }
    }
    confirm.onclick = () => {
      const itemIds = [], quantities = Object.create(null), units = Object.create(null);
      for (const [i, el] of Array.from(lines.children).entries()) {
        if (!el.querySelector('input').checked) continue;
        const row = selected.rows[i];
        const quantity = el.querySelector('[data-bill-qty]'), unit = el.querySelector('[data-bill-unit]');
        const value = decimal(quantity.value);
        if (!(value > 0 && value <= row.remaining) || !unit.value.trim()) {
          const field = !unit.value.trim() ? unit : quantity;
          field.focus();
          field.setAttribute('aria-invalid', 'true');
          field.oninput = () => field.removeAttribute('aria-invalid');
          error.textContent = field === unit ? 'Vpiši manjkajočo enoto.' :
            'Vpiši količino nad 0 do ' + number(row.remaining) + ' ' + row.uom + '.';
          return;
        }
        itemIds.push(row.id);
        quantities[row.id] = value;
        units[row.id] = unit.value.trim();
      }
      if (!itemIds.length) { error.textContent = 'Označi vsaj eno postavko.'; return; }
      submit(() => createInvoice(selected.id, { itemIds, quantities, units, revision: selected.revision }));
    };
    search.oninput = renderList;
    close.onclick = () => modal.close();
    modal.oncancel = e => { if (pending) e.preventDefault(); };
    reload.onclick = () => load(selected?.id);
    resume.onclick = () => submit(() => api.fetchJSON('/finance/docs/' + encodeURIComponent(selected.draftId), {timeout: 15000}));
    byId('billBack').onclick = () => {
      modal.classList.remove('has-choice');
      results.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
    };
    return id => {
      if (modal.open || !api.canOpen()) return;
      search.value = '';
      modal.showModal();
      load(id);
    };
  }
  return { init, createInvoice };
})();
