const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const repo=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(repo,'web/index.html'),'utf8');

function slice(source, start, end){
  const from=source.indexOf(start);
  const to=source.indexOf(end, from+start.length);
  assert.ok(from>=0 && to>from, start+' -> '+end);
  return source.slice(from, to);
}
function token(email){
  const body=Buffer.from(JSON.stringify({sub:email}),'utf8').toString('base64url');
  return 'eyJhbGciOiJIUzI1NiJ9.'+body+'.sig';
}
function memory(){
  const store={};
  return {
    getItem:key=>Object.prototype.hasOwnProperty.call(store,key)?store[key]:null,
    setItem:(key, value)=>{store[key]=String(value);},
    removeItem:key=>{delete store[key];},
    store
  };
}

test('isTvKioskUser trusts server tvOnly and falls back to the legacy TV rule', ()=>{
  const calls=[];
  const sandbox={
    me:null,
    accessToken:'token',
    sessionViaCookie:false,
    document:{body:{classList:{add(name){calls.push('class:'+name);}}}},
    enterTvKiosk:async()=>{calls.push('enterTvKiosk');},
    applyRoleUI(){calls.push('applyRoleUI');},
    renderProjects(){calls.push('renderProjects');},
    showAppAfterLogin(){calls.push('showAppAfterLogin');},
    loadTodayInfo(){calls.push('loadTodayInfo');},
    refreshAuthKpis(){calls.push('refreshAuthKpis');},
    refreshLeavesBadge(){calls.push('refreshLeavesBadge');},
    selectTab(){calls.push('selectTab');},
    afterLoginStartup:async()=>{calls.push('afterLoginStartup');}
  };
  vm.createContext(sandbox);
  vm.runInContext(slice(html,'function isTvKioskUser','function clearClientSession'), sandbox);
  vm.runInContext(slice(html,'async function startSignedInApp','let tvKioskTimer'), sandbox);

  assert.equal(sandbox.isTvKioskUser({tvOnly:true, roles:['TV']}), true);
  assert.equal(sandbox.isTvKioskUser({tvOnly:true, roles:['zaposlen']}), true);
  assert.equal(sandbox.isTvKioskUser({tvOnly:false, roles:['TV']}), false);
  assert.equal(sandbox.isTvKioskUser({tvOnly:false, roles:['TV zaslon']}), false);
  assert.equal(sandbox.isTvKioskUser({tvOnly:false, roles:['zaposlen']}), false);
  assert.equal(sandbox.isTvKioskUser({tvOnly:'true', roles:['TV']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['tv']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['  TV zaslon  ']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV','TV zaslon']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV zaslon']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV ZASLON']}), true);
  assert.equal(sandbox.isTvKioskUser({roles:['TV zaslon','zaposlen']}), false);
  assert.equal(sandbox.isTvKioskUser({roles:['TV','zaposlen']}), false);
  assert.equal(sandbox.isTvKioskUser({roles:[]}), false);
  assert.equal(sandbox.isTvKioskUser(null), false);
  assert.equal(sandbox.isTvKioskUser({roles:['zaposlen']}), false);

  sandbox.me={email:'tv@example.invalid', name:'TV', roles:['TV'], tvOnly:true};
  return sandbox.startSignedInApp().then(()=>{
    assert.ok(calls.includes('enterTvKiosk'));
    assert.equal(calls.includes('loadTodayInfo'), false);
    assert.equal(calls.includes('showAppAfterLogin'), false);
    calls.length=0;
    sandbox.me={email:'worker@example.invalid', name:'Ada', roles:['zaposlen'], tvOnly:false};
    return sandbox.startSignedInApp();
  }).then(()=>{
    assert.equal(calls.includes('enterTvKiosk'), false);
    assert.ok(calls.includes('showAppAfterLogin'));
    assert.ok(calls.includes('loadTodayInfo'));
    calls.length=0;
    sandbox.me={email:'tv@example.invalid', roles:['TV'], tvOnly:false};
    return sandbox.startSignedInApp();
  }).then(()=>{
    assert.equal(calls.includes('enterTvKiosk'), false);
    assert.ok(calls.includes('loadTodayInfo'));
    calls.length=0;
    sandbox.me={email:'old@example.invalid', roles:['TV']};
    return sandbox.startSignedInApp();
  }).then(()=>{
    assert.ok(calls.includes('enterTvKiosk'));
    assert.equal(calls.includes('loadTodayInfo'), false);
  });
});

test('stale jwt cannot mask a switched cookie session, and logout clears the session keys', async ()=>{
  const localStorage=memory();
  const calls=[];
  let cookieUser=null;
  const fetches=[];
  const listeners={};
  let reloads=0;
  const sandbox={
    atob:global.atob,
    localStorage,
    accessToken:null,
    me:null,
    sessionViaCookie:false,
    fetchJSON:async (url)=>{calls.push({url, token:sandbox.accessToken}); if(String(url).startsWith('/auth/session')) return cookieUser; throw new Error('unexpected '+url);},
    apiUrl:url=>url,
    fetch:async (url, options)=>{
      fetches.push({url, options});
      if(!cookieUser) return {ok:false, status:401, json:async()=>({error:'AUTH_REQUIRED'})};
      return {ok:true, status:200, json:async()=>cookieUser};
    },
    location:{reload(){reloads++;}},
    document:{body:{classList:{add(){calls.push('kiosk-class');}}}},
    enterTvKiosk:async()=>{calls.push('enterTvKiosk');},
    applyRoleUI(){calls.push('applyRoleUI');},
    showAppAfterLogin(){calls.push('showAppAfterLogin');},
    loadTodayInfo(){calls.push('loadTodayInfo');},
    refreshAuthKpis(){},
    refreshLeavesBadge(){},
    selectTab(){},
    afterLoginStartup:async()=>{},
    renderProjects(){calls.push('renderProjects');},
    addEventListener(type, fn){listeners[type]=fn;}
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(repo,'web/app-session.js'),'utf8'), sandbox);
  vm.runInContext(slice(html,'function isTvKioskUser','async function startSignedInApp'), sandbox);
  vm.runInContext(slice(html,'async function startSignedInApp','let tvKioskTimer'), sandbox);
  vm.runInContext(slice(html, "window.addEventListener('storage', onSessionStorage);", 'function showLoggedOut'), sandbox);

  assert.equal(listeners.storage, sandbox.onSessionStorage);
  assert.equal(listeners.pageshow, sandbox.onSessionPageShow);

  localStorage.setItem('jwt', token('worker@example.invalid'));
  localStorage.setItem('finance_token', 'fin-worker');
  localStorage.setItem('me', JSON.stringify({email:'worker@example.invalid', roles:['zaposlen'], tvOnly:false}));
  sandbox.accessToken=localStorage.getItem('jwt');
  cookieUser={email:'tv@example.invalid', name:'TV', roles:['TV'], tvOnly:true};
  await sandbox.loadBootstrapData();
  await sandbox.startSignedInApp();
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, '/auth/session');
  assert.equal(fetches[0].options.credentials, 'include');
  assert.equal(fetches[0].options.cache, 'no-store');
  assert.equal(fetches[0].options.headers.Authorization, undefined);
  assert.equal(calls.some(call=>call&&call.url), false);
  assert.equal(localStorage.getItem('jwt'), null);
  assert.equal(localStorage.getItem('finance_token'), null);
  assert.equal(JSON.parse(localStorage.getItem('me')).email, 'tv@example.invalid');
  assert.equal(sandbox.accessToken, null);
  assert.equal(sandbox.sessionViaCookie, true);
  assert.equal(sandbox.me.tvOnly, true);
  assert.equal(sandbox.isTvKioskUser(), true);
  assert.ok(calls.includes('enterTvKiosk'));
  assert.equal(calls.includes('loadTodayInfo'), false);
  const staleHeaders=sandbox.applyAuthHeader({}, true);
  assert.equal(staleHeaders.Authorization, undefined);
  assert.equal(staleHeaders['X-Finance-Token'], undefined);

  calls.length=0;
  fetches.length=0;
  localStorage.setItem('jwt', token('tv@example.invalid'));
  localStorage.setItem('finance_token', 'fin-tv');
  localStorage.setItem('me', JSON.stringify({email:'tv@example.invalid', roles:['TV'], tvOnly:true}));
  sandbox.accessToken=localStorage.getItem('jwt');
  cookieUser={email:'worker@example.invalid', name:'Ada', roles:['zaposlen'], tvOnly:false};
  const keptOut=await sandbox.reconcileClientSession();
  assert.equal(keptOut.email, 'worker@example.invalid');
  assert.equal(keptOut.tvOnly, false);
  assert.equal(sandbox.isTvKioskUser(), false);
  assert.equal(localStorage.getItem('jwt'), null);
  assert.equal(localStorage.getItem('finance_token'), null);
  assert.equal(sandbox.accessToken, null);
  assert.equal(sandbox.sessionViaCookie, true);
  calls.length=0;
  await sandbox.startSignedInApp();
  assert.equal(calls.includes('enterTvKiosk'), false);
  assert.ok(calls.includes('showAppAfterLogin'));
  assert.ok(calls.includes('loadTodayInfo'));

  const kept=token('worker@example.invalid');
  localStorage.setItem('jwt', kept);
  localStorage.setItem('finance_token', 'fin-same');
  localStorage.setItem('me', JSON.stringify({email:'worker@example.invalid', roles:['zaposlen'], tvOnly:false}));
  cookieUser={email:'Worker@Example.invalid', name:'Ada', roles:['zaposlen'], tvOnly:false};
  await sandbox.reconcileClientSession();
  assert.equal(localStorage.getItem('jwt'), kept);
  assert.equal(localStorage.getItem('finance_token'), 'fin-same');
  assert.equal(sandbox.accessToken, kept);
  assert.equal(sandbox.sessionViaCookie, false);
  assert.equal(sandbox.isTvKioskUser(), false);
  const sameHeaders=sandbox.applyAuthHeader({}, true);
  assert.equal(sameHeaders.Authorization, 'Bearer '+kept);
  assert.equal(sameHeaders['X-Finance-Token'], 'fin-same');
  const preset=sandbox.applyAuthHeader({Authorization:'Bearer preset'}, true);
  assert.equal(preset.Authorization, 'Bearer preset');

  cookieUser=null;
  localStorage.setItem('jwt', kept);
  localStorage.setItem('finance_token', 'fin-local');
  localStorage.setItem('me', JSON.stringify({email:'worker@example.invalid', roles:['zaposlen'], tvOnly:false}));
  await sandbox.reconcileClientSession();
  assert.equal(sandbox.accessToken, kept);
  assert.equal(localStorage.getItem('finance_token'), 'fin-local');
  assert.equal(sandbox.me.email, 'worker@example.invalid');
  assert.equal(sandbox.sessionViaCookie, false);

  localStorage.setItem('jwt', kept);
  localStorage.setItem('finance_token', 'fin-local');
  localStorage.setItem('me', JSON.stringify({email:'worker@example.invalid'}));
  sandbox.clearClientSession();
  assert.equal(localStorage.getItem('jwt'), null);
  assert.equal(localStorage.getItem('finance_token'), null);
  assert.equal(localStorage.getItem('me'), null);
  assert.equal(sandbox.accessToken, null);
  assert.equal(sandbox.me, null);
  assert.equal(sandbox.sessionViaCookie, false);

  sandbox.onSessionPageShow({persisted:false});
  assert.equal(reloads, 0);
  sandbox.onSessionPageShow({persisted:true});
  assert.equal(reloads, 1);
  listeners.pageshow({persisted:true});
  assert.equal(reloads, 2);
  // A new document has its own reload guard.
  const newDocument=()=>vm.runInContext('sessionReloadPending=false', sandbox);
  newDocument();
  sandbox.onSessionStorage({key:'theme', oldValue:null, newValue:'day'});
  sandbox.onSessionStorage({key:'jwt', oldValue:token('worker@example.invalid'), newValue:token('worker@example.invalid')});
  sandbox.onSessionStorage({key:'finance_token', oldValue:'fin-local', newValue:'fin-next'});
  sandbox.onSessionStorage({key:'finance_token', oldValue:'fin-next', newValue:null});
  assert.equal(reloads, 2);
  const sameMe=JSON.stringify({email:'worker@example.invalid', roles:['zaposlen'], tvOnly:false, name:'Ada'});
  const renamed=JSON.stringify({email:'worker@example.invalid', roles:['zaposlen'], tvOnly:false, name:'Ada Nova'});
  sandbox.onSessionStorage({key:'me', oldValue:sameMe, newValue:renamed});
  assert.equal(reloads, 2);
  sandbox.onSessionStorage({key:'jwt', oldValue:token('worker@example.invalid'), newValue:token('tv@example.invalid')});
  assert.equal(reloads, 3);
  const tvMe=JSON.stringify({email:'tv@example.invalid', roles:['TV'], tvOnly:true});
  sandbox.onSessionStorage({key:'me', oldValue:sameMe, newValue:tvMe});
  sandbox.onSessionStorage({key:'finance_token', oldValue:'fin-local', newValue:null});
  assert.equal(reloads, 3, 'one account switch reloads only once');
  newDocument();
  sandbox.onSessionStorage({key:'me', oldValue:sameMe, newValue:tvMe});
  assert.equal(reloads, 4, 'role changes still reload');
  newDocument();
  sandbox.onSessionStorage({key:'jwt', oldValue:token('tv@example.invalid'), newValue:null});
  sandbox.onSessionStorage({key:'me', oldValue:tvMe, newValue:null});
  assert.equal(reloads, 5, 'logout still reloads only once');
  newDocument();
  sandbox.onSessionStorage({key:'me', oldValue:sameMe, newValue:null});
  assert.equal(reloads, 6, 'cookie-only logout still reloads');

  assert.match(slice(html, "document.getElementById('signOut')", 'function mapMaterialsToCatalog'), /clearClientSession\(\)/);
  assert.match(slice(html, 'async function tvKioskLogout', 'function renderProjects(){'), /clearClientSession\(\)/);
  assert.match(slice(html, 'async function fetchJSON', 'function confirmJournalMaterials'), /clearClientSession\(\)/);
  assert.match(slice(html, 'async function fetchBlob', 'function getNfcMaterialIdFromPath'), /clearClientSession\(\)/);
  assert.match(slice(html, 'async function handleGoogleCredentialResponse', 'function apiUrl'), /clearClientSession\(\)/);
  const loader=slice(html, "window.addEventListener('load'", 'function sanitizeHtml');
  assert.ok(loader.indexOf('reconcileClientSession')>=0 && loader.indexOf('reconcileClientSession')<loader.indexOf('isTvKioskUser'));
  assert.ok(loader.indexOf('isTvKioskUser')<loader.indexOf('/auth/config'));
  assert.match(slice(html, 'function onSessionPageShow', 'async function loadBootstrapData'), /if \(e\.persisted\)/);
  assert.match(slice(html, 'async function refreshTvKiosk', 'async function enterTvKiosk'), /sessionViaCookie/);
  assert.doesNotMatch(slice(html, 'function clearClientSession', 'async function loadBootstrapData'), /innerHTML|insertAdjacentHTML/);
});
