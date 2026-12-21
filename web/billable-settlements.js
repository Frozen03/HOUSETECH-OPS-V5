'use strict';
window.HTBillableSettlements = (() => {
  const root = '/finance/billable-settlements';
  const byId = id => document.getElementById(id);
  const number = n => new Intl.NumberFormat('sl-SI', {maximumFractionDigits: 6}).format(n);
  const text = value => String(value ?? '').toLocaleLowerCase('sl-SI');
  const decimal = value => /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.replace(',', '.')) : NaN;
  const amounts = rows => window.HTFinanceCalc.documentTotals(rows);
  const VAT = row => row.vat == null || row.vat === '' ? 'DDV za pregled' :
    (row.reverseCharge || row.tax?.mode === 'reverse' ? '76.a · ' : 'DDV ') +
    number(row.tax?.underlyingRate ?? row.underlyingRate ?? row.vat) + ' %';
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

  // The invoice keeps the original lines. The customer-facing projection is
  // never assigned back to the editor, to the ledger or to the PUT payload.
  function linked(doc) {
    return doc?.type === 'invoice' && !!doc.sourceSettlementId && !doc.importedOriginal &&
      (!!doc.billingMode || doc.items?.some(row => row?.sourceSettlementRowId));
  }
  function attachmentKey(doc) {
    return doc && JSON.stringify([doc.billingMode, doc.customer?.id, doc.projectId,
      doc.items?.map(r => [r.sourceSettlementRowId,r.desc,r.name,r.description,r.qty,r.uom,r.price,
        r.discount,r.vat,r.taxCategory,r.section,r.reverseCharge,r.advanceDeduction])]);
  }
  function render(doc, original) {
    const panel = byId('billingDisplay');
    panel.hidden = !linked(doc);
    if (panel.hidden) {
      byId('billingRows').replaceChildren();
      return;
    }
    const { esc, money } = api;
    const mode = byId('billingMode');
    const locked = original && original.status !== 'Osnutek';
    mode.value = doc.billingMode || 'selected';
    mode.disabled = !!locked;
    const view = window.HTInvoiceDisplay.project(locked ? doc : {...doc,status:'Osnutek',totals:undefined});
    byId('billingTitle').textContent = 'Prikaz računa · ' + (doc.sourceSettlementNo || 'Iz obračuna');
    const sections = [...new Set(doc.items.filter(r=>r.sourceSettlementRowId).map(r=>r.section).filter(Boolean))];
    byId('billingSource').textContent = [
      sections.length ? 'Izvorni sklopi · ' + sections.join(', ') : '',
      locked ? 'Spodaj je tudi izvorni popis.' : 'Način prikaza ne spremeni izbranih količin. Podrobnosti lahko urediš v popisu.'
    ].filter(Boolean).join(' · ');
    byId('billingWarning').textContent = view.warning || '';
    const rows = window.HTFinanceCalc.dedupeAdvanceLines(view.items).filter(r=>r.type!=='section');
    byId('billingRows').innerHTML = rows.map(r => {
      const cents = window.HTFinanceCalc.lineNetCents(r);
      return '<div class="billing-row"><div>' + esc(r.desc || r.name || 'Postavka') +
        '<small>' + esc([number(r.qty),r.uom,'·',VAT(r)].filter(Boolean).join(' ')) + '</small></div>' +
        '<strong>' + (cents==null?'—':esc(money(cents/100))) + '</strong></div>';
    }).join('');
    byId('billingSupplement').hidden = mode.value !== 'summary';
    const changed = !locked && attachmentKey(original) !== attachmentKey(doc);
    byId('billingAttachmentStatus').textContent = changed ?
      'Pred prenosom priloge shrani spremembe v osnutku.' :
      'Na računu je obvezna zunanja priloga z obračunanimi postavkami.';
    byId('billingAttachment').disabled = !!changed;
  }

  function init(config) {
    api = config;
    const { esc, money, displayDate } = config;
    const modal = byId('billDialog'), status = byId('billStatus'), error = byId('billError');
    const results = byId('billResults'), search = byId('billSearch'), lines = byId('billLines');
    const confirm = byId('billConfirm'), resume = byId('billResume'), reload = byId('billReload');
    const detail = byId('billDetail'), info = byId('billInfo'), close = byId('billClose');
    const mode = byId('billMode'), amount = byId('billAmount');
    let all = [], selected, generation = 0, pending = false;
    const narrow = matchMedia('(max-width: 700px)');
    const label = s => [s.number, s.project || s.title || 'Obračun', s.object].filter(Boolean).join(' · ');
    const period = s => [s.from, s.to].filter(Boolean).map(displayDate).join(' – ');
    const controls = () => {
      resume.hidden = !selected?.draftId;
      confirm.hidden = !selected || !!selected.reason || !selected.rows.some(r => !r.reason && r.remaining > 0);
      byId('billOptions').hidden = confirm.hidden;
    };
    function updateAmount() {
      if (!selected || confirm.hidden) return;
      const items = [];
      for (const [i, el] of Array.from(lines.children).entries()) {
        if (!el.querySelector('input').checked) continue;
        const row = selected.rows[i];
        const qty = decimal(el.querySelector('[data-bill-qty]').value);
        if (!(qty > 0 && qty <= row.remaining)) {
          amount.textContent = 'Preveri izbrane količine pred prenosom.';
          return;
        }
        items.push({...row, qty});
      }
      const totals = amounts(items);
      const vat = items.some(row => row.vat == null || row.vat === '') ?
        'V osnutku preveri manjkajoče stopnje DDV.' :
        totals.vatBreakdown.map(r => number(r.rate)+' % · osnova '+money(r.net)+' · DDV '+money(r.vat)).join('  /  ');
      const sections = [...new Set(items.map(row => row.section).filter(Boolean))];
      amount.innerHTML = '<strong>Na račun brez DDV · '+esc(money(totals.net))+'</strong>' +
        (items.length ? '<small>'+esc(vat)+'</small>' : '') +
        (sections.length ? '<small>Sklopi · '+esc(sections.join(', '))+'</small>' : '');
    }
    function applyMode() {
      const partial = mode.value === 'selected';
      error.textContent = '';
      byId('billModeHint').textContent = {
        all:'Na račun se prenesejo vse razpoložljive količine, vsaka postavka posebej.',
        selected:'Označi delo in material ter po potrebi zmanjšaj količine.',
        summary:'Vse preostale postavke se združijo, če imajo enako davčno obravnavo. Zunanji obračun je obvezna priloga.',
        sections:'Vse preostale postavke se razvrstijo po izvornih sklopih in davčnih skupinah. Brez sklopov ostane razčlenjen popis.'
      }[mode.value];
      for (const [i, box] of Array.from(lines.children).entries()) {
        const qty = box.querySelector('[data-bill-qty]');
        if (!qty) continue;
        const check = box.querySelector('input'), unit = box.querySelector('[data-bill-unit]');
        if (!partial && !check.disabled) {
          check.dataset.choice = String(check.checked);
          qty.dataset.choice = qty.value;
          check.checked = true;
          qty.value = String(selected.rows[i].remaining).replace('.', ',');
        } else if (partial && check.disabled) {
          check.checked = check.dataset.choice === 'true';
          qty.value = qty.dataset.choice;
        }
        check.disabled = !partial;
        qty.readOnly = !partial;
        qty.disabled = unit.disabled = !check.checked;
        qty.removeAttribute('aria-invalid');
      }
      updateAmount();
    }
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
      mode.value = 'selected';
      amount.replaceChildren();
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
          esc(row.desc) + '</b></label><small>' + esc([row.section, VAT(row)].filter(Boolean).join(' · ')) +
          '</small><small>' + esc(row.reason || 'Preostane ' + number(row.remaining) +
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
      applyMode();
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
      submit(() => createInvoice(selected.id, { billingMode:mode.value, itemIds, quantities, units, revision: selected.revision }));
    };
    mode.onchange = applyMode;
    lines.oninput = updateAmount;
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
  return { init, createInvoice, render, linked };
})();
