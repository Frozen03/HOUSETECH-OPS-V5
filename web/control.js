(async function(){
  const $=id=>document.getElementById(id);
  const materialView='material-maintenance';
  let activeAccess=null;

  function signIn(message) {
    closeProtectedView();
    managerUser=null;
    $('appShell').classList.add('hidden');
    $('gate').hidden=false;
    $('gateMessage').textContent=message;
    const link=$('managerSignIn');
    if(link){
      link.href='./index.html'+(HTSession.materialRoute(location.hash)?.hash||'');
      link.hidden=false;
    }
  }

  window.addEventListener('ht-session-end',()=>{
    closeProtectedView();
    clearManagerSession();
    $('appShell').classList.add('hidden');
    $('userBadge').textContent='';
  });
  HTSession.watch();
  try{
    managerUser=await HTSession.restore();
    if(!isOwnerOrCeo()||managerUser.tvOnly)throw Error('Manager PRO je namenjen direktorjem.');
    $('userBadge').textContent=managerUser.name||managerUser.email||'';
    $('gate').hidden=true;
    $('appShell').classList.remove('hidden');
  }catch(e){
    if(e.status===503)return HTSession.unavailable();
    if(e.status===401)return signIn(e.message);
    $('gateMessage').textContent=e.message;
    return;
  }

  const nav=$('sideNav'),sidebar=$('managerSidebar'),menu=$('financeMenuToggle');
  const toggle=$('sidebarToggle'),shell=$('appShell'),admin=$('adminSub');
  const buttons=[...nav.querySelectorAll('[data-view]')];

  function closeProtectedView(){
    if(!activeAccess)return;
    activeAccess.abort();
    activeAccess=null;
    if(!$('materialMaintenance').hidden)window.materialMaintenance?.close?.();
    $('materialMaintenance').hidden=true;
    $('materialMaintenance').replaceChildren();
    $('projectDashboard').hidden=true;
    $('projectDashboard').replaceChildren();
    $('dashboardUnlock').hidden=false;
    $('dashboardLock').hidden=true;
    $('dashboardIntro').hidden=false;
    $('manager2faKey').value='';
    $('manager2faCode').value='';
    $('manager2faSecret').hidden=true;
    $('manager2fa').hidden=true;
    $('manager2fa').onsubmit=null;
    for(const id of ['manager2faSetup','manager2faReset','materialRetry'])$(id).onclick=null;
    $('materialAccess').hidden=true;
    $('materialReturn').hidden=true;
  }

  function returnLink(params){
    const from=params.get('from'),link=$('materialReturn');
    const imports=from==='imports',query=new URLSearchParams();
    for(const key of imports?['batchId','rowId']:['catalogId']){
      if(params.has(key))query.set(key,params.get(key));
    }
    const url='./Finance.html#'+(imports?'imports':'catalog')+(query.size?'?'+query:'');
    link.hidden=!imports&&from!=='catalog';
    link.href=url;
    link.textContent=imports?'Nazaj na uvoz':'Nazaj v Cenik';
    return ()=>{if(!link.hidden)location.assign(url);else navigate('dashboard');};
  }

  // Every entry, including browser history, gets its own authorization check.
  // Expiry only reopens the view. A failed edit or verification is never replayed.
  async function enterProtectedView({params,dashboard=false},freshSession=false,challenged=false){
    closeProtectedView();
    const access=activeAccess=new AbortController();
    const current=()=>activeAccess===access;
    const root=$(dashboard?'projectDashboard':'materialMaintenance'),panel=$('materialAccess'),form=$('manager2fa');
    // Both protected views share one challenge, including setup and reset.
    if(dashboard){
      $('dashboardAccess').append(panel);
      $('dashboardUnlock').hidden=true;
      $('dashboardLock').hidden=false;
      $('dashboardIntro').hidden=true;
    }else root.before(panel);
    const message=$('materialAccessMessage'),code=$('manager2faCode'),retry=$('materialRetry');
    const verify=$('manager2faVerify'),setup=$('manager2faSetup'),reset=$('manager2faReset');
    const back=dashboard?closeProtectedView:returnLink(params);
    const again=()=>{if(current())enterProtectedView({params,dashboard});};
    function notice(text,error=false){
      message.textContent=text;
      message.classList.toggle('error',error);
    }
    panel.hidden=false;
    retry.hidden=true;
    retry.onclick=again;
    notice(dashboard?'Preverjam dostop do pregleda …':'Preverjam dostop do materiala …');

    async function request(url,options={}){
      if(!current())throw new Error('Pregled je zaprt.');
      try{
        const result=await fetchJSON(url,{...options,...((options.method||'GET')==='GET'?{signal:access.signal}:{})});
        if(!current())throw new Error('Pregled je zaprt.');
        return result;
      }catch(e){
        if(current()&&e.status===401)enterProtectedView({params,dashboard},false,true);
        if(current()&&e.status===403)signIn(dashboard?'Za pregled nimaš dovoljenja.':'Za urejanje materiala nimaš dovoljenja.');
        throw e;
      }
    }

    try{
      const user=freshSession?managerUser:await HTSession.restore();
      if(!current())return;
      if(HTSession.scope(user)!==HTSession.scope(managerUser)||!user.roles?.some(r=>r==='Owner'||r==='CEO')||user.tvOnly){
        location.reload();
        return;
      }
      const status=await fetchJSON('/auth/2fa/status');
      if(!current())return;
      if(typeof status.enabled!=='boolean')throw Error('Preverjanje dostopa ni uspelo.');
      if(challenged&&!status.enabled)throw Error('Dostop ni več veljaven. Ponovno preveri prijavo.');
      if(!status.enabled||(!challenged&&status.verified===true)){
        panel.hidden=true;
        root.hidden=false;
        if(dashboard){
          if(!window.HTProjectDashboard?.load)throw Error('Pregleda ni mogoče naložiti. Osveži stran.');
          await window.HTProjectDashboard.load({root,fetchJSON:request,signal:access.signal,
            refresh:projectId=>{if(current())enterProtectedView({dashboard:true,params:{projectId}});},
            projectId:params?.projectId,projects});
          return;
        }
        if(!window.materialMaintenance?.load)throw Error('Urejanja materiala ni mogoče naložiti. Osveži stran.');
        await window.materialMaintenance.load({root,fetchJSON:request,user,params,back,
          toast:(...args)=>{if(current())toast(...args);}});
        return;
      }

      form.hidden=false;
      setup.hidden=!status.setup_required;
      reset.hidden=status.setup_required;
      let requested=status.reset_requested,busy=false;
      function controls(){
        setup.disabled=busy;
        verify.disabled=busy||!setup.hidden;
        code.disabled=busy||!setup.hidden;
        reset.disabled=busy||requested;
        reset.textContent=requested?'Prošnja za ponastavitev je oddana':'Prosi za ponastavitev ključa';
      }
      controls();
      notice(status.setup_required?'Za dostop najprej nastavi dvostopenjsko prijavo.':
        dashboard?'Za pregled poslovanja potrdi prijavo s kodo za Finance PRO.':
        'Za urejanje materiala potrdi prijavo s kodo za Finance PRO.');
      if(!code.disabled)code.focus();
      async function submit(action){
        if(!current()||busy)return;
        busy=true;
        controls();
        try{
          const options=action==='setup'?{}:{method:'POST',body:action==='verify'?{code:code.value.trim()}:{}};
          code.value='';
          const data=await fetchJSON('/auth/2fa/'+action,{...options,finance:false});
          if(!current())return;
          if(action==='verify'){
            if(!data.success||!data.finance_token)throw Error('Potrditev prijave ni uspela.');
            localStorage.setItem('finance_token',data.finance_token);
            again();
          }else if(action==='setup'){
            if(!data.secret)throw Error('Ključa ni bilo mogoče pripraviti.');
            $('manager2faKey').value=data.secret;
            $('manager2faSecret').hidden=false;
            setup.hidden=true;
            notice('Shrani ključ in vnesi kodo iz aplikacije.');
          }else{
            requested=true;
            notice('Prošnjo za ponastavitev smo poslali skrbniku.');
          }
        }catch(e){
          if(!current())return;
          if(e.status===401)return signIn('Seja je potekla. Prijavi se znova.');
          notice(e.data?.error==='INVALID_2FA_CODE'?'Koda ni pravilna. Preveri jo in poskusi znova.':e.message,true);
          if(action==='setup')retry.hidden=false;
        }finally{
          if(current()){
            busy=false;
            controls();
            if(!code.disabled)code.focus();
          }
        }
      }
      setup.onclick=()=>submit('setup');
      reset.onclick=()=>submit('reset-request');
      form.onsubmit=event=>{event.preventDefault();if(!verify.disabled)submit('verify');};
    }catch(e){
      if(!current())return;
      if(e.status===401)return signIn('Seja je potekla. Prijavi se znova.');
      root.hidden=true;
      panel.hidden=false;
      retry.hidden=false;
      notice(e.message||'Dostopa ni bilo mogoče preveriti.',true);
    }
  }

  function open(view,initial=false){
    if(!managerUser)return;
    const btn=buttons.find(b=>b.dataset.view===view);
    if(!btn)return;
    closeProtectedView();
    const isAdmin=view==='users'||view==='teams';
    document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.id==='view-'+(isAdmin?'admin':view)));
    buttons.forEach(b=>{
      b.classList.toggle('active',b===btn);
      if(b===btn)b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
    admin.querySelector('summary').classList.toggle('active',isAdmin);
    if(isAdmin){admin.open=true;adminShowPage(view);}
    if(isAdmin||view==='dashboard'||view==='projects')adminReload(view).catch(e=>toast(e.message,true));
    if(view==='payroll-settings')window.managerPayroll?.load();
    if(view==='compliance'){
      Promise.resolve().then(()=>window.managerCompliance?.load?.()).catch(e=>toast(e?.message||'Skladnosti ni mogoče naložiti.',true));
    }
    $('viewTitle').textContent=view==='dashboard'?'Nadzorna plošča':btn.textContent.trim();
    document.title=$('viewTitle').textContent+' · HOUSETECH OPS · Manager PRO';
    sidebar.classList.remove('mobile-menu-open');
    menu.setAttribute('aria-expanded','false');
    if(view===materialView)enterProtectedView(HTSession.materialRoute(location.hash),initial);
  }
  function navigate(view){
    const hash='#'+view;
    if(location.hash!==hash)window.history?.pushState(null,'',hash);
    open(view);
  }
  function route(initial=false){
    const view=(location.hash||'').slice(1).split('?')[0];
    open(buttons.some(b=>b.dataset.view===view)?view:'dashboard',initial);
  }
  window.addEventListener('hashchange',()=>route());
  window.addEventListener('pagehide',closeProtectedView);
  $('dashboardUnlock')?.addEventListener('click',()=>enterProtectedView({dashboard:true}));
  $('dashboardLock')?.addEventListener('click',()=>{closeProtectedView();$('dashboardUnlock').focus();});
  buttons.forEach(b=>b.onclick=()=>navigate(b.dataset.view));
  document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>navigate(b.dataset.go));
  function collapse(on){
    shell.classList.toggle('sidebar-collapsed',on);
    toggle.setAttribute('aria-expanded',String(!on));
    toggle.setAttribute('aria-label',on?'Razširi navigacijo':'Zoži navigacijo');
    toggle.title=toggle.getAttribute('aria-label');
    toggle.querySelector('i').className='fa-solid '+(on?'fa-angles-right':'fa-angles-left');
  }
  collapse(localStorage.getItem('managerSidebarCollapsed')==='true');
  toggle.onclick=()=>{
    const on=!shell.classList.contains('sidebar-collapsed');
    collapse(on);
    localStorage.setItem('managerSidebarCollapsed',String(on));
  };
  menu.onclick=()=>menu.setAttribute('aria-expanded',String(sidebar.classList.toggle('mobile-menu-open')));
  $('logout').onclick=async function(){
    if(!confirm('Se želiš odjaviti iz HOUSETECH OPS?'))return;
    this.disabled=true;
    try{await fetchJSON('/auth/logout',{method:'POST'});}
    catch(e){if(e.status!==401){toast(e.message,true);this.disabled=false;return;}}
    HTSession.end();
    ['jwt','me','finance_token','pendingNfcMaterialIds'].forEach(k=>localStorage.removeItem(k));
    location.replace('./index.html');
  };
  window.addEventListener('unhandledrejection',e=>toast(e.reason?.message||'Operacija ni uspela.',true));
  route(true);
})();
