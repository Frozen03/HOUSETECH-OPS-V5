'use strict';
// Only session reads may be retried. Never replay a save, logout or 2FA verification.
window.HTSession = (() => {
  const lifecycle = () => typeof AbortController==='function' ? new AbortController() : null;
  let requests=lifecycle();
  function end({renew=false}={}){
    requests?.abort();
    window.dispatchEvent?.(new Event('ht-session-end'));
    if(renew)requests=lifecycle();
  }
  const local = key => localStorage.getItem(key) || '';
  const email = user => String(user?.email || '').trim().toLowerCase();
  function record(raw) {
    try { return JSON.parse(raw); } catch { return null; }
  }
  function scope(user) {
    if (!email(user)) throw new Error('Manjka potrjena seja.');
    return encodeURIComponent(JSON.stringify([user.tenantId ?? user.companyId ?? '', email(user)]));
  }
  function identity(raw) {
    const user = record(raw);
    return email(user) ? JSON.stringify([scope(user), user.roles, !!user.tvOnly]) : '';
  }
  function subject(token) {
    try {
      const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return email({email: record(atob(payload))?.sub});
    } catch { return ''; }
  }
  async function read(url, headers = {}, signal=requests?.signal) {
    const get = () => fetch(url, {method:'GET', headers, credentials:'include', cache:'no-store',signal});
    let res = await get();
    if (res.status === 503) {
      await res.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 600));
      res = await get();
    }
    if (res.status === 503) throw Object.assign(new Error('Strežnik trenutno ni dosegljiv.'), {status:503});
    return res;
  }
  async function restore() {
    const token = local('jwt');
    const before = identity(local('me'));
    let res = await read('/auth/session');
    if (res.status === 401 && token && token === local('jwt')) {
      res = await read('/auth/session', {Authorization:'Bearer ' + token});
    }
    if (!res.ok) throw Object.assign(new Error('Prijavi se znova.'), {status:res.status});
    const user = await res.json();
    if (!email(user) || token !== local('jwt') || before !== identity(local('me'))) {
      throw new Error('Seja se je spremenila. Osveži stran.');
    }
    // The server identifies the user. Local credentials may belong to a previous tab.
    const stored=record(local('me'));
    const changed=email(stored)&&scope(stored)!==scope(user);
    if(changed)localStorage.removeItem('pendingNfcMaterialIds');
    if (token && (changed||subject(token) !== email(user))) localStorage.removeItem('jwt');
    if (local('finance_token') && (changed||subject(local('finance_token')) !== email(user))) localStorage.removeItem('finance_token');
    localStorage.setItem('me', JSON.stringify(user));
    localStorage.removeItem('ht_docflow_preview_v1');
    return user;
  }
  function watch({preview=false} = {}) {
    let pending = false;
    function refresh() {
      if (pending) return;
      pending = true;
      document.documentElement.style.visibility = 'hidden';
      end();
      if (preview) location.replace('/Finance.html');
      else location.reload();
    }
    window.addEventListener('storage', e => {
      if (e.key === null || (e.key === 'jwt' && e.oldValue !== e.newValue) ||
          (e.key === 'me' && identity(e.oldValue) !== identity(e.newValue)) ||
          (e.key === 'finance_token' && e.oldValue && !e.newValue)) refresh();
    });
    window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
  }
  function unavailable() {
    const panel = document.createElement('main');
    panel.className = 'gate';
    const box = document.createElement('div');
    box.className = 'gate-card';
    const message = document.createElement('p');
    message.setAttribute('role','alert');
    message.textContent = 'Strežnik trenutno ni dosegljiv. Poskusi znova čez nekaj sekund.';
    const retry = document.createElement('button');
    retry.className = 'btn btn-primary';
    retry.textContent = 'Poskusi znova';
    retry.onclick = () => location.reload();
    box.append(message, retry);
    panel.append(box);
    document.body.replaceChildren(panel);
  }
  // Carry only article and import identifiers through a fresh sign-in.
  // A fragment can never choose a destination URL or an action to execute.
  function materialRoute(hash) {
    const [page, query] = String(hash || '').split('?');
    if (page !== '#material-maintenance') return null;
    const raw = new URLSearchParams(query);
    const params = new URLSearchParams();
    const from = raw.get('from');
    if (from === 'catalog' || from === 'imports') params.set('from',from);
    for (const key of ['materialId','catalogId','batchId','rowId']) {
      const id = raw.get(key);
      if (id && /^[\p{L}\p{N}_.:@-]{1,200}$/u.test(id)) params.set(key,id);
    }
    return {params, hash:page+(params.size?'?'+params:'')};
  }
  function resumeMaterial(user) {
    const route = materialRoute(location.hash);
    if (!route || user?.tvOnly || !user?.roles?.some(r=>r==='Owner'||r==='CEO')) return false;
    location.replace('./Control.html'+route.hash);
    return true;
  }
  return {scope, read, restore, watch, unavailable, materialRoute, resumeMaterial, end,
    get signal(){return requests?.signal;}};
})();
