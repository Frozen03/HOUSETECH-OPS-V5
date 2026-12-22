(function(){
  const API_BASE = "";
  let draftKey = null;
  const DOC_TYPES = [
    ["offer","Ponudba"],
    ["proforma","Predračun"],
    ["advance","Avansni račun"],
    ["internal","Obračun"],
    ["invoice","Račun"],
    ["credit","Dobropis"]
  ];
  const STATUSES = ["Osnutek","Izdano","Poslano","Delno plačano","Plačano","Zapadlo","Stornirano"];
  const VAT_MODES = [
    ["mixed","Po postavkah (V5)"],
    ["standard","Standardni DDV"],
    ["reverse","Reverse charge"],
    ["zero","0% DDV"],
    ["exempt","Oproščeno DDV"]
  ];
  const VAT_RATES = [22, 9.5, 5, 0];
  const FINANCE_ROLES = new Set(["Owner","CEO","racunovodja","računovodja","finance"]);

  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => Array.from(root.querySelectorAll(s));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2));
  const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const monthKey = (d) => String(d || today()).slice(0,7);
  const currentMonth = () => today().slice(0,7);
  const currentYear = () => Number(today().slice(0,4));
  const addDays = (iso, days) => {
    const d = new Date((iso || today()) + "T12:00:00");
    if(!Number.isSafeInteger(Number(days))||Number(days)<0)return "";
    d.setDate(d.getDate() + Number(days || 0));
    if(!Number.isFinite(d.getTime())||d.getFullYear()>9999)return "";
    return d.toISOString().slice(0,10);
  };
  const toNum = (v) => {
    let x=String(v ?? "").trim().replace(/\s/g,""); if(x.includes(",")){ x=x.replace(/\./g,"").replace(",", "."); } const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  };
  const money = (v) => new Intl.NumberFormat("sl-SI", { style:"currency", currency:"EUR" }).format(toNum(v));
  const transactionMoney=t=>new Intl.NumberFormat('sl-SI',{style:'currency',currency:t.currency||'EUR'}).format((t.type==='out'?-1:1)*toNum(t.amount));
  const qty = (v) => new Intl.NumberFormat("sl-SI", { maximumFractionDigits:2 }).format(toNum(v));
  const esc = (v) => String(v ?? "").replace(/[&<>"'`]/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;","`":"&#96;" }[ch]));
  const docTypeLabel = (t) => (DOC_TYPES.find(x => x[0] === normalizeType(t)) || [t, t || "Dokument"])[1];
  const normalizeType = (t) => {
    const s = String(t || "invoice").toLowerCase();
    if(s.includes("pred") || s === "proforma") return "proforma";
    if(s.includes("avan") || s === "advance") return "advance";
    if(s.includes("dobrop") || s === "credit" || s === "credit_note" || s === "credit-note") return "credit";
    if(s.includes("pon") || s === "offer") return "offer";
    if(s.includes("intern") || s === "internal") return "internal";
    return "invoice";
  };
  function ensureNewAdvancePaidDate(doc){
    if(normalizeType(doc?.type)!=="advance") return doc;
    if(String(doc.paidDate||"").trim()) return doc;
    return {...doc,paidDate:today()};
  }
  const signForDoc = (d) => normalizeType(d?.type) === "credit" ? -1 : 1;
  const payableDoc = (d) => ["invoice","advance","credit"].includes(normalizeType(d?.type));
  const officialStatus = (s) => String(s || "").toLowerCase() !== "osnutek";
  const isPaid = (d) => ['plačano','paid','poravnano'].includes(String(d?.status||'').trim().toLowerCase());
  const isCancelled = (d) => String(d?.status || "").toLowerCase().includes("storn");
  const isOverdue = (d) => payableDoc(d) && !isPaid(d) && !isCancelled(d) && d.dueDate && new Date(d.dueDate + "T23:59:59").getTime() < Date.now();

  let accessToken = localStorage.getItem("jwt") || "";
  let financeToken = localStorage.getItem("finance_token") || "";
  let me = null;
  let twofaBusy = false;
  let editingDocId = null;
  let currentView = "dashboard", settlementRequest=0;

  const state = {
    docs: [], customers: [], services: [], materials: [], materialPrices: { byId:{} },
    projects: [], users: {}, settings: {}, reports: null, items: [], transactions: [], received: [], settlements: [], docsFocus:"all", newDocType:""
  };

  const session=new AbortController();
  const requests=new Set(),fileUrls=new Map();
  function fileUrl(blob,autoRelease=true){
    session.signal.throwIfAborted();
    const url=URL.createObjectURL(blob);
    fileUrls.set(url,autoRelease?setTimeout(()=>releaseUrl(url),30000):null);
    return url;
  }
  function releaseUrl(url){
    if(!fileUrls.has(url))return;
    clearTimeout(fileUrls.get(url));
    URL.revokeObjectURL(url);
    fileUrls.delete(url);
  }
  function toast(msg, danger=false){
    const el = document.createElement("div");
    el.className = "toast";
    el.style.borderLeftColor = danger ? "var(--danger)" : "var(--primary)";
    el.textContent = msg;
    $("#toastHost").appendChild(el);
    setTimeout(()=>el.remove(), 3200);
  }

  async function fetchJSON(url, { method="GET", body, headers={}, local401=false, finance=true, timeout=0, signal } = {}){
    session.signal.throwIfAborted();
    const h = { ...headers };
    if(accessToken) h.Authorization = "Bearer " + accessToken;
    if(finance&&financeToken)h["X-Finance-Token"]=financeToken;
    let b = body;
    if(b && !(b instanceof FormData)){ h["Content-Type"] = "application/json"; b = JSON.stringify(b); }
    const controller=new AbortController();
    requests.add(controller);
    const onAbort=()=>controller.abort();
    if(signal){if(signal.aborted)controller.abort();else signal.addEventListener("abort", onAbort, {once:true});}
    const timer=timeout?setTimeout(()=>controller.abort(), timeout):null;
    try{
    const res = method === "GET" && url === "/auth/2fa/status"
      ? await HTSession.read(API_BASE + url, h)
      : await fetch(API_BASE + url, { method, headers:h, body:b, credentials:"include", signal:controller.signal });
    const data = await res.json().catch(()=>({}));
    controller.signal.throwIfAborted();
    if(res.status === 401 && local401){
      const err = new Error(data.error || "AUTH_REQUIRED");
      err.status = 401; err.data = data; throw err;
    }
    if(res.status === 401){
      localStorage.removeItem("finance_token");
      financeToken = "";
      if(url.startsWith("/finance/")&&data.error!=="AUTH_REQUIRED"){show2FA();throw new Error(data.error||"Finance 2FA je potekel.");}
      showAuthGate();
      throw new Error("AUTH_REQUIRED");
    }
    if(!res.ok){
      const err = new Error(data.error || res.statusText);
      err.status = res.status; err.data = data; throw err;
    }
    return data;
    }finally{requests.delete(controller);if(timer)clearTimeout(timer);if(signal)signal.removeEventListener("abort", onAbort);}
  }

  // Each guarded action owns a specific save workflow; requests themselves stay unchanged.
  saveDocument=HTSaveGuard.wrap(saveDocument,'finance:document',()=>[$('#saveDraftBtn'),$('#issueDocBtn')]);
  saveSettings=HTSaveGuard.wrap(saveSettings,'finance:settings');
  saveTransactions=HTSaveGuard.wrap(saveTransactions,'finance:transactions');
  saveReceived=HTSaveGuard.wrap(saveReceived,'finance:received');
  let themeTimer=null;
  function applyTheme(){
    houseApplyTheme();
    if(themeTimer)clearTimeout(themeTimer);themeTimer=setTimeout(applyTheme,15*60*1000);
  }

  // A new identity always starts with a new page. Drop pending reads and forms
  // before the automatic reload, even if its navigation is slow or interrupted.
  function endFinanceSession(){
    if(session.signal.aborted)return;
    session.abort();
    for(const request of requests)request.abort();
    requests.clear();
    closeFinanceSearch();
    for(const url of fileUrls.keys())releaseUrl(url);
    clearTimeout(themeTimer);clearTimeout(legalTimer);clearTimeout(draftTimer);
    historyRead?.abort();
    ++catalogRead;++settlementRequest;++dataRevision;++legalGeneration;
    materialChannel?.close();materialChannel=null;
    materialPriceEdits.clear();catalogIndex=null;catalogQuery='';catalogFocus=null;
    window.HTInbound?.reset?.();
    window.HTV5?.reset?.();
    window.HTPayrollDraft?.reset?.();
    bankPreview=[];bankPreviewAccounts=[];confirmedRules=[];
    accessToken='';financeToken='';me=null;draftKey=null;editingDocId=null;formDoc={};
    for(const key of Object.keys(state))state[key]=Array.isArray(state[key])?[]:{};
    for(const dialog of $$('dialog[open]'))dialog.close();
    for(const input of $$('input,textarea')){input.value='';input.defaultValue='';}
    for(const field of ['cleanupFrom','cleanupTo','v5RecipeMain','v5RecipePart']){
      const search=$('#'+field+'Search');
      if(search)search.oninput=null;
    }
    for(const node of $$('#appShell,#entityModal,#modalBackdrop,dialog,.tip-popover')){node.classList.add('hidden');node.replaceChildren();}
    $('#toastHost').replaceChildren();
  }
  window.addEventListener('ht-session-end',endFinanceSession);
  function showAuthGate(){
    endFinanceSession();
    const route=HTSession.materialRoute(location.hash);
    const loginLink=$("#authGate a");
    if(loginLink)loginLink.href="./index.html"+(route?.hash||"");
    $("#authGate").classList.remove("hidden");
    $("#twofaGate").classList.add("hidden");
    $("#appShell").classList.add("hidden");
  }
  function apply2FAStatus(st){$('#twofaSetup').classList.toggle('hidden',!st.setup_required);$('#twofaCopy').classList.toggle('hidden',!st.setup_required);$('#twofaOtpAuth').classList.toggle('hidden',!st.setup_required);$('#twofaResetRequest').classList.toggle('hidden',st.setup_required);$('#twofaResetRequest').disabled=!!st.reset_requested;$('#twofaResetRequest').textContent=st.reset_requested?'Prošnja za ponastavitev je oddana':'Prosi za ponastavitev 2FA ključa';if(!st.setup_required)$('#twofaOtpAuth').value='';}
  $('#twofaResetRequest')?.addEventListener('click',async()=>{try{await fetchJSON('/auth/2fa/reset-request',{method:'POST',body:{},finance:false});apply2FAStatus({setup_required:false,reset_requested:true});toast('Prošnja je shranjena za administratorja.');}catch(e){toast(e.message,true);}});
  function show2FA(status){if(!status)fetchJSON('/auth/2fa/status',{finance:false,local401:true}).then(apply2FAStatus).catch(e=>toast(e.message,true));
    $("#authGate").classList.add("hidden");
    $("#twofaGate").classList.remove("hidden");
    $("#appShell").classList.add("hidden");
    setTimeout(()=>$("#twofaCode")?.focus(), 40);
  }
  function showApp(){
    $("#authGate").classList.add("hidden");
    $("#twofaGate").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
  }
  function hasFinanceRole(){
    return (me?.roles || []).some(r => FINANCE_ROLES.has(r));
  }
  function canManageMaterials(){
    return !me?.tvOnly&&(me?.roles||[]).some(role=>role==="Owner"||role==="CEO");
  }
  function managerLink(context){
    if(!canManageMaterials())return '';
    const query=new URLSearchParams(Object.entries(context).filter(([,v])=>v));
    return './Control.html'+HTSession.materialRoute('#material-maintenance?'+query).hash;
  }
  let materialChannel=null,catalogRead=0;
  // Drafts stay on the original stock ID, including across search and sort changes.
  const materialPriceEdits=new Map();
  function watchCatalog(){
    if(materialChannel||!canManageMaterials()||typeof BroadcastChannel!=='function')return;
    try{materialChannel=new BroadcastChannel('housetech-materials');}catch{return;}
    const notice=$('#catalogChangeNotice'),button=$('#refreshChangedCatalog'),status=$('#catalogChangeStatus');
    let revision=0;
    materialChannel.onmessage=event=>{
      if(event.data!=='refresh'||!canManageMaterials()||$('#appShell').classList.contains('hidden'))return;
      revision++;
      status.textContent='Cenik materiala se je spremenil. Osveži ga pred urejanjem.';
      notice.classList.remove('hidden');
      button.hidden=false;
      toast('Cenik materiala se je spremenil. V Ceniku izberi »Osveži cenik«.');
    };
    button.onclick=async()=>{
      if(button.disabled||!canManageMaterials())return;
      button.disabled=true;
      const request=revision;
      try{
        const [catalog,materialPrices,materials]=await Promise.all([
          fetchJSON('/finance/catalog'),fetchJSON('/finance/material-prices'),fetchJSON('/materials',{finance:false})
        ]);
        if(request!==revision)return;
        // Preserve price edits made while the user was comparing stock in a
        // second tab. Never copy a draft onto the survivor of a merge.
        const edits=[...materialPriceEdits.values()];
        Object.assign(state,{catalog,materialPrices,materials});
        window.HTV5?.syncCatalog?.(catalog.items);
        renderCatalog();
        const pending=[];
        for(const edit of edits){
          const input=$('[data-mat-price="'+CSS.escape(edit.id)+'"]');
          const original=input?.defaultValue;
          const draft=edit.value===''?'brez cene':money(Number(edit.value));
          const listed=original===''?'brez cene':money(Number(original));
          pending.push(edit.name+' · neshranjeno '+draft+(input?', v ceniku '+listed:'. Preveri novi naziv ali združitev.'));
        }
        button.hidden=true;
        notice.classList.toggle('hidden',!pending.length);
        status.textContent=pending.join(' ');
        toast('Cenik je osvežen.');
      }catch(error){toast(error.message,true);}
      finally{button.disabled=false;}
    };
  }
  // The fragment can identify records in the authorized workspace. It cannot
  // select a route to fetch, trigger publication or override the current user.
  async function restoreFinanceView(){
    if(!hasFinanceRole()||!$('#appShell')||$('#appShell').classList.contains('hidden'))return;
    if(HTSession.resumeMaterial(me))return;
    if(!location.hash)return;
    const [page,query]=location.hash.split('?');
    const params=new URLSearchParams(query);
    if(page==='#source'){
      const kind=params.get('kind'),id=params.get('id');
      if(me.tvOnly||!me.roles?.some(role=>role==='Owner'||role==='CEO')||!id)return;
      if(['issued','agreement','draft'].includes(kind)){
        if(!state.docs.some(d=>d.id===id))return toast('Dokumenta ni več v trenutnem seznamu.',true);
        return openSearchResult({kind:'document',id});
      }
      if(!['received','settlement','transaction'].includes(kind))return;
      if(kind==='transaction')projectFinance?.clearFilters();
      return openSearchResult({kind,id});
    }else if(page==='#catalog'){
      const id=params.get('catalogId');
      const catalogId=Object.hasOwn(state.catalog.aliases||{},id)?state.catalog.aliases[id]:id;
      const entry=state.catalog.items.find(c=>c.id===catalogId&&c.kind==='MATERIAL');
      const materialId=entry?.materialId||params.get('materialId');
      const item=state.materials.find(m=>m.id===materialId||m.aliasIds?.includes(materialId));
      catalogFocus=item?.id;
      $('#catalogSearch').value=item?.name||'';
      showCatalogTab('stock');
      switchView('catalog');
      if(item){
        const price=$('[data-mat-price="'+CSS.escape(item.id)+'"]');
        price?.focus({preventScroll:true});
        price?.scrollIntoView({block:'center'});
      }else if(id||materialId)toast('Artikel ni več v ceniku. Preveri aktualni seznam.',true);
    }else if(page==='#imports'){
      switchView('imports');
      if(params.has('batchId'))await window.HTInbound.restoreRow(params.get('batchId'),params.get('rowId'));
    }
  }

  async function check2FA(){
    const st = await fetchJSON("/auth/2fa/status", { finance:true, local401:true });
    apply2FAStatus(st);if(!st.enabled||st.verified) return true;
    show2FA(st);
    return false;
  }
  async function verify2FA(){
    if(twofaBusy) return;
    const code = String($("#twofaCode").value || "").replace(/\s+/g,"");
    if(code.length < 6) return toast("Vnesi 6-mestno kodo.", true);
    twofaBusy = true;
    $("#twofaSubmit").disabled = true;
    try{
      const data = await fetchJSON("/auth/2fa/verify", { method:"POST", body:{ code }, local401:true, finance:false });
      if(!data.success || !data.finance_token) throw new Error("2FA odgovor ni veljaven.");
      financeToken = data.finance_token;
      localStorage.setItem("finance_token", financeToken);
      $("#twofaCode").value = "";
      showApp();
      bindCatalogCleanup();
      await loadAll();
      await loadRules();
      await restoreFinanceView();
      toast("Finance odklenjen.");
    }catch(e){
      if(e.status === 403 && e.data?.error === "INVALID_2FA_CODE") toast("2FA koda ni pravilna.", true);
      else if(e.status === 401 || e.data?.error === "AUTH_REQUIRED") { toast("Potrebna je ponovna prijava.", true); showAuthGate(); }
      else toast("2FA ni uspela: " + e.message, true);
    }finally{
      twofaBusy = false;
      $("#twofaSubmit").disabled = false;
    }
  }
  async function setup2FA(){
    try{
      const data = await fetchJSON("/auth/2fa/setup", { finance:false });
      $("#twofaOtpAuth").value = data.otpauth || "";
      $("#twofaCopy").disabled = !data.otpauth;
      localStorage.removeItem("finance_token");
      financeToken = "";
      toast("Nov 2FA secret je shranjen. Dodaj ga v Google Authenticator.");
    }catch(e){ toast("2FA setup ni uspel: " + e.message, true); }
  }

  function defaultSettings(){
    return {
      companyName:"Jon Rutar s.p. - HOUSETECH",
      address:"Fužine 134",
      post:"1241 Kamnik",
      companyVat:"SI31875327",
      companyReg:"9778691000",
      iban:"SI56 6100 0002 9808 835",
      bank:"",
      email:"info@housetech.si",
      phone:"",
      website:"https://housetech.si",
      payMethod:"TRR",
      paymentDays:8,
      defaultAdvancePercent:30,
      defaultVat:22,
      vatText:"DDV je obračunan v skladu z ZDDV-1.",
      reverseText:"Obrnjena davčna obveznost - DDV ni obračunan po 76.a členu ZDDV-1.",
      zeroText:"DDV ni obračunan v skladu z veljavno oprostitvijo oziroma dogovorjenim davčnim režimom.",
      footer:"ZAHVALJUJEMO SE VAM ZA SODELOVANJE",
      pdfOwnerLine:"",
      pdfWordmark:"HOUSETECH",
      pdfSlogan:"Dobrodošli v prihodnosti,\nDobrodošli v HOUSETECH",
      logoDataUrl:"",
      pdfEstimateNote:"Predračun temelji na oceni stroškov materiala in dela, pripravljenih na podlagi trenutnih informacij o projektu. Končni obračun bo narejen na podlagi dejansko opravljenega obsega dela, dejanske porabe materiala in veljavnih cen v času izvedbe. V primeru večjih odstopanj v obsegu dela ali ceni materiala bo stranka o tem predhodno obveščena. Predračun velja kot okvirni dokument in ne predstavlja končne obveznosti.",
      pdfReservationNote:"Pogoj za rezervacijo naročila je 100% nakazilo na naš poslovni/trr račun TRR: {iban}, zagotavljamo, da bomo ta denar namenili za zagon del in nakup materiala. Prosimo, da nam posredujete potrdilo o izvršenem plačilu.",
      pdfPaymentTerm:"Rok plačila je {dueDate}.",
      pdfLatePercent:0,
      pdfQuestions:"Če imate kakršna koli vprašanja glede tega računa, se obrnite na\n({email})",
      pdfVatStandard:"DDV obračunan po splošni stopnji v skladu s 41. členom ZDDV-1.",
      pdfVatReduced:"DDV po nižji stopnji 9,5 % po 41. členu ZDDV-1 in Prilogi I.",
      pdfVatReverse:"Po 76.a členu ZDDV-1 se DDV ne obračuna – obrnjena davčna obveznost.",
      hourlyRate:null,
      warnDueDays:3,
      warnUnbilledHours:8,
      warnPriceDeviation:25,
      aiLanguage:"sl",
      aiLearning:"confirm",
      aiInstructions:"Uporabljaj slovenski jezik. Upoštevaj HOUSETECH cenik in pretekle potrjene popravke. Cen, DDV režima in pravnih klavzul ne spreminjaj brez potrditve uporabnika.",
      learnedRules:[], matchTolerance:0.05, vatBusinessType:"general", worklistAddons:{material:true, travel:true}, worklistMemory:[]
    };
  }

  let dataRevision=0;
  async function loadAll(){
    session.signal.throwIfAborted();
    const revision=++dataRevision;
    showApp();
    $("#userBadge").textContent = me?.name || me?.email || "Finance";
    $("#financeControlLink")?.classList.toggle("hidden", !canManageMaterials());
    $("#openMaterialManager").classList.toggle("hidden", !canManageMaterials());
    const [settings, docs, customers, services, materialPrices, materials, projects, users, reports, catalog, received] = await Promise.all([
      fetchJSON("/finance/settings?omitPayroll=1"),
      fetchJSON("/finance/docs"),
      fetchJSON("/finance/customers"),
      fetchJSON("/finance/services"),
      fetchJSON("/finance/material-prices").catch(()=>({ byId:{} })),
      fetchJSON("/materials", { finance:false }).catch(()=>[]),
      fetchJSON("/projects", { finance:false }).catch(()=>[]),
      fetchJSON("/users", { finance:false }).catch(()=>({})),
      fetchJSON(`/reports/summary?from=${new Date(currentYear(),0,1).getTime()}&to=${Date.now()}`, { finance:false }).catch(()=>null),
      fetchJSON("/catalog"),
      fetchJSON("/finance/received").catch(()=>[])
    ]);
    if(revision!==dataRevision||session.signal.aborted)return;
    state.settings = { ...defaultSettings(), ...(settings || {}) };
    state.docs = Array.isArray(docs) ? docs.filter(d=>d&&typeof d==="object") : [];
    state.customers = Array.isArray(customers) ? customers : [];
    state.services = Array.isArray(services) ? services : [];
    state.materialPrices = materialPrices || { byId:{} };
    state.materials = Array.isArray(materials) ? materials : [];
    state.catalog = catalog;
    state.projects = Array.isArray(projects) ? projects : [];
    state.users = users || {};
    state.reports = reports;
    state.received=Array.isArray(received)?received:[];
    hydrateSelects();
    if(!draftLoaded){loadDraft();draftLoaded=true;}
    renderAll();
    await Promise.all([window.HTSettlements.load(),window.HTV5.load(),window.HTInbound.load(),loadViewHistory(currentView)]);
    if(revision===dataRevision&&!session.signal.aborted)watchCatalog();
  }

  function hydrateSelects(){
    $("#docType").innerHTML = `<option value="">Izberi dokument …</option>` + DOC_TYPES.map(([v,l])=>`<option value="${v}">${l}</option>`).join("") + `<option value="payslip">Plačilna lista</option>`;
    $("#docFilterType").innerHTML = `<option value="all">Vsi tipi</option>` + DOC_TYPES.map(([v,l])=>`<option value="${v}">${l}</option>`).join("");
    $("#docStatus").innerHTML = STATUSES.map(s=>`<option>${s}</option>`).join("");
    $("#docFilterStatus").innerHTML = `<option value="all">Vsi statusi</option>` + STATUSES.map(s=>`<option>${s}</option>`).join("");
    $("#vatMode").innerHTML = VAT_MODES.map(([v,l])=>`<option value="${v}">${l}</option>`).join("");
    $("#payrollMonth").value ||= currentMonth();
  }
  function renderAll(){
    [renderBuilderRefs,renderBuilder,renderDashboard,renderDocs,renderCustomers,...(currentView==='catalog'?[renderCatalog]:[]),...(currentView==='payments'?[renderPayments]:[]),renderVat,renderSettings,...(currentView==='bank'?[renderBank]:[]),renderReceived].forEach(fn=>{try{fn();}catch(error){console.error("Finance render failed",error);}});
  }

  let projectFinance;
  const hasPartial=row=>row?.status==='Delno plačano'||!!(row?.paidAmount>0&&row?.remaining>0);
  const remaining=row=>row?.remaining!=null?toNum(row.remaining):isPaid(row)?0:toNum(row?.amount??row?.totals?.gross);
  const paidDetails=row=>hasPartial(row)||row?.bankPayments?.length?
    '<small>Plačano '+money(row.paidAmount)+' · Preostane '+money(remaining(row))+'</small>':'';
  async function saveTransactions(rows=state.transactions){
    const stored=await fetchJSON('/finance/transactions',{method:'PUT',body:rows});
    state.transactions=Array.isArray(stored)?stored:rows;
    await projectFinance.reload();
    renderPayments();
  }
  async function saveReceived(rows=state.received){
    state.received=await fetchJSON('/finance/received',{method:'PUT',body:rows});
    renderReceived();renderDashboard();
    if(currentView==='costs')await projectFinance.loadCosts();
  }
  function openBankAccount(a={}){openEntity(a.id?'Račun in stanje':'Dodaj račun / gotovino',[{id:'baName',label:'Naziv',value:a.name},{id:'baBank',label:'Banka',value:a.bankName},{id:'baIban',label:'Lastni IBAN',value:a.accountIban},{id:'baCard',label:'Zadnje 4 številke kartice',value:a.cardLast4},{id:'baCurrency',label:'Valuta',value:a.currency||'EUR'},{id:'baKind',label:'Vrsta',value:a.kind||'bank'},{id:'baOpening',label:'Začetno stanje ob začetku dneva (tudi 0)',value:''},{id:'baOpeningDate',label:'Datum začetnega stanja',type:'date',value:''},{id:'baCompleteThrough',label:'Potrjujem popoln promet od začetnega stanja do vključno',type:'date',value:''},{id:'baBalance',label:'Stanje ob koncu dneva (dolg je negativen)',value:''},{id:'baDate',label:'Datum stanja',type:'date',value:today()},{id:'baLinked',label:'Kartica uporablja sredstva računa',value:''}],async()=>{state.bankSummary=await fetchJSON('/finance/accounts',{method:'POST',body:{id:a.id,name:$('#baName').value,bankName:$('#baBank').value,accountIban:$('#baIban').value,cardLast4:$('#baCard').value,currency:$('#baCurrency').value,kind:$('#baKind').value,openingBalance:$('#baOpening').value,openingDate:$('#baOpeningDate').value,completeThrough:$('#baCompleteThrough').value,closingBalance:$('#baBalance').value,balanceDate:$('#baDate').value,linkedAccountId:$('#baLinked').value}});await projectFinance.reload();});$('#baKind').outerHTML=`<select id="baKind"><option value="bank">Bančni račun</option><option value="card">Samostojna kartica</option><option value="cash">Gotovina</option></select>`;$('#baKind').value=a.kind||'bank';$('#baLinked').outerHTML='<select id="baLinked"><option value="">Samostojna kartica (ni vezana na račun)</option>'+(state.bankSummary?.accounts||[]).filter(x=>x.id!==a.id&&!x.archivedAt&&!x.linkedAccountId&&x.currency===(a.currency||'EUR')).map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')+'</select>';$('#baLinked').value=a.linkedAccountId||'';const toggleLinked=()=>{const card=$('#baKind').value==='card';$('#baLinked').closest('label').hidden=!card;$('#baLinked').disabled=!card;if(!card)$('#baLinked').value='';};$('#baKind').onchange=toggleLinked;toggleLinked();if(a.id){$('#baIban').readOnly=true;$('#baCard').readOnly=true;$('#baCurrency').readOnly=true;}}
  $('#addBankAccount')?.addEventListener('click',()=>openBankAccount());document.addEventListener('click',e=>{const b=e.target.closest('[data-edit-bank-account]');if(b)openBankAccount(state.bankSummary.accounts.find(a=>a.id===b.dataset.editBankAccount));});
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-archive-bank-account],[data-restore-bank-account]');if(!b)return;const archived=!!b.dataset.archiveBankAccount,id=b.dataset.archiveBankAccount||b.dataset.restoreBankAccount;if(!confirm(archived?'Arhiviram račun? Izločen bo iz aktivnega stanja; vse transakcije in povezave se ohranijo.':'Ponovno aktiviram račun in ga vključim v aktivno stanje?'))return;b.disabled=true;try{state.bankSummary=await fetchJSON('/finance/accounts/'+encodeURIComponent(id)+'/archive',{method:'PATCH',body:{archived,confirmed:true}});await projectFinance.reload();toast(archived?'Račun arhiviran.':'Račun ponovno aktiven.');}catch(e){toast(e.message,true);}finally{b.disabled=false;}});
  function renderBank(){projectFinance?.bankBalances();
    const body=$('#txBody'); if(!body)return; const q=$('#bankSearch')?.value||'',account=$('#bankFilterAccount')?.value||'',direction=$('#bankFilterDirection')?.value||'',rows=(projectFinance?.bankRows()||[]).filter(t=>(!account||t.accountId===account)&&(!direction||t.type===direction)&&searchLocalMatch(q,[t.description,t.payerPayee,t.purpose,t.reference,t.iban,t.date,t.amount, state.docs.find(d=>d.id===t.linkedDocId)?.customer?.name,state.received.find(d=>d.id===t.linkedReceivedId)?.supplier])).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    if($('#bankFilterCount'))$('#bankFilterCount').textContent=rows.length+' / '+state.transactions.length+' transakcij';
    body.innerHTML=rows.map(t=>{ const d=state.docs.find(x=>x.id===t.linkedDocId), r=state.received.find(x=>x.id===t.linkedReceivedId); const link=d?('Račun '+(d.no||'')):r?('Prejeti '+(r.no||r.supplier||'')):t.matchStatus==='review'?'Predlog za pregled':'Nepovezano'; return `<tr data-tx-row="${esc(t.id)}"><td>${esc(displayDate(t.date))}</td><td>${esc(t.description)}<small>${esc(t.payerPayee||'')}${t.reference?' · '+esc(t.reference):''}</small></td><td><select data-tx-account="${esc(t.id)}" ${t.matchEvidence?.fxPayment?"disabled":""}><option value="">Izberi lastni račun</option>${(state.bankSummary?.accounts||[]).filter(a=>a.currency===(t.currency||'EUR')&&(!a.archivedAt||a.id===t.accountId)).map(a=>`<option value="${esc(a.id)}" ${a.id===t.accountId?'selected':''}>${esc(a.name)}</option>`).join('')}</select><small>${esc(t.category||'')}</small></td><td>${t.type==='out'?'Odliv':'Priliv'}</td><td>${esc(link)}<small>${esc(projectFinance?.scope(d||r||t)||"")}</small>${paidDetails(d||r)}${d||r?projectFinance?.original(d||r,!!d):""}</td><td class="num">${transactionMoney(t)}</td><td>${!t.linkedDocId&&!t.linkedReceivedId?`<button class="btn" data-link-tx="${esc(t.id)}">Poveži</button><button type="button" class="btn" data-assign-tx="${esc(t.id)}">Projekt</button>`:""}${t.matchEvidence?.fxPayment||d||r?"":`<button class="icon-btn btn-danger" data-del-tx="${esc(t.id)}"><i class="fa-solid fa-trash"></i></button>`}</td></tr>`;}).join('')||'<tr><td colspan="7">Ni transakcij.</td></tr>';
    body.querySelectorAll('[data-tx-account]').forEach(el=>el.onchange=async()=>{
      const tx=state.transactions.find(t=>t.id===el.dataset.txAccount);
      try{await saveTransactions(state.transactions.map(t=>t===tx?{...t,accountId:el.value}:t));}
      catch(e){el.value=tx.accountId||'';toast(e.message,true);}
    });
  }
  const displayDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))?v.split('-').reverse().join('.'):String(v||'—');
  const receivedOpen=r=>!isPaid(r)&&!isCancelled(r);
  const receivedOverdue=r=>receivedOpen(r)&&/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate||'')&&r.dueDate<today();
  function fxDetails(r){
    const fx=r.fx,p=r.fxPayment;
    if(!fx)return '';
    return `<small>Izvirnik ${qty(fx.amount)} ${esc(fx.currency)} · 1 EUR = ${esc(fx.rate)} ${esc(fx.currency)} · ${esc(displayDate(fx.date))} · ${esc(fx.source)}</small>`+
      (p?`<small>Plačilo ${money(p.paidEUR)} · Tečajna razlika ${money(p.differenceEUR)} · Provizija ${money(p.feeEUR)} · Odliv ${money(p.debitedEUR)}</small>`:
      '<small>Plačilo potrdi v Banki</small>');
  }
  function renderReceived(){ const body=$('#receivedBody'); if(!body)return; const filter=$('#receivedFilter')?.value||'all';body.innerHTML=[...state.received].filter(r=>filter==='all'||filter==='open'&&receivedOpen(r)||filter==='overdue'&&receivedOverdue(r)||filter==='paid'&&isPaid(r)).sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>{const reviewed=r.status!=='Za pregled'&&r.reviewed!==false;return `<tr><td>${esc(displayDate(r.date))}</td><td>${esc(r.supplier)}</td><td>${esc(r.no||'')}</td><td class="${receivedOverdue(r)?'validation':''}">${esc(displayDate(r.dueDate))}</td><td>${esc(projectFinance?.scope(r)||'—')}</td><td><span class="pill ${isPaid(r)?'ok':receivedOverdue(r)?'bad':'warn'}">${esc(!reviewed?'Za pregled':hasPartial(r)?'Delno plačano':receivedOverdue(r)?'Zapadlo':r.status||'Odprto')}</span>${paidDetails(r)}${isPaid(r)&&(r.paidDate||r.paidAt)?`<small>${esc(displayDate(r.paidDate||r.paidAt))}</small>`:''}</td><td class="num">${money(r.amount)}${fxDetails(r)}</td><td><div class="received-actions">${projectFinance?.original(r)||""}${r.fx?`<button type="button" class="btn" data-go-view="bank">Banka</button>`:`${reviewed&&receivedOpen(r)&&!hasPartial(r)?`<button class="btn received-pay" data-paid-rec="${esc(r.id)}"><i class="fa-solid fa-check"></i> Plačano</button>`:''}<button class="${reviewed?'icon-btn':'btn'}" title="${reviewed?'Uredi':'Preglej'}" aria-label="${reviewed?'Uredi':'Preglej'}" data-edit-rec="${esc(r.id)}">${reviewed?'<i class="fa-solid fa-pen"></i>':'Preglej'}</button><button class="icon-btn received-delete" ${r.bankPayments?.length?'disabled':''} title="Izbriši" aria-label="Izbriši" data-del-rec="${esc(r.id)}"><i class="fa-solid fa-trash"></i></button>`}</div></td></tr>`;}).join('')||'<tr><td colspan="8">Ni prejetih računov za izbrani filter.</td></tr>'; }
  document.addEventListener('change',e=>{if(e.target.id==='receivedFilter')renderReceived();});
  document.addEventListener('click',e=>{const b=e.target.closest('[data-received-filter]');if(!b)return;$('#receivedFilter').value=b.dataset.receivedFilter;switchView('received');renderReceived();});
  function bestCatalogMatch(text){ const words=String(text).toLowerCase().split(/[^a-zčšž0-9]+/).filter(w=>w.length>2); let best=null,score=0; for(const o of priceOptions()){ const hay=(o.desc||o.label).toLowerCase(); const sc=words.reduce((n,w)=>n+(hay.includes(w)?1:0),0); if(sc>score){score=sc;best=o;} } return score?best:null; }

  function listedPrice(){for(const value of arguments){if(value==null||value==="")continue;const n=Number(String(value).replace(",","."));if(Number.isFinite(n))return n;}return null;}
  function materialPrice(m){ return listedPrice(m.price, state.materialPrices?.byId?.[m.id]); }
  function catalogUsageIndex(){
    const map=new Map();
    const docs=state.docs.slice().sort((a,b)=>String(b.date||b.updatedAt||'').localeCompare(String(a.date||a.updatedAt||'')));
    docs.forEach((doc,rank)=>{(doc.items||[]).forEach(item=>{
      if(!item?.refId) return;
      const key=String(item.refKind||'')+'|'+String(item.refId);
      const cur=map.get(key)||{count:0,lastRank:1e9};
      cur.count+=1; if(rank<cur.lastRank) cur.lastRank=rank; map.set(key,cur);
    });});
    return map;
  }
  function priceOptions(){
    const usage=catalogUsageIndex();
    const use=(kind,id)=>usage.get(kind+'|'+String(id))||{count:0,lastRank:1e9};
    if(Array.isArray(state.catalog?.items))return state.catalog.items.map(c=>{const kind=c.kind==='MATERIAL'?'material':'service',id=c.materialId||c.serviceId||c.id,name=String(c.name||c.desc||c.title||'').trim();return {kind,id,label:`[${c.kind==='MATERIAL'?'M':'S'}] ${name}`,desc:name,category:c.category||'',description:c.description||'',uom:c.uom||'kos',price:listedPrice(c.activePrice),vat:toNum(c.vat??state.settings.defaultVat??22),priceTiers:Array.isArray(c.priceTiers)?c.priceTiers:[],catalogId:c.id,usage:use(kind,id)};}).sort((a,b)=>a.label.localeCompare(b.label));
    const services = state.services.map(s => ({ kind:"service", id:s.id, label:`[S] ${s.name}`, desc:s.name, category:s.category||'', uom:s.uom || "h", price:listedPrice(s.price), vat:toNum(s.vat ?? state.settings.defaultVat ?? 22), usage:use('service',s.id) }));
    const materials = state.materials.map(m => ({ kind:"material", id:m.id, label:`[M] ${m.name}`, desc:m.name, category:m.category||'', uom:m.uom || "kos", price:materialPrice(m), vat:toNum(state.settings.defaultVat || 22), usage:use('material',m.id) }));
    return [...services, ...materials].sort((a,b)=>a.label.localeCompare(b.label));
  }
  function siVatId(value){return /^SI\d{8}$/i.test(String(value||'').replace(/\s/g,''));}
  function suggestVat(customer){
    const work=$('#builderReverse')?.checked || state.settings.vatBusinessType==='construction';
    const issuerSi=siVatId(state.settings.companyVat)||$('#builderIssuer')?.value==='regular-si';
    const customerSi=siVatId(customer?.vatId)&&(customer?.vatPayer||customer?.vatStatus==='regular-si'||$('#builderRecipient')?.value==='regular-si');
    if(work && issuerSi && customerSi) return 'reverse';
    if($('#builderHousing')?.checked) return 'reduced';
    return 'standard';
  }
  function resolveDdvClause(mode){
    if(mode === "mixed") return formDoc.ddvClause || "DDV se preveri po postavkah pred izdajo.";
    if(mode === "reverse") return state.settings.reverseText || defaultSettings().reverseText;
    if(mode === "zero" || mode === "exempt") return state.settings.zeroText || defaultSettings().zeroText;
    return state.settings.vatText || defaultSettings().vatText;
  }
  function recalcItem(row){
    return HTFinanceCalc.browserLine(row);
  }
  function calcTotals(items=state.items){
    return HTFinanceCalc.browserTotals(items);
  }
  function vatBreakdown(items=state.items){
    const map = new Map();
    items.forEach(row => {
      const rate = String(toNum(row.vat));
      const r = recalcItem(row);
      const cur = map.get(rate) || { rate, net:0, vat:0, gross:0 };
      cur.net += r.net; cur.vat += r.vat; cur.gross += r.gross;
      map.set(rate, cur);
    });
    return [...map.values()].sort((a,b)=>toNum(b.rate)-toNum(a.rate));
  }

  function emptyDoc(){
    const payDays = toNum(state.settings.paymentDays ?? 8);
    return {
      id:null, type:"", preparationMode:"auto", status:"Osnutek", no:"", date:today(), dueDate:addDays(today(), payDays),
      serviceDate:today(), serviceRange:{ from:today(), to:"" }, vatConfirmed:false, advancesConfirmed:false, issuePlace:"Kamnik", payMethod:state.settings.payMethod || "TRR",
      customer:{}, project:"", projectId:"", referenceDocId:"", vatMode:"standard", notes:""
    };
  }
  let formDoc = emptyDoc();
  let showDocumentErrors=false;
  function customerProjectIds(customer){ return Array.isArray(customer?.projectIds) ? customer.projectIds.map(String) : []; }
  function renderProjectOptions(customerId, selected=""){
    const c=state.customers.find(x=>String(x.id)===String(customerId));
    const ids=customerProjectIds(c);
    const list=ids.length ? state.projects.filter(p=>ids.includes(String(p.id))) : state.projects;
    $("#projectSelect").innerHTML = `<option value="">Izberi projekt</option>` + list.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    if(selected && list.some(p=>String(p.id)===String(selected))) $("#projectSelect").value=selected;
  }
  function vatDecision(customer){
    const mode=suggestVat(customer);
    if(mode==='reverse') return {mode:'reverse', reason:'76.a člen velja le med dvema slovenskima zavezancema pri gradbenih delih.', rate:0};
    if(mode==='reduced') return {mode:'standard', reason:'Nižja stopnja 9,5 %.', rate:9.5};
    return {mode:'standard', reason:'Splošna stopnja 22 %. Tuj DDV ID ne vklopi 76.a.', rate:22};
  }
  function renderBuilderRefs(){
    $("#customerSelect").innerHTML = `<option value="">Izberi stranko</option>` + state.customers.slice().sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""))).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}${c.vatId ? " ("+esc(c.vatId)+")" : ""}</option>`).join("");
    renderProjectOptions(formDoc.customer?.id || "", formDoc.projectId || "");
    const refDocs = state.docs.filter(d => d && normalizeType(d.type) === "invoice" && officialStatus(d.status));
    $("#referenceDoc").innerHTML = `<option value="">Brez vezave</option>` + refDocs.map(d=>`<option value="${esc(d.id)}">${esc(d.no || "")} - ${esc(d.customer?.name || "")} (${money(d.totals?.gross)})</option>`).join("");
  }
  function eInvoiceView(doc){
    if(doc?.type!=='invoice'||doc.external||doc.importedOriginal||isCancelled(doc))return null;
    if(!officialStatus(doc.status))return {draft:true,label:doc.eInvoiceRequested?'E-račun · XML obvezen ob izdaji':''};
    if(doc.eInvoice?.status==='ready')return {download:true,label:'E-račun · Pripravljen · ni poslan'};
    if(doc.eInvoice?.status==='unavailable'){
      const reason=doc.eInvoice.reason||'Za ta račun ni mogoče pripraviti XML.';
      return {label:'E-račun ni na voljo. '+reason};
    }
    // Older issued documents have no stored XML state. Keep the existing export on demand.
    if(doc.legalSnapshot&&['Izdano','Plačano','Delno plačano','Poslano','Zapadlo','Arhivirano'].includes(doc.status)){
      return {download:true,label:'E-račun · XML se pripravi ob prenosu'};
    }
    return null;
  }
  function renderEInvoice(){
    const panel=$('#eInvoicePanel');
    if(!panel)return;
    const saved=state.docs.find(d=>d.id===formDoc.id);
    const view=formDoc.type!=='invoice'||formDoc.external?null:eInvoiceView(saved&&officialStatus(saved.status)?saved:{...formDoc,status:'Osnutek'});
    panel.classList.toggle('hidden',!view);
    const choice=$('#eInvoiceRequested');
    choice.checked=!!view?.draft&&formDoc.eInvoiceRequested===true;
    choice.disabled=!view?.draft;
    $('#eInvoiceChoice').classList.toggle('hidden',!view?.draft);
    $('#eInvoiceError').classList.add('hidden');
    const status=$('#eInvoiceStatus');
    status.textContent=view&&!view.draft?view.label:'';
    status.classList.toggle('hidden',!status.textContent);
    const download=$('#eInvoiceDownload');
    download.classList.toggle('hidden',!view?.download);
    if(view?.download)download.dataset.invoiceXml=saved.id;
    else delete download.dataset.invoiceXml;
  }
  function eInvoiceWarning(){
    const node=$('#eInvoiceWarning');
    if(!node||formDoc.type!=='invoice')return;
    const issues=[];
    let note='';
    if($('#eInvoiceRequested').checked){
      const lines=state.items.filter(row=>row.type!=='section');
      if($('#builderAdvances').selectedOptions.length||lines.some(r=>r.advanceDeduction))issues.push('odbitka avansa');
      const mode=$('#vatMode').value;
      if(mode==='reverse'||$('#builderReverse').checked||lines.some(r=>r.reverseCharge)){
        note='Pri obrnjeni davčni obveznosti po 76.a členu strežnik pred izdajo preveri potrjene podatke o DDV.';
      }
      if(['zero','exempt'].includes(mode)||(!note&&lines.some(r=>String(r.vat)==='0')))issues.push('posebne obravnave DDV');
      if((formDoc.currency||'EUR')!=='EUR'||($('#builderCountry').value||'SI')!=='SI')issues.push('tuje države ali valute');
      if(String(formDoc.payMethod||'TRR').trim().toUpperCase()!=='TRR')issues.push('plačila brez nakazila na TRR');
    }
    node.textContent=issues.length?'XML za ta račun ni podprt zaradi '+issues.join(', ')+'. Preveri podatke pred izdajo.':note;
    node.classList.toggle('warning',issues.length>0);
    node.classList.toggle('hidden',!node.textContent);
  }
  function eInvoiceError(message){
    $('#docNo').value='';
    $('#docStatus').value='Osnutek';
    scheduleDraft();
    const error=$('#eInvoiceError');
    error.textContent='Račun ni bil izdan. '+(message||'Preveri podatke za pripravo e-računa.');
    error.classList.remove('hidden');
    error.scrollIntoView({block:'center'});
  }
  function renderBuilder(){
    $('#builderAdvances').innerHTML=state.docs.filter(d=>d&&d.type==='advance'&&['plačano','paid','poravnano'].includes(String(d.status||'').toLowerCase())&&d.customer?.id===formDoc.customer?.id&&String(d.projectId||'')===String(formDoc.projectId||'')&&(!formDoc.referenceDocId||!d.referenceDocId||d.referenceDocId===formDoc.referenceDocId)&&!state.docs.some(x=>x.type==='invoice'&&x.id!==formDoc.id&&!/^storn/i.test(x.status||'')&&x.advanceDocIds?.includes(d.id))).map(d=>`<option value="${esc(d.id)}" ${(formDoc.advanceDocIds||[]).includes(d.id)?'selected':''}>${esc(d.no||'Avans')} · ${money(d.totals?.gross)}</option>`).join('');
    $('#builderTaxReason').value=formDoc.taxManualReason||'';$('#builderTaxManual').checked=formDoc.taxManualConfirmed===true;
    const tax=formDoc.taxProfile||{};
    $$('[name="builderSupplyType"]').forEach(el=>el.checked=el.value===(tax.supplyType||''));
    $('#builderIssuer').value=tax.issuerStatus||state.settings.vatIssuerStatus||'';
    $('#builderRecipient').value=tax.recipientStatus||formDoc.customer?.vatStatus||'unverified';$('#builderCountry').value=tax.country||'SI';
    $('#builderReverse').checked=tax.construction76a===true;$('#builderHousing').checked=tax.housingReducedConfirmed===true;
    $("#builderHeading").textContent = formDoc.type ? (editingDocId ? "Urejanje: " : "Priprava: ")+docTypeLabel(formDoc.type) : "Nov dokument";
    $("#docType").value = formDoc.type || "";
    $("#docStatus").value = formDoc.status || "Osnutek";
    $("#docNo").value = formDoc.no || "";
    renderEInvoice();
    $("#docDate").value = formDoc.date || today();
    $("#dueDate").value = formDoc.dueDate || "";
    $("#advancePaidDate").value=formDoc.paidDate||"";
    $("#serviceDate").value = formDoc.serviceDate || "";
    $("#serviceFrom").value = formDoc.serviceDate || formDoc.serviceRange?.from || "";
    $("#serviceTo").value = formDoc.serviceRange?.to || "";
    if(formDoc.serviceRange?.to) formDoc.serviceRangeOn=true;
    const rangeOn=formDoc.serviceRangeOn===true;
    $("#serviceToField")?.classList.toggle("hidden", !rangeOn);
    if($("#serviceRangeToggle")) $("#serviceRangeToggle").textContent=rangeOn?"Skrij razpon":"+ Razpon";
    if($("#advancePercentField")) $("#advancePercentField").hidden=normalizeType($("#docType").value)!=="proforma";
    $("#issuePlace").value = formDoc.issuePlace || "";
    const method=formDoc.type==='invoice'&&formDoc.payMethod||'TRR';
    const payment=$('#payMethod');
    payment.querySelector?.('[data-saved-method]')?.remove();
    if(method!=='TRR'){
      const option=new Option(method,method);
      option.dataset.savedMethod='1';
      payment.add(option);
    }
    payment.value=method;
    rememberCustomerOption(); $("#customerSelect").value = formDoc.customer?.id || "";
    if(formDoc.type==='proforma'&&canManageMaterials())renderProjectOptions(formDoc.customer?.id||'',formDoc.projectId||'');
    $("#projectSelect").value = formDoc.projectId || "";
    projectFinance?.documentObject(formDoc);
    window.HTProformaAgreement?.render(formDoc);
    if($("#propertyAddress"))$("#propertyAddress").value=formDoc.propertyAddress||"";
    if($("#paymentDays"))$("#paymentDays").value=formDoc.paymentDays??state.settings.paymentDays??8;
    if($("#advancePercent"))$("#advancePercent").value=formDoc.advancePercent??"";
    showNumberPreview();
    $("#referenceDoc").value = formDoc.referenceDocId || "";
    $("#vatMode").value = formDoc.vatMode || "standard";
    $("#notes").value = formDoc.notes || "";
    $$(".service-field").forEach(el => el.classList.toggle("hidden", !["invoice","credit"].includes(normalizeType($("#docType").value))));
    renderItems({building:true});
    renderIssueChecks();
    $('#worklistPanel')?.classList.toggle('hidden', !['offer','proforma'].includes(normalizeType($('#docType').value)));
    window.HTDocumentWorkflow?.render(formDoc);
    if(window.HTObracunEditor){const host=$("#obracunEditor");if(host){const internal=normalizeType(formDoc.type)==="internal";const custom=internal&&($("#settleKind").value==="custom"||!!formDoc.obracun?.id);host.classList.toggle("hidden",!custom);if(custom){
        const body=$("#obracunEditorBody");
        if(body._owner!==formDoc.obracun||!body._record)HTObracunEditor.render(body,formDoc.obracun||{mode:"custom",periodFrom:$("#settleFrom").value,periodTo:$("#settleTo").value});
      }else HTObracunEditor.clearPreview?.();}}
    clearTimeout(legalTimer);legalGeneration++;
    if(window.HTFinanceLegal){HTFinanceLegal.fillHousing(formDoc);HTFinanceLegal.lockForm(document.getElementById("docForm"),formDoc);}
    renderBillingDisplay();
    $("#vatMode").disabled=formDoc.type==="advance"&&!!formDoc.referenceDocId;
    renderProjectChain();
    const sourceLink=$("#advanceSourceLink"); if(sourceLink){const offerNo=formDoc.sourceOfferNo||""; const offerId=formDoc.sourceOfferId||""; sourceLink.textContent=normalizeType(formDoc.type)==="advance"&&(offerNo||offerId)?("Vezano na ponudbo "+(offerNo||offerId)+(formDoc.sourceDocumentNo&&formDoc.sourceDocumentNo!==offerNo?" · podlaga "+formDoc.sourceDocumentNo:"")):"";}
  }
  function advanceSummary(rows){
    const groups=new Map();
    for(const row of HTFinanceCalc.dedupeAdvanceLines(rows).filter(r=>r.advanceDeduction)){
      const id=row.sourceAdvanceDocId||row.sourceAdvanceDocNo||row.id;
      if(!groups.has(id))groups.set(id,{label:'Plačani avans '+(row.sourceAdvanceDocNo||'brez številke')+(row.sourceAdvancePaidDate?' · '+row.sourceAdvancePaidDate:''),items:[]});
      groups.get(id).items.push(row);
    }
    return [...groups.values()].map(g=>({label:g.label,amount:HTFinanceCalc.documentTotals(g.items).gross}));
  }
  function renderBillingDisplay(){
    window.HTBillableSettlements?.render?.({...formDoc,items:state.items},state.docs.find(d=>d.id===formDoc.id));
  }
  function renderItems(options={}){
    if(options.rerender!==false) window.HTDocumentItems.render();
    if(!options.building)renderBillingDisplay();
    const totals = HTFinanceCalc.documentTotals(state.items);
    $("#sumNet").textContent = money(totals.net);
    $("#sumVat").textContent = money(totals.vat);
    $("#sumGross").textContent = money(totals.gross);
    const paid=$("#advanceBreakdown");
    if(paid){
      paid.replaceChildren();paid.hidden=!state.items.some(r=>r.advanceDeduction);
      if(!paid.hidden){
        sheetPair(paid,"Skupaj pred odštetjem",money(HTFinanceCalc.documentTotals(state.items.filter(r=>!r.advanceDeduction)).gross));
        for(const entry of advanceSummary(state.items))sheetPair(paid,entry.label,money(entry.amount));
        sheetPair(paid,"Preostanek za plačilo",money(totals.gross),"sheet-total");
      }
    }
    const breakdown=$('#sumVatBreakdown');if(breakdown)breakdown.textContent=(totals.vatBreakdown||[]).map(r=>r.reverseCharge?`76.a ${r.rate} % osnova ${money(r.net)}, informativni DDV ${money(r.informativeVat)}`:`${r.rate} % osnova ${money(r.net)}, DDV ${money(r.vat)}`).join(' · ')+(totals.reverseChargeVat?` · informativni DDV 76.a ${money(totals.reverseChargeVat)}`:'');
    validate();
    renderIssueChecks();
  }
  function collectForm(){
    const personEmail=$('#docType').value==='internal'?$('#builderPersonSelect').value:'';
    const person=state.users[personEmail];
    const selectedCustomerId=$("#customerSelect").value; const listedCustomer=state.customers.find(c => String(c.id)===String(selectedCustomerId)); const savedCustomer=formDoc.customer&&String(formDoc.customer.id)===String(selectedCustomerId)?formDoc.customer:null; const customer = person?{id:personEmail,name:person.name||personEmail}:(listedCustomer||savedCustomer||{});
    const project = state.projects.find(p => p.id === $("#projectSelect").value) || null;
    const type = $("#docType").value ? normalizeType($("#docType").value) : "";
    const totals = HTFinanceCalc.documentTotals(state.items);
    const vatMode = $("#vatMode").value;
    return {
      id: editingDocId || formDoc.id || uid(),
      ...(type==='invoice'?{eInvoiceRequested:$('#eInvoiceRequested')?.checked===true}:{}),
      type, personEmail, ...(formDoc.optionalItems?.length?{optionalItems:formDoc.optionalItems}:{}), preparationQuestions:formDoc.preparationQuestions||[], preparationMode:(()=>{const radios=document.querySelectorAll('[name="documentMode"]'); const picked=radios.length?window.HTDocumentWorkflow?.mode?.():""; if(picked==='manual'||picked==='auto') return picked; return formDoc.preparationMode==='manual'?'manual':'auto';})(), status: $("#docStatus").value, no: $("#docNo").value.trim(), date: $("#docDate").value || today(),
      dueDate: type==="advance"?"":($("#dueDate").value || ""), dueDateManual:formDoc.dueDateManual===true, paidDate:type==="advance"?($("#advancePaidDate").value||""):formDoc.paidDate, serviceDate: type==="advance"?"":($("#serviceDate").value || ""),
      serviceRangeOn:formDoc.serviceRangeOn===true, serviceRange:{ from: $("#serviceDate").value || "", to: formDoc.serviceRangeOn===true?($("#serviceTo").value || ""):"" },
      issuePlace: $("#issuePlace").value || "", payMethod: type==="invoice"?($("#payMethod").value||formDoc.payMethod||"TRR"):"TRR", propertyAddress:$("#propertyAddress")?.value||"", paymentDays:$("#paymentDays")?.value||"", advancePercent:type==="proforma"?($("#advancePercent")?.value??""):(formDoc.advancePercent??""),
      customer: customer.id ? { id:customer.id, name:customer.name, address:customer.address, post:customer.post, vatId:customer.vatId, vatStatus:customer.vatStatus,country:customer.country,vatPayer:!!customer.vatPayer, reverseCharge:!!customer.reverseCharge } : {},
      projectId: project?.id || "", project: project?.name || "",
      ...(project&&['invoice','offer','credit','advance'].includes(type)&&project.id===formDoc.projectId&&$('#documentObject')?.value?{objectId:$('#documentObject').value}:{}),
      ...window.HTProformaAgreement?.collect(type,formDoc),
      referenceDocId: type==="credit"?($("#referenceDoc").value || ""):(formDoc.referenceDocId||""), sourceDocumentNo:type==="credit"?(state.docs.find(x=>x.id===$("#referenceDoc").value)?.no||""):(formDoc.sourceDocumentNo||""), advanceAmount:formDoc.advanceAmount, advanceAmountMode:formDoc.advanceAmountMode, vatMode, ddvClause: resolveDdvClause(vatMode),
      notes: $("#notes").value || "", title:formDoc.title||"", subject:formDoc.subject||"", items: state.items.map(row=>({ ...row, net:recalcItem(row).net })),
      taxManualConfirmed:$('#builderTaxManual').checked,taxManualReason:$('#builderTaxReason').value,
      advanceDocIds:[...$('#builderAdvances').selectedOptions].map(o=>o.value),
      sourceKey:formDoc.sourceKey,sourceOfferId:formDoc.sourceOfferId||"",sourceOfferNo:formDoc.sourceOfferNo||"",sourcePziId:formDoc.sourcePziId,vatConfirmed:formDoc.vatConfirmed===true,advancesConfirmed:formDoc.advancesConfirmed===true,
      taxProfile:{supplyType:$('[name="builderSupplyType"]:checked')?.value||'',issuerStatus:$('#builderIssuer').value,recipientStatus:$('#builderRecipient').value,country:$('#builderCountry').value,construction76a:$('#builderReverse').checked,housingReducedConfirmed:$('#builderHousing').checked},
      context:window.HTFinanceLegal?{...(typeof formDoc.context?.partOfConstruction==='boolean'?{partOfConstruction:formDoc.context.partOfConstruction}:{}),...HTFinanceLegal.readHousing()}:(formDoc.context||{}),
      ...($("#paymentReference")?.value.trim()?{paymentReference:$("#paymentReference").value.trim()}:{}),
      ...(formDoc.currency?{currency:formDoc.currency}:{}),...(formDoc.language?{language:formDoc.language}:{}),
      createdAt:formDoc.createdAt??formDoc.ts??(editingDocId?(Date.parse(formDoc.date||'')||Date.now()):Date.now()),
      sourceSettlementId: formDoc.sourceSettlementId, sourceSettlementNo: formDoc.sourceSettlementNo,
      ...(type==='invoice'&&formDoc.sourceSettlementId&&formDoc.billingMode?{billingMode:formDoc.billingMode}:{}),
      billingVersion: formDoc.billingVersion,
      totals, sourceJobIds:journalIds(state.items), settingsSnapshot: state.settings, ts: formDoc.ts || Date.now(), updatedAt: Date.now()
    };
  }
  function validate(options={}){
    const d = collectForm();
    if(options.issuing){d.status=normalizeType(d.type)==="advance"?"Plačano":"Izdano";d.date=$("#docDate")?.value||"";}
    const missing = [];
    if(options.issuing&&window.HTFinanceCalc&&HTFinanceCalc.issueFieldErrors){for(const message of HTFinanceCalc.issueFieldErrors(d,{strict:true})) if(!missing.includes(message)) missing.push(message);}
    if(!d.type) missing.push("Izberi vrsto dokumenta.");
    if(officialStatus(d.status) && !d.no) missing.push("Za izdajo manjka številka dokumenta.");
    if(!d.date) missing.push("Manjka datum izdaje."); if(normalizeType(d.type)==="invoice" && !d.serviceDate) missing.push("Na računu manjka datum opravljene storitve."); if(d.type==="advance"&&(!d.paidDate||d.paidDate>d.date||d.paidDate>today())) missing.push("Vnesi datum prejetega plačila, najpozneje na datum izdaje."); if(payableDoc(d) && d.type!=="advance" && !d.dueDate) missing.push("Manjka rok plačila."); if((d.vatMode==="reverse"||$("#builderReverse")?.checked) && !String(d.propertyAddress||"").trim()) missing.push("Za 76.a člen vpiši naslov nepremičnine.");
    if(d.type!=="internal"&&!d.customer?.name) missing.push("Izberi stranko.");
    const lines=d.items.filter(i=>i.type!=='section');
    if(!lines.length) missing.push("Dodaj vsaj eno postavko.");
    if(lines.some(i => !String(i.name||i.desc||"").trim())) missing.push("Vsaka postavka mora imeti opis.");
    const unnamed=lines.filter(i=>i.price==null||i.price===""||!Number.isFinite(Number(i.price))); if(unnamed.length) missing.push("Brez cene: "+unnamed.map(i=>i.name||i.desc||"postavka").join(", ")+". Vnesi ceno pred izdajo."); if(lines.some(i=>Number.isFinite(Number(i.price))&&Number(i.price)<0&&!i.advanceDeduction)) missing.push("Cena ne sme biti negativna.");
    if(lines.some(i=>i.vat==null||i.vat==='')) missing.push("Preveri DDV pri vseh postavkah.");
    if(lines.some(i => toNum(i.qty)<=0)) missing.push("Količina mora biti večja od 0.");
    if(normalizeType(d.type)==="credit" && !d.referenceDocId) missing.push("Dobropis naj ima vezavo na originalni račun.");
    const validationBox=$("#validationBox"); if(validationBox){validationBox.replaceChildren(); if(showDocumentErrors) missing.forEach(message=>{const row=document.createElement("p"); row.textContent=message; validationBox.appendChild(row);});}
    return missing;
  }
  async function ensureNumberIfNeeded(d){
    if(!officialStatus(d.status) || d.no) return d;
    const r = await fetchJSON(`/finance/next-number?type=${encodeURIComponent(d.type)}&year=${encodeURIComponent(String(d.date || today()).slice(0,4))}`);
    d.no = r.no;
    $("#docNo").value = r.no;
    return d;
  }
  async function saveDocument({ issue=false } = {}){
    showDocumentErrors=true;
    // A draft save must never silently teach a new alias or a price.
    let d = collectForm();
    if(window.HTProformaAgreement&&!HTProformaAgreement.validate(d))return;
    const original=state.docs.find(x=>x.id===d.id);
    if(window.HTFinanceLegal&&HTFinanceLegal.isImmutable(original))return toast("Izdan ali arhiviran dokument je nespremenljiv. Uporabi dobropis ali drug popravek.",true);
    if(original&&officialStatus(original.status)&&["invoice","credit","advance"].includes(original.type))return toast("Izdanega davčnega dokumenta ni mogoče prepisati. Uporabi ustrezen popravek ali dobropis.",true);
    if(!issue&&!officialStatus(original?.status||"Osnutek")){
      d.status="Osnutek";d.no="";$("#docStatus").value=d.status;$("#docNo").value="";
    }
    if(issue && d.status === "Osnutek") d.status = d.type==="advance"?"Plačano":"Izdano";
    if(issue || officialStatus(d.status)) d = await ensureNumberIfNeeded(d);
    formDoc = d;
    const errs = validate({issuing:issue});
    if(issue){
      const sections=issueSections();
      const hard=sections.find(s=>s.score<70);
      const soft=!hard&&sections.find(s=>s.score<100);
      const block=hard||soft;
      if(block){
        renderIssueChecks();
        const node=document.querySelector(block.el);
        node?.scrollIntoView({block:"center"});
        node?.closest("section, details, .field, .document-items")?.classList.add("needs-review");
        return toast(hard?block.title+": dopolni pred izdajo.":"Potrdi predlog: "+block.title, true);
      }
    }
    if(issue && errs.length){return toast(errs[0], true);}
    if(issue&&window.HTFinanceLegal&&["invoice","proforma","advance","credit"].includes(d.type)){
      clearTimeout(legalTimer);legalGeneration++;
      const reference=$("#paymentReference")?.value.trim()||"";
      if(reference)d.paymentReference=reference;
      const refMsg=HTFinanceLegal.referenceMessage(reference);
      if(refMsg){HTFinanceLegal.renderCompliance($("#legalCheck"),{canIssue:false,blockers:[{message:refMsg}],warnings:[],legalClauses:[],totalsByRate:[]});return toast(refMsg,true);}
      try{
        const checked=await fetchJSON("/finance/v5/document-check",{method:"POST",body:HTFinanceLegal.payload(d,d.totals)});
        HTFinanceLegal.renderCompliance($("#legalCheck"),checked);
        if(checked&&checked.canIssue===false){if(!original||!officialStatus(original.status))d.status="Osnutek";const first=checked.blockers&&checked.blockers[0]&&checked.blockers[0].message;return toast(first||"Dokumenta ni dovoljeno izdati.",true);}
      }catch(e){const blocked=e.data&&e.data.documentCheck;if(blocked&&window.HTFinanceLegal)HTFinanceLegal.renderCompliance($("#legalCheck"),blocked);return toast((e.data&&e.data.message)||e.message||"Predizdajni pregled ni uspel.",true);}
    }
    if(!issue){const priceWarn=errs.find(e=>e.startsWith("Brez cene")); if(priceWarn) toast(priceWarn, true);}
    const docs = state.docs.slice();
    const idx = docs.findIndex(x => x.id === d.id);
    if(issue&&['invoice','credit','advance','proforma'].includes(d.type))d.previewTotals=d.totals;
    if(idx >= 0) docs[idx] = d; else docs.push(d);
    try{state.docs = await fetchJSON("/finance/docs", { method:"PUT", body:docs });}catch(e){
      if(e.status===422&&e.data?.error==="EINVOICE_INVALID")return eInvoiceError(e.data.message);
      if(e.data&&e.data.error==="LEGAL_BLOCKED"&&e.data.documentCheck&&window.HTFinanceLegal){HTFinanceLegal.renderCompliance($("#legalCheck"),e.data.documentCheck);const first=e.data.documentCheck.blockers&&e.data.documentCheck.blockers[0];return toast((first&&first.message)||e.data.message||"Dokumenta ni dovoljeno izdati.",true);}if(e.status===409)return toast(billingError(e),true); return toast(e.message||"Shranjevanje ni uspelo.", true);}
    editingDocId = d.id;
    formDoc=state.docs.find(x=>x.id===d.id)||d;state.items=formDoc.items.map(i=>({...i}));
    clearTimeout(draftTimer);localStorage.removeItem(draftKey);
    renderAll();
    await window.HTInbound.load().catch(()=>{});
    if(issue&&formDoc.eInvoice)$('#eInvoiceStatus')?.scrollIntoView?.({block:'center'});
    const archived=formDoc.pdfArchive;
    if(archived?.status==='archived')toast((issue?'Dokument':'Osnutek')+' je shranjen. PDF: '+archived.folder+'.');
    else toast('Podatki so shranjeni. PDF je pripravljen lokalno.',true);
  }
  function previewDocument(d=collectForm(), mode="builder"){
    if(mode !== "saved" || !d?.id) return openPreview();
    const q = "?mode=saved&id=" + encodeURIComponent(d.id);
    window.open("./docflow/document-preview.html" + q, "_blank", "noopener");
  }
  function canLeaveSettlement(){
    return !formDoc.obracun||window.HTObracunEditor?.canLeave?.()!==false;
  }
  function editDocument(id){
    const d = state.docs.find(x => x.id === id);
    if(!d||!canLeaveSettlement()) return;
    if(d.importedOriginal){openEntity('Uvoženi izvirni dokument',[{id:'imNo',label:'Številka',value:d.no},{id:'imCustomer',label:'Stranka',value:d.customer?.name},{id:'imDate',label:'Datum',value:displayDate(d.date)},{id:'imTotal',label:'Skupaj',value:money(d.totals?.gross)},{id:'imLines',label:'Potrjene postavke',type:'textarea',wide:true,value:(d.items||[]).map(i=>i.desc+' · '+i.qty+' '+i.uom+' × '+money(i.price)+' · DDV '+i.vat+' %').join('\n')}],async()=>{});$('#entityBody').querySelectorAll('input,textarea').forEach(el=>el.readOnly=true);$('#entitySave').textContent='Zapri';return;}
    editingDocId = d.id;
    formDoc = { ...emptyDoc(), ...d, type:normalizeType(d.type), dueDateManual:d.dueDateManual??!!d.dueDate };
    state.items = Array.isArray(d.items) ? d.items.map(x=>({ id:uid(), ...x })) : [];
    switchView("builder");
    renderBuilder();
  }
  function resetBuilder(type=""){
    showDocumentErrors=false;
    editingDocId = null;
    window.HTDocumentWorkflow?.resetEntry?.(); const requested=String(type||"").trim(); const kind=requested?normalizeType(requested):""; formDoc = ensureNewAdvancePaidDate({...emptyDoc(),id:uid(),type:DOC_TYPES.some(([value])=>value===kind)?kind:"",dueDateManual:false});
    state.items = [];
    window.HTSettlements?.reset?.();if($("#settleKind"))$("#settleKind").value="projects";
    renderBuilder();
    scheduleDraft();
  }
  let draftTimer = null;
  let draftLoaded=false;
  function scheduleDraft(){
    clearTimeout(draftTimer);
    try{
      if(!draftKey || normalizeType(formDoc.type)==='internal'){return;}
      formDoc=collectForm();
      localStorage.setItem(draftKey, JSON.stringify({formDoc,items:state.items,editingDocId}));
    }catch(e){console.error('Finance draft save failed',e);toast('Lokalnega osnutka ni bilo mogoče shraniti.',true);}
  }
  function localDraft(){
    if(!draftKey||!me||session.signal.aborted)return null;
    try{
      const raw = JSON.parse(localStorage.getItem(draftKey) || "null");
      if(!raw?.formDoc||typeof raw.formDoc!=='object')return null;
      const saved=state.docs.find(d=>d.id===raw.formDoc.id);
      if(saved&&officialStatus(saved.status))return null;
      return raw;
    }catch{}
    return null;
  }
  function restoreLocalDraft(raw){
    editingDocId=raw.editingDocId||null;
    formDoc={...emptyDoc(),...raw.formDoc};
    state.items=Array.isArray(raw.items)?raw.items:[];
  }
  function loadDraft(){
    const raw=localDraft();
    if(raw&&!editingDocId)return restoreLocalDraft(raw);
    formDoc = emptyDoc();
    state.items = [];
    renderItems();
  }
  function showDraftAction(){
    const raw=localDraft();
    const content=raw?.formDoc.notes||raw?.formDoc.customer?.name||raw?.formDoc.projectId||
      raw?.items?.some?.(row=>row?.desc||row?.description||row?.price);
    $('#resumeLocalDraft')?.classList.toggle('hidden',!content);
  }
  $('#resumeLocalDraft')?.addEventListener('click',()=>{
    const raw=localDraft();
    if(!raw){showDraftAction();return toast('Lokalni osnutek ni več na voljo.',true);}
    if(!canLeaveSettlement())return;
    showDocumentErrors=false;
    restoreLocalDraft(raw);
    switchView('builder');
  });
  window.addEventListener('storage',event=>{
    if(draftKey&&event.key===draftKey&&currentView==='dashboard')showDraftAction();
  });

  function rememberCustomerOption(){const select=$("#customerSelect"); const customer=formDoc.customer; if(!select||!customer||!customer.id) return; const id=String(customer.id); if([...select.querySelectorAll("option")].some(option=>option.value===id)) return; const option=document.createElement("option"); option.value=id; option.textContent=customer.name||"Stranka"; select.appendChild(option);} function contextualNewType(explicit){const requested=String(explicit??"").trim(); const raw=requested||(state.docsFocus&&state.docsFocus!=="all"?state.docsFocus:""); if(!raw) return ""; const key=raw.toLowerCase(); const aliases={settlement:"internal","obračun":"internal",obracun:"internal","obračuni":"internal",obracuni:"internal",internal:"internal",invoice:"invoice","račun":"invoice",racun:"invoice","računi":"invoice",racuni:"invoice",offer:"offer",ponudba:"offer",ponudbe:"offer",proforma:"proforma","predračun":"proforma",predracun:"proforma","predračuni":"proforma",predracuni:"proforma",advance:"advance",avans:"advance",avansi:"advance",avansni:"advance",credit:"credit","credit_note":"credit","credit-note":"credit",dobropis:"credit",dobropisi:"credit"}; if(Object.prototype.hasOwnProperty.call(aliases,key)) return aliases[key]; if(key.includes("predrač")||key.includes("predrac")) return "proforma"; if(key.includes("avans")) return "advance"; if(key.includes("dobrop")) return "credit"; if(key.includes("ponud")) return "offer"; if(key.includes("obrač")||key.includes("obrac")) return "internal"; if(key.includes("račun")||key.includes("racun")) return "invoice"; return "";} function syncDocsAddButton(){const button=document.querySelector("#docsSub .docs-add-btn"); if(!button) return; const kind=currentView==="payroll"?"payslip":contextualNewType(""); button.setAttribute("data-new-document", kind); button.dataset.newDocument=kind; const label=kind==="payslip"?"Nov obračun plače":kind?"Nov "+docTypeLabel(kind):"Nov dokument"; button.title=label; button.setAttribute("aria-label", label);} function renderDocs(){const docsBody=$("#docsBody"); if(!docsBody) return; state.docs=(state.docs||[]).filter(d=>d&&typeof d==="object");
    const q = String($("#docSearch").value || "").toLowerCase();
    const ft = $("#docFilterType").value || "all";
    const fs = $("#docFilterStatus").value || "all";
    const yearFilter=$('#docFilterYear'),year=yearFilter.value||'all';yearFilter.innerHTML='<option value="all">Vsa leta</option>'+[...new Set([String(new Date().getFullYear()),...state.docs.map(d=>String(d.date||'').slice(0,4)).filter(y=>/^\d{4}$/.test(y))])].sort().reverse().map(y=>`<option value="${y}">${y}</option>`).join('');yearFilter.value=year;
    if((state.docsFocus||"all")==="settlement"){
      const billing=new Map((state.billable||[]).map(r=>[r.id,r]));
      const legacy=[...billing.values()].filter(r=>r.kind==='internal'&&!state.docs.some(d=>d.id===r.id&&d.importedOriginal));
      const rows=[...state.settlements,...legacy].map(row=>{
        const info=billing.get(row.id);
        if(!info)return row;
        return {...row,info,title:[info.title,info.project,info.object,info.customer].filter((x,i,a)=>x&&a.indexOf(x)===i).join(' · ')};
      }).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));const importedInternal=state.docs.filter(d=>d.importedOriginal&&d.type==="internal");
      $("#docsBody").innerHTML=(rows.map(s=>`<tr><td>${esc(s.createdAt?new Date(s.createdAt).toLocaleDateString("sl-SI"):s.from||"")}</td><td><span class="pill">Obračun</span></td><td><b>${esc(s.number||'Obračun')}</b>${s.version?'<small>Različica '+esc(s.version)+'</small>':''}</td><td>${esc(s.title||"")}${s.recipient?'<small>'+esc(s.recipient)+'</small>':''}</td><td>${esc(displayDate(s.from||"")+" – "+displayDate(s.to||""))}</td><td><span class="pill">${esc(s.status||"Shranjeno")}</span></td><td class="num">${money(s.totals?.total??s.totals?.gross??s.totals?.net??s.totals?.saleTotal??s.info?.remaining??0)}${s.info?'<small>Preostane '+money(s.info.remaining)+'</small>':''}</td><td>${s.info?'<button type="button" class="btn" data-bill-settlement="'+esc(s.id)+'">Pripravi račun</button>':''}${s.kind==='internal'?'':`<button class="btn" data-open-settlement="${esc(s.id)}" ${s.editor?'data-editor="1"':''}>Pregled</button> <button class="btn" data-pdf-settlement="${esc(s.id)}" ${s.editor?'data-editor="1"':''}>PDF</button>`}</td></tr>`).join("")+importedInternal.map(d=>`<tr><td>${esc(displayDate(d.date))}</td><td>Obračun</td><td>${esc(d.no)}</td><td>${esc(d.customer?.name)}</td><td></td><td>Uvožen</td><td>${money(d.totals?.gross)}</td><td><button class="btn" data-server-pdf="${esc(d.id)}">Izvirni PDF</button></td></tr>`).join(''))||`<tr><td colspan="8" class="muted">Ni obračunov. <button type="button" class="btn btn-primary" data-new-document="internal">+ Obračun</button></td></tr>`;
      return;
    }
    let list = state.docs.filter(d=>d&&typeof d==="object").slice().reverse();if(year!=='all')list=list.filter(d=>String(d.date||'').startsWith(year+'-'));
    if(state.docsFocus && state.docsFocus!=="all") list=list.filter(d=>normalizeType(d.type)===state.docsFocus);
    if(ft !== "all") list = list.filter(d => normalizeType(d.type) === ft);
    if(fs !== "all") list = list.filter(d => String(d.status || "") === fs);
    const customerFilter=$("#docFilterCustomer"), projectFilter=$("#docFilterProject"); if(customerFilter){const selected=customerFilter.value||"all", names=[...new Set(state.docs.map(d=>d.customer?.name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"sl")); customerFilter.innerHTML='<option value="all">Vse stranke</option>'+names.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join(""); customerFilter.value=names.includes(selected)?selected:"all"; if(customerFilter.value!=="all") list=list.filter(d=>d.customer?.name===customerFilter.value);} if(projectFilter){const selected=projectFilter.value||"all", names=[...new Set(state.docs.map(d=>d.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"sl")); projectFilter.innerHTML='<option value="all">Vsi projekti</option>'+names.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join(""); projectFilter.value=names.includes(selected)?selected:"all"; if(projectFilter.value!=="all") list=list.filter(d=>d.project===projectFilter.value);} if(q) list = list.filter(d => [d.no, docTypeLabel(d.type), d.customer?.name, d.project, d.status].some(x => String(x||"").toLowerCase().includes(q)));
    const created=d=>{const value=d.createdAt??d.ts;const stamp=typeof value==='number'?value:Date.parse(value||d.date||'');return Number.isFinite(stamp)?stamp:0;};
    list.sort((a,b)=>created(b)-created(a));
    $("#docsBody").innerHTML = list.length?list.map(d=>{
      const xml=eInvoiceView(d);
      return `<tr>
      <td>${esc(displayDate(d.date))}</td><td><span class="pill">${esc(docTypeLabel(d.type))}</span>${d.projectId&&state.docs.some(x=>x.id!==d.id&&String(x.projectId)===String(d.projectId))?`<span class="pill">Veriga projekta</span>`:''}</td><td><b>${esc(d.no || "Osnutek")}</b><small title="${esc(d.pdfArchive?.error||'')}">${d.importedOriginal?'Uvožen izvirnik':d.pdfArchive?.status==='archived'?'PDF shranjen':'PDF lokalno'}</small>${xml?.label?`<small class="invoice-xml-state">${esc(xml.label)}</small>`:''}</td>
      <td>${esc(d.customer?.name || "")}</td><td>${esc(projectFinance?.scope(d)||d.project||"")}</td><td>${statusPill(d)}${paidDetails(d)}</td><td class="num"><b>${money(signForDoc(d)*toNum(d.totals?.gross))}</b></td>
      <td class="num doc-actions"><button class="icon-btn" data-edit="${d.id}" title="${d.importedOriginal?'Pregled':'Uredi'}"><i class="fa-solid ${d.importedOriginal?'fa-eye':'fa-pen'}"></i></button><button class="icon-btn" data-server-pdf="${d.id}" title="PDF"><i class="fa-solid fa-file-pdf"></i></button>${xml?.download?`<button type="button" class="btn" data-ubl="${esc(d.id)}" title="UBL 2.1 · prenos brez pošiljanja">Prenesi e-račun XML</button>`:''}${String(d.status||"").toLowerCase()==="osnutek"&&!d.importedOriginal&&(me?.roles||[]).some(r=>["Owner","CEO"].includes(r))?`<button class="icon-btn received-delete" data-delete-draft="${esc(d.id)}" title="Izbriši osnutek" aria-label="Izbriši osnutek"><i class="fa-solid fa-trash"></i></button>`:""}${normalizeType(d.type)!=="invoice"?`<button class="btn" data-chain="advance" data-doc="${d.id}" type="button">Avans</button>`:""}${normalizeType(d.type)==='offer'?`<button class="btn" data-chain="proforma" data-doc="${d.id}" type="button">Predračun</button>`:''}${!["invoice","credit"].includes(normalizeType(d.type))?`<button class="btn" data-chain="invoice" data-doc="${d.id}" type="button">Pretvori v račun</button>`:""}${normalizeType(d.type)==="invoice"&&!isCancelled(d)&&officialStatus(d.status)?`<button class="btn" data-chain="credit" data-doc="${d.id}" type="button">Dobropis</button>`:""}${!isPaid(d)&&!hasPartial(d)&&!isCancelled(d)&&officialStatus(d.status)&&["invoice","advance","proforma"].includes(normalizeType(d.type))?`<button class="icon-btn" data-paid="${d.id}" title="Označi kot plačano"><i class="fa-solid fa-check"></i></button>`:""}</td>
    </tr>`;}).join(""):`<tr><td colspan="8" class="docs-empty"><b>Ni dokumentov</b><button type="button" class="btn btn-primary" id="docsEmptyNew">+ Nov dokument</button></td></tr>`;
    $("#docsEmptyNew")?.addEventListener("click",()=>{if(state.items.some(i=>String(i.desc||"").trim())&&!confirm("Odpreš nov dokument? Trenutni osnutek bo zamenjan."))return;resetBuilder(contextualNewType(""));switchView("builder");});
    const filtersOn=["docFilterYear","docFilterType","docFilterStatus","docFilterCustomer","docFilterProject"].some(id=>$("#"+id)&&$("#"+id).value&&$("#"+id).value!=="all");
    $("#docFiltersClear")?.classList.toggle("hidden", !filtersOn);
    $("#docSearchClear")?.classList.toggle("hidden", !String($("#docSearch")?.value||"").trim());
    $("#docsBody").querySelectorAll("[data-delete-draft]").forEach(b=>b.onclick=async()=>{if(prompt('Za trajno brisanje samo tega osnutka vpiši IZBRIŠI OSNUTEK')!=='IZBRIŠI OSNUTEK')return;b.disabled=true;try{await fetchJSON('/finance/docs/'+encodeURIComponent(b.dataset.deleteDraft),{method:'DELETE',body:{confirmation:'IZBRIŠI OSNUTEK'}});state.docs=state.docs.filter(d=>d.id!==b.dataset.deleteDraft);renderAll();toast('Osnutek izbrisan.');}catch(e){toast(e.message,true);}finally{b.disabled=false;}});
    $("#docsBody").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editDocument(b.dataset.edit));
    $("#docsBody").querySelectorAll("[data-preview]").forEach(b=>b.onclick=()=>previewDocument(state.docs.find(d=>d.id===b.dataset.preview), "saved"));
    $("#docsBody").querySelectorAll("[data-paid]").forEach(b=>b.onclick=()=>markPaid(b.dataset.paid)); $("#docsBody").querySelectorAll("[data-chain]").forEach(b=>b.onclick=()=>chainDocument(b.dataset.doc, b.dataset.chain));
  }
  document.addEventListener("click",async e=>{
    const button=e.target.closest("[data-open-settlement],[data-pdf-settlement]");
    if(!button)return;
    const request=++settlementRequest;
    const id=button.dataset.openSettlement||button.dataset.pdfSettlement;
    const editor=button.dataset.editor==="1";
    try{
      const path=editor?"/finance/settlement-editor/":"/finance/work-settlements/";
      const record=await fetchJSON(path+encodeURIComponent(id));
      // Do not replace the builder if a more recent click opened another tab or record.
      if(request!==settlementRequest||!canLeaveSettlement())return;
      if(state.items.some(i=>String(i.desc||"").trim()))scheduleDraft();
      resetBuilder("internal");
      switchView("builder");
      if(!editor)return await window.HTSettlements.open(id,!!button.dataset.pdfSettlement,record);
      $("#settleKind").value="custom";
      $("#settleKind").dispatchEvent(new Event("change"));
      $("#settleFrom").value=record.periodFrom;
      $("#settleTo").value=record.periodTo;
      formDoc.obracun=record;
      $("#obracunEditor").classList.remove("hidden");
      HTObracunEditor.render($("#obracunEditorBody"),record);
      if(button.dataset.pdfSettlement)$("#obracunEditorPdf").click();
    }catch(error){if(request===settlementRequest)toast(error.message,true);}
  });
  document.addEventListener('click',async e=>{
    const button=e.target.closest('[data-ubl],[data-invoice-xml]');if(!button||button.disabled)return;
    const d=state.docs.find(r=>r.id===(button.dataset.ubl||button.dataset.invoiceXml));
    if(!eInvoiceView(d)?.download)return;
    button.disabled=true;
    try{
      const response=await fetch('/finance/docs/'+encodeURIComponent(d.id)+'/ubl',{signal:session.signal,headers:{Authorization:'Bearer '+accessToken,'X-Finance-Token':financeToken},credentials:'include'});
      if(!response.ok){
        const detail=await response.json().catch(()=>({}));
        throw Error(detail.message||detail.error||'Izvoz UBL ni uspel.');
      }
      HTDocumentExport.save(await response.blob(),'Racun-'+d.no.replace(/[^A-Za-z0-9-]/g,'-')+'.xml');
      toast('XML UBL 2.1 je pripravljen za pregled. Dokument ni bil poslan.');
    }catch(error){toast(error.message,true);}finally{button.disabled=false;}
  });
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-server-pdf]');if(!b)return;try{const headers={Authorization:'Bearer '+accessToken,'X-Finance-Token':financeToken},response=await fetch('/finance/docs/'+encodeURIComponent(b.dataset.serverPdf)+'/pdf',{signal:session.signal,headers,credentials:'include'});if(!response.ok)throw new Error('PDF ni mogoče prenesti.');const url=fileUrl(await response.blob()),a=document.createElement('a');a.href=url;const disposition=response.headers.get('Content-Disposition')||'',encoded=disposition.match(/filename\*=UTF-8''([^;]+)/i);let filename;try{if(encoded)filename=decodeURIComponent(encoded[1]);}catch{}a.download=filename||downloadName(state.docs.find(d=>d.id===b.dataset.serverPdf)||{});a.click();}catch(e){toast(e.message,true);}});
  function statusPill(d){
    const invoiceDraft=normalizeType(d.type)==='invoice'&&/^(osnutek|draft)$/i.test(d.status||'Osnutek');
    const s = invoiceDraft ? "Osnutek" : isOverdue(d) ? "Zapadlo" : (d.status || "Osnutek");
    const cls = isPaid(d) ? "ok" : (s==="Zapadlo" ? "bad" : (s==="Osnutek" ? "warn" : ""));
    return `<span class="pill ${cls}">${esc(s)}</span>`;
  }
  async function markPaid(id){
    if(hasPartial(state.docs.find(d=>d.id===id)))return toast('Preostanek poravnaj s povezavo v Banki.',true);
    const date=prompt("Dejanski datum prejema plačila (LLLL-MM-DD):","");if(date===null)return;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>today()||!Number.isFinite(Date.parse(date+"T12:00:00Z"))||new Date(date+"T12:00:00Z").toISOString().slice(0,10)!==date)return toast("Vnesi veljaven datum plačila.",true);
    const docs = state.docs.map(d => d.id === id ? { ...d, status:"Plačano", paidAt:date, updatedAt:Date.now() } : d);
    try{state.docs = await fetchJSON("/finance/docs", { method:"PUT", body:docs });renderAll();}catch(e){toast(e.message,true);}
  }

  function renderDashboard(){
    showDraftAction();
    const year = currentYear(), m = currentMonth();
    const official = state.docs.filter(d => d && officialStatus(d.status) && !isCancelled(d));
    const revenueDocs = official.filter(d => ["invoice","advance"].includes(normalizeType(d.type)));
    const netOf=d=>toNum(d.totals?.net);
    const monthRevenue = revenueDocs.filter(d => monthKey(d.date) === m).reduce((s,d)=>s+netOf(d),0);
    const yearRevenue = revenueDocs.filter(d => Number(String(d.date||"").slice(0,4)) === year).reduce((s,d)=>s+netOf(d),0);
    const invoices = official.filter(d => normalizeType(d.type)==="invoice");
    const credits = official.filter(d => normalizeType(d.type)==="credit");
    const open = invoices.filter(d=>!isPaid(d)).reduce((s,d)=>s+remaining(d),0);
    const overdue = invoices.filter(isOverdue);
    const outputVat = official.filter(d=>['invoice','advance','credit'].includes(normalizeType(d.type))).reduce((s,d)=>s + signForDoc(d)*toNum(d.totals?.vat),0);
    const inputVat = (state.received||[]).reduce((s,r)=>s+toNum(r.vatAmount),0);
    $("#kpiMonth").textContent = money(monthRevenue);
    $("#kpiYear").textContent = money(yearRevenue);
    $("#kpiIssued").textContent = String(credits.length);
    $("#kpiOpen").textContent = money(open);
    $("#kpiOverdue").textContent = overdue.length+" · "+money(overdue.reduce((s,d)=>s+remaining(d),0));
    $("#kpiVat").textContent = money(outputVat); $("#kpiPayroll").textContent = money(inputVat); $("#kpiProfit").textContent = money(outputVat-inputVat);
    const obligations=(state.received||[]).filter(receivedOpen),late=obligations.filter(receivedOverdue);$("#kpiReceivedOpen").textContent=obligations.length+" · "+money(obligations.reduce((s,r)=>s+remaining(r),0));$("#kpiReceivedOverdue").textContent=late.length+" · "+money(late.reduce((s,r)=>s+remaining(r),0));
    renderChart(revenueDocs);
    renderTopCustomers(revenueDocs);
    renderTopProjects(revenueDocs);
    $("#receivablesList").innerHTML = invoices.filter(d=>!isPaid(d)).slice(0,8).map(d=>`<div class="list-row"><div><b>${esc(d.customer?.name||"")}</b><small>${esc(d.no||"")} · ${esc(d.dueDate||"brez roka")}</small></div><b>${money(d.totals?.gross)}</b></div>`).join("") || `<div class="muted">Ni odprtih terjatev.</div>`;
  }
  function renderChart(docs){
    const canvas = $("#revenueChart"), ctx = canvas.getContext("2d");
    const year = currentYear();
    const vals = Array.from({length:12},(_,i)=>({ label:String(i+1).padStart(2,"0"), value:0 }));
    docs.forEach(d => { if(Number(String(d.date||"").slice(0,4))===year){ const i=Number(String(d.date).slice(5,7))-1; if(vals[i]) vals[i].value += toNum(d.totals?.gross); } });
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const max = Math.max(1, ...vals.map(v=>v.value));
    const pad=36, w=(canvas.width-pad*2)/12;
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--muted"); ctx.font="24px Arial"; ctx.fillText(String(year), pad, 28);
    vals.forEach((v,i)=>{ const h=(canvas.height-70)*v.value/max; const x=pad+i*w+7; const y=canvas.height-34-h; ctx.fillStyle="#2563EB"; ctx.fillRect(x,y,w-14,h); ctx.fillStyle=getComputedStyle(document.body).getPropertyValue("--muted"); ctx.font="14px Arial"; ctx.fillText(v.label,x+4,canvas.height-12); });
  }
  function grouped(list, keyFn){
    const m = new Map();
    list.forEach(d => { const k = keyFn(d) || "Brez podatka"; const cur = m.get(k) || 0; m.set(k, cur + toNum(d.totals?.gross)); });
    return [...m.entries()].sort((a,b)=>b[1]-a[1]);
  }
  function renderTopCustomers(docs){ $("#topCustomers").innerHTML = grouped(docs,d=>d.customer?.name).slice(0,6).map(([k,v],i)=>`<div class="rank-row"><div><b>${i+1}. ${esc(k)}</b><small>${money(v)}</small></div></div>`).join("") || `<div class="muted">Ni podatkov.</div>`; }
  function renderTopProjects(docs){ $("#topProjects").innerHTML = grouped(docs,d=>d.project).slice(0,6).map(([k,v],i)=>`<div class="rank-row"><div><b>${i+1}. ${esc(k)}</b><small>${money(v)}</small></div></div>`).join("") || `<div class="muted">Ni podatkov.</div>`; }

  function renderCustomers(){
    const q = String($("#customerSearch").value || "").toLowerCase();
    const list = state.customers.filter(c => !q || [c.name,c.address,c.post,c.vatId].some(x=>String(x||"").toLowerCase().includes(q)));
    $("#customersBody").innerHTML = list.map(c=>`<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.address||"")} ${esc(c.post||"")}</td><td>${esc(c.vatId||"")}</td><td>${c.vatPayer ? "Da" : "Ne"}</td><td class="num"><button class="icon-btn" data-cust="${c.id}"><i class="fa-solid fa-pen"></i></button></td></tr>`).join("") || `<tr><td colspan="5" class="muted">Ni strank.</td></tr>`;
    $("#customersBody").querySelectorAll("[data-cust]").forEach(b=>b.onclick=()=>openCustomerModal(state.customers.find(c=>c.id===b.dataset.cust)));
  }
  function centralHistory(item){
    const rows=(item?.priceHistory||[]).filter(x=>Number.isFinite(x.price));
    if(!rows.length)return '';const docs=rows.filter(x=>x.documentNo||x.sourceFile),prices=(docs.length?docs:rows).map(x=>x.price);
    return `<details><summary>Zgodovina cen (${rows.length})</summary><small>Povprečna: ${money(prices.reduce((a,b)=>a+b,0)/prices.length)} · Min: ${money(Math.min(...prices))} · Max: ${money(Math.max(...prices))}</small>${rows.map(x=>`<small>${esc(x.date|| (x.at?new Date(x.at).toLocaleDateString('sl-SI'):''))} · ${money(x.price)} · ${esc(x.documentNo||x.sourceFile||'Potrjena sprememba')}</small>`).join('')}</details>`;
  }
  const catalogPageSize=60;
  const catalogPages={materials:0,services:0};
  let catalogQuery='',catalogFocus=null,catalogIndex=null;
  function catalogMatch(row,query){
    return !query||[row.name,row.category,row.uom,row.sku,row.model,row.id,...(row.aliasNames||[])].join(' ').toLocaleLowerCase('sl').includes(query);
  }
  function fillCatalogSelect(field,rows,prompt,label){
    const select=$('#'+field),search=$('#'+field+'Search');
    if(!search||!select||select.tagName!=='SELECT')return;
    search.hidden=rows.length<=catalogPageSize;
    if(search.hidden)search.value='';
    function update(){
      const previous=select.value;
      const query=search.value.trim().toLocaleLowerCase('sl');
      const matches=query?rows.filter(row=>catalogMatch(row,query)):rows;
      const visible=matches.slice(0,catalogPageSize);
      const selected=previous&&rows.find(row=>row.id===previous);
      if(selected&&!visible.includes(selected))visible.unshift(selected);
      const hint=!matches.length?'Ni zadetkov':matches.length>catalogPageSize?prompt+' · prvih '+catalogPageSize+' od '+matches.length:prompt;
      select.replaceChildren(new Option(hint,''));
      for(const row of visible)select.add(new Option(label(row)+(search.hidden?'':' · '+row.id),row.id));
      select.value=selected?previous:'';
    }
    search.oninput=update;
    update();
  }
  function catalogSlice(key,rows){
    const pager=$('#'+key+'Pages');
    const index=catalogFocus?rows.findIndex(row=>row.id===catalogFocus):-1;
    const last=Math.max(0,Math.ceil(rows.length/catalogPageSize)-1);
    const page=catalogPages[key]=index>=0?Math.floor(index/catalogPageSize):Math.max(0,Math.min(last,catalogPages[key]));
    const start=page*catalogPageSize;
    if(pager){
      pager.classList.toggle('hidden',!last);
      if(last){
        $('span',pager).textContent=(start+1)+'–'+Math.min(start+catalogPageSize,rows.length)+' od '+rows.length;
        $('[data-page="-1"]',pager).disabled=page===0;
        $('[data-page="1"]',pager).disabled=page===last;
      }
    }
    return rows.slice(start,start+catalogPageSize);
  }
  function renderCatalog(){
    const items=state.catalog?.items;
    if(!catalogIndex||catalogIndex.items!==items){
      const materials=new Map(),services=new Map(),active=new Map(),mergeable=[];
      for(const row of items||[]){
        if(row.materialId&&!materials.has(row.materialId))materials.set(row.materialId,row);
        if(row.serviceId&&!services.has(row.serviceId))services.set(row.serviceId,row);
        if(row.active===false||row.mappedTo)continue;
        if(row.kind==='MATERIAL'&&row.materialId)active.set(row.materialId,row);
        if(row.kind!=='MATERIAL'&&!row.materialId&&!row.archived&&!row.archivedAt)mergeable.push(row);
      }
      catalogIndex={items,materials,services,active};
      if(canManageMaterials())for(const field of ['cleanupFrom','cleanupTo'])fillCatalogSelect(field,mergeable,'Izberi storitev',row=>[row.name,row.uom,row.sku||row.model||row.id].filter(Boolean).join(' · '));
    }
    const query=($('#catalogSearch')?.value||'').trim().toLocaleLowerCase('sl');
    if(query!==catalogQuery){catalogQuery=query;catalogPages.materials=0;catalogPages.services=0;}
    const matchingServices=state.services.filter(row=>catalogMatch(row,query));
    const matchingMaterials=state.materials.filter(row=>catalogMatch(row,query));
    $('#catalogCount').textContent=matchingServices.length+' storitev · '+matchingMaterials.length+' materialov';
    const services=catalogSlice('services',matchingServices),materials=catalogSlice('materials',matchingMaterials);
    catalogFocus=null;
    $("#servicesBody").innerHTML = services.map(s=>`<tr><td>${esc(s.category||"")}</td><td><b>${esc(s.name)}</b>${centralHistory(catalogIndex.services.get(s.id))}</td><td>${esc(s.uom||"")}</td><td class="num">${money(s.price)}</td><td class="num"><button class="icon-btn" data-srv="${esc(s.id)}" aria-label="Uredi storitev ${esc(s.name)}"><i class="fa-solid fa-pen"></i></button></td></tr>`).join("") || `<tr><td colspan="5" class="muted">Ni zadetkov.</td></tr>`;
    const byMaterial=catalogIndex.active;
    $("#materialsBody").innerHTML=materials.map(m=>{
      const catalogId=byMaterial.get(m.id)?.id;
      const link=managerLink({from:'catalog',materialId:m.id,catalogId});
      return `<tr>
        <td>${esc(m.category||"")}</td>
        <td><b>${esc(m.name)}</b>${m.sku?'<small>'+esc(m.sku)+'</small>':''}
          ${link?`<a class="material-manager-link" data-maintain-material="${esc(m.id)}" href="${esc(link)}" aria-label="Odpri ${esc(m.name)} v Manager PRO">Odpri v Manager PRO <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a>`:''}
          ${centralHistory(catalogIndex.materials.get(m.id))}</td>
        <td>${esc(m.uom||"")}</td>
        <td class="num">${qty(m.qty)}</td>
        <td class="num"><input aria-label="Prodajna cena za ${esc(m.name)}" data-mat-price="${esc(m.id)}" type="number" step="0.01" value="${materialPrice(m)??''}"></td>
        <td class="num"><button class="icon-btn" data-save-mat="${esc(m.id)}" aria-label="Shrani ceno za ${esc(m.name)}"><i class="fa-solid fa-floppy-disk"></i></button></td>
      </tr>`;
    }).join("")||'<tr><td colspan="6" class="muted">Ni zadetkov.</td></tr>';
    $("#servicesBody").querySelectorAll("[data-srv]").forEach(b=>b.onclick=()=>openServiceModal(state.services.find(s=>s.id===b.dataset.srv)));
    for(const input of $("#materialsBody").querySelectorAll("[data-mat-price]")){
      const edit=materialPriceEdits.get(input.dataset.matPrice);
      if(edit)input.value=edit.value;
    }
  }
  async function refreshSavedCatalog(){
    const read=++catalogRead;
    try{
      const latest=await fetchJSON('/finance/catalog');
      if(read!==catalogRead)return true;
      state.catalog=latest;
      window.HTV5?.syncCatalog?.(latest.items);
      renderCatalog();
      return true;
    }catch{
      renderCatalog();
      toast('Sprememba je shranjena. Osveži cenik pred naslednjim urejanjem.',true);
      return false;
    }
  }
  async function saveMaterialPrice(id){
    const inp = $(`[data-mat-price="${CSS.escape(id)}"]`);
    const material=state.materials.find(m=>m.id===id);
    if(!material||!inp||inp.disabled)return;
    const value=inp.value===''?null:inp.valueAsNumber;
    if(inp.validity.badInput||value!==null&&(!Number.isFinite(value)||value<0))return toast('Preveri ceno brez DDV.',true);
    inp.disabled=true;
    try{
      const prices=await fetchJSON("/finance/material-prices", {method:"PUT",body:{byId:{[id]:value},previousPrice:materialPrice(material)??null}});
      material.price=prices.byId[id];
      (state.materialPrices.byId??={})[id]=material.price;
      materialPriceEdits.delete(id);
      if(await refreshSavedCatalog())toast("Cena materiala shranjena.");
    }catch(error){return toast(error.message||'Cena ni bila shranjena. Preveri znesek.',true);}
    finally{inp.disabled=false;}

  }
  function renderPayments(){
    const invoices = state.docs.filter(d=>d&&payableDoc(d) && officialStatus(d.status) && !isCancelled(d)).sort((a,b)=>String(a.dueDate||"").localeCompare(String(b.dueDate||"")));
    $("#paymentsList").innerHTML = invoices.map(d=>{const payments=d.bankPayments?.length?d.bankPayments:(state.payments||[]).filter(p=>p.docId===d.id),paid=payments.reduce((sum,p)=>sum+toNum(p.amount),0);return `<div class="list-row"><div><b>${esc(d.no || docTypeLabel(d.type))} · ${esc(d.customer?.name||"")}</b><small>Rok: ${esc(d.dueDate || "brez roka")} · ${esc(d.status||"")}</small>${payments.length?`<small>Zabeležena plačila: ${money(paid)} · preostanek: ${money(Math.max(0,toNum(d.totals?.gross)-paid))}</small>`:''}</div><div><b>${money(signForDoc(d)*toNum(d.totals?.gross))}</b> ${isPaid(d)||hasPartial(d)?'':'<button class="btn" data-pay="'+esc(d.id)+'">Plačano</button>'}</div></div>`;}).join("") || `<div class="muted">Ni plačil.</div>`;
    $("#paymentsList").querySelectorAll("[data-pay]").forEach(b=>b.onclick=()=>markPaid(b.dataset.pay));
  }
  function renderVat(){
    const rows = new Map();
    state.docs.filter(d=>officialStatus(d.status) && !isCancelled(d)).forEach(d => (d.items||[]).forEach(i => {
      const rate = String(toNum(i.vat));
      const r = recalcItem(i);
      const cur = rows.get(rate) || { net:0, vat:0, gross:0 };
      cur.net += signForDoc(d)*r.net; cur.vat += signForDoc(d)*r.vat; cur.gross += signForDoc(d)*r.gross;
      rows.set(rate, cur);
    }));
    $("#vatSummary").innerHTML = `<table class="data-table"><thead><tr><th>Stopnja</th><th class="num">Osnova</th><th class="num">DDV</th><th class="num">Skupaj</th></tr></thead><tbody>${[...rows.entries()].map(([rate,r])=>`<tr><td>${esc(rate.replace(".",","))}%</td><td class="num">${money(r.net)}</td><td class="num">${money(r.vat)}</td><td class="num">${money(r.gross)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Ni DDV podatkov.</td></tr>`}</tbody></table>`;
  }
  const payrollTypes={draft:'Osnutek obračuna plače',payslip:'Plačilna lista',payment:'Plačilni nalog / seznam plačil',tax:'Davčni dokument / REK',support:'Drugo dokazilo za plače'};
  let payrollArchiveVersion=0;
  async function loadPayrollArchive({startDraft=false}={}){
    const version=++payrollArchiveVersion,month=$('#payrollMonth').value||currentMonth(),status=$('#payrollArchiveStatus'),list=$('#payrollArchiveList'),form=$('#payrollUploadForm');
    $('#payrollMonth').value=month;form.classList.add('hidden');$('#payrollNewDraft').classList.add('hidden');list.replaceChildren();status.textContent='Nalaganje dokumentov …';
    $('#payrollManagerLink').classList.toggle('hidden',!(me?.roles||[]).some(r=>['Owner','CEO'].includes(r)));
    try{const result=await fetchJSON('/finance/payroll/documents?month='+encodeURIComponent(month));if(version!==payrollArchiveVersion)return;
      form.classList.toggle('hidden',!result.canWrite);$('#payrollNewDraft').classList.toggle('hidden',!result.canWrite);status.textContent=result.documents.length+' dokumentov za izbrani mesec.';
      list.innerHTML=result.documents.map(d=>`<div class="payroll-document"><i class="fa-regular ${d.ext==='.pdf'?'fa-file-pdf':'fa-file-code'}" aria-hidden="true"></i><div><b>${esc(payrollTypes[d.type]||'Plačilni dokument')}</b><small>${esc(d.filename)} · ${esc(new Date(d.createdAt).toLocaleDateString('sl-SI'))}</small></div><button class="btn" data-payroll-download="${esc(d.id)}"><i class="fa-solid fa-download"></i> Prenesi</button></div>`).join('')||'<p class="muted">Za ta mesec ni shranjenih dokumentov.</p>';
      list.querySelectorAll('[data-payroll-download]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const d=result.documents.find(x=>x.id===b.dataset.payrollDownload),headers={Authorization:'Bearer '+accessToken,'X-Finance-Token':financeToken};const response=await fetch('/finance/payroll/documents/'+encodeURIComponent(d.id),{signal:session.signal,headers,credentials:'include',cache:'no-store'});if(!response.ok)throw Error('Dokument ni dosegljiv ali nimaš dovoljenja.');HTDocumentExport.save(await response.blob(),d.filename);}catch(e){toast(e.message,true);}finally{b.disabled=false;}});
      if(startDraft&&currentView==='payroll'&&version===payrollArchiveVersion){if(result.canWrite)$('#payrollNewDraft').click();else toast('Nimaš dovoljenja za pripravo plačilne liste.',true);}
    }catch(e){if(version===payrollArchiveVersion)status.textContent=e.status===403?'Nimaš dovoljenja za pregled plačilnih dokumentov.':e.message;}
  }
  function renderSettings(){
    $("#setCompanyName").value = state.settings.companyName || "";
    $("#setAddress").value = state.settings.address || "";
    $("#setPost").value = state.settings.post || "";
    $('#setIssuerStatus').value=state.settings.vatIssuerStatus||'';
    $("#setVatId").value = state.settings.companyVat || "";
    $("#setRegNo").value = state.settings.companyReg || "";
    $("#setIban").value = state.settings.iban || "";
    $("#setBank").value = state.settings.bank || "";
    $("#setEmail").value = state.settings.email || "";
    $("#setPhone").value = state.settings.phone || "";
    $("#setWebsite").value = state.settings.website || "";
    $("#setPaymentDays").value = toNum(state.settings.paymentDays ?? 8);
    if($("#setAdvancePercent"))$("#setAdvancePercent").value = toNum(state.settings.defaultAdvancePercent ?? 30);
    $("#setDefaultVat").value = String(state.settings.defaultVat || 22);
    $("#setVatText").value = state.settings.vatText || "";
    $("#setFooter").value = state.settings.footer || "";
    if($("#setOwnerLine"))$("#setOwnerLine").value=state.settings.pdfOwnerLine||"";
    if($("#setWordmark"))$("#setWordmark").value=state.settings.pdfWordmark||"HOUSETECH";
    if($("#setSlogan"))$("#setSlogan").value=state.settings.pdfSlogan||"";
    if($("#setPdfEstimate"))$("#setPdfEstimate").value=state.settings.pdfEstimateNote||"";
    if($("#setPdfReservation"))$("#setPdfReservation").value=state.settings.pdfReservationNote||"";
    if($("#setPdfPaymentTerm"))$("#setPdfPaymentTerm").value=state.settings.pdfPaymentTerm||"";
    if($("#setPdfQuestions"))$("#setPdfQuestions").value=state.settings.pdfQuestions||"";
    if($("#setPdfVatStandard"))$("#setPdfVatStandard").value=state.settings.pdfVatStandard||"";
    if($("#setPdfVatReduced"))$("#setPdfVatReduced").value=state.settings.pdfVatReduced||"";
    if($("#setPdfVatReverse"))$("#setPdfVatReverse").value=state.settings.pdfVatReverse||"";
    const preview=$("#setLogoPreview");
    if(preview){preview.src=state.settings.logoDataUrl||"";preview.classList.toggle("hidden",!state.settings.logoDataUrl);}
    $("#setLogoClear")?.classList.toggle("hidden",!state.settings.logoDataUrl);
    $("#setHourlyRate").value = Number.isFinite(Number(state.settings.hourlyRate)) ? state.settings.hourlyRate : "";
    $("#setWarnDueDays").value = toNum(state.settings.warnDueDays ?? 3);
    $("#setWarnUnbilledHours").value = toNum(state.settings.warnUnbilledHours ?? 8);
    $("#setWarnPriceDeviation").value = toNum(state.settings.warnPriceDeviation ?? 25);
    if($("#setWorklistMaterial"))$("#setWorklistMaterial").checked=state.settings.worklistAddons?.material!==false;
    if($("#setWorklistTravel"))$("#setWorklistTravel").checked=state.settings.worklistAddons?.travel!==false;
    $("#setAiLanguage").value = state.settings.aiLanguage || "sl";
    $("#setAiLearning").value = state.settings.aiLearning || "confirm";
    $("#setAiInstructions").value = state.settings.aiInstructions || ""; $("#setMatchTolerance").value=toNum(state.settings.matchTolerance ?? 0.05); $("#setVatBusinessType").value=state.settings.vatBusinessType||"general";
  }
  function collectSettings(){
    const {payroll:_managerPayroll,...financeSettings}=state.settings;
    return { ...financeSettings,
      companyName:$("#setCompanyName").value, address:$("#setAddress").value, post:$("#setPost").value,
      vatIssuerStatus:$('#setIssuerStatus').value,companyVat:$("#setVatId").value, companyReg:$("#setRegNo").value, iban:$("#setIban").value,
      bank:$("#setBank").value, email:$("#setEmail").value, phone:$("#setPhone").value, website:$("#setWebsite").value,
      paymentDays:toNum($("#setPaymentDays").value), defaultAdvancePercent:toNum($("#setAdvancePercent")?.value ?? state.settings.defaultAdvancePercent ?? 30), defaultVat:toNum($("#setDefaultVat").value),
      vatText:$("#setVatText").value, footer:$("#setFooter").value,
      pdfOwnerLine:$("#setOwnerLine")?.value||"", pdfWordmark:$("#setWordmark")?.value||"HOUSETECH", pdfSlogan:$("#setSlogan")?.value||"",
      logoDataUrl:state.settings.logoDataUrl||"",
      pdfEstimateNote:$("#setPdfEstimate")?.value||"", pdfReservationNote:$("#setPdfReservation")?.value||"",
      pdfPaymentTerm:$("#setPdfPaymentTerm")?.value||"", pdfLatePercent:0,
      pdfQuestions:$("#setPdfQuestions")?.value||"", pdfVatStandard:$("#setPdfVatStandard")?.value||"",
      pdfVatReduced:$("#setPdfVatReduced")?.value||"", pdfVatReverse:$("#setPdfVatReverse")?.value||"",
      hourlyRate:toNum($("#setHourlyRate").value), warnDueDays:toNum($("#setWarnDueDays").value),
      warnUnbilledHours:toNum($("#setWarnUnbilledHours").value), warnPriceDeviation:toNum($("#setWarnPriceDeviation").value),
      aiLanguage:$("#setAiLanguage").value, aiLearning:$("#setAiLearning").value, aiInstructions:$("#setAiInstructions").value, matchTolerance:toNum($("#setMatchTolerance").value), vatBusinessType:$("#setVatBusinessType").value,
      worklistAddons:{material:$("#setWorklistMaterial")?$("#setWorklistMaterial").checked:state.settings.worklistAddons?.material!==false, travel:$("#setWorklistTravel")?$("#setWorklistTravel").checked:state.settings.worklistAddons?.travel!==false},
      worklistMemory:state.settings.worklistMemory||[]
    };
  }
  async function saveSettings(){
    state.settings = await fetchJSON("/finance/settings?omitPayroll=1", { method:"PUT", body:collectSettings() });
    state.settings = { ...defaultSettings(), ...state.settings };
    toast("Nastavitve shranjene.");
    renderAll();
  }


  function openEntity(title, fields, onSave){
    $("#entitySave").textContent="Shrani";
    $("#entityTitle").textContent = title;
    $("#entityBody").innerHTML = fields.map(f=>`<label class="field ${f.wide?"wide":""}"><span>${esc(f.label)}</span>${f.type==="textarea" ? `<textarea id="${f.id}" rows="3">${esc(f.value??"")}</textarea>` : `<input id="${f.id}" type="${f.type||"text"}" value="${esc(f.value??"")}" />`}</label>`).join("");
    $("#modalBackdrop").classList.remove("hidden"); $("#entityModal").classList.remove("hidden");
    // Suppress a double click on this form, never the first save of the next form.
    const saveKey=Symbol('finance:entity');
    $("#entitySave").onclick = HTSaveGuard.wrap(async()=>{try{await onSave();closeEntity();}catch(e){toast(e.data?.message||e.data?.error||e.message,true);}},saveKey,()=>$('#entitySave'));
  }
  function closeEntity(){ $("#modalBackdrop").classList.add("hidden"); $("#entityModal").classList.add("hidden"); }
  function openCustomerModal(c={}){
    let registerEvidence=c.vatEvidence,registerName=c.registeredName||'',lookupVersion=0,chosenRegister=c.registeredName?HTCompanyName.names(c):null;
    openEntity(c.id ? "Uredi stranko" : "Nova stranka", [
      {id:"mName",label:"Naziv",value:c.name}, {id:"mAddress",label:"Naslov",value:c.address},
      {id:"mPost",label:"Pošta",value:c.post}, {id:"mVat",label:"DDV ID",value:c.vatId},
      {id:"mCountry",label:"Država (SI)",value:c.country||"SI"}, {id:"mProjects",label:"Dodeljeni projekti",wide:true,value:""}
    ], async()=>{
      const vat=$("#mVat").value.trim().toUpperCase();
      const projectIds=[...document.querySelectorAll('#mProjectChecks input[type=checkbox]:checked')].map(x=>String(x.value));
      const obj = { ...c, id:c.id||uid(), name:$("#mName").value.trim(), address:$("#mAddress").value.trim(), post:$("#mPost").value.trim(), vatId:vat, country:$("#mCountry").value.trim().toUpperCase()||"SI", vatStatus:$("#mVatStatus").value,vatEvidence:registerEvidence, registeredName:registerName||undefined, projectIds };
      obj.vatPayer = obj.vatStatus==='regular-si';
      const created=!c.id;
      const list = state.customers.filter(x=>x.id!==obj.id); list.push(obj);
      state.customers = await fetchJSON("/finance/customers", { method:"PUT", body:list });
      if(created){formDoc={...formDoc, customer:{id:obj.id, name:obj.name, address:obj.address, post:obj.post, vatId:obj.vatId, vatStatus:obj.vatStatus, country:obj.country, vatPayer:!!obj.vatPayer}};}
      renderAll();
      if(created && $("#customerSelect")) $("#customerSelect").value=obj.id;
    });
    const taxField=document.createElement('label');taxField.className='field wide';taxField.innerHTML=`<span>Preverjeni DDV status stranke</span><select id="mVatStatus"><option value="unverified">Status še ni preverjen</option><option value="consumer">Potrošnik / nezavezanec</option><option value="regular-si">Redno identificiran za DDV v Sloveniji</option><option value="atypical">Atipični zavezanec</option><option value="foreign">Tujina / pregled</option></select>`;$('#entityBody').appendChild(taxField);$('#mVatStatus').value=c.vatStatus||'unverified';
    if(window.HTFinanceTips) window.HTFinanceTips.mount(taxField);
    const lookupBox=document.createElement('div');lookupBox.className='field wide';lookupBox.innerHTML='<button class="btn" type="button" id="mRegisterSearch">Preveri v registru FURS</button><span id="mRegisterState"></span><select id="mRegisterMatches" hidden></select><button class="btn" type="button" id="mRegisterFull" hidden>Izpolni polno ime</button>';$('#entityBody').appendChild(lookupBox);
    let lookupAbort=null;
    const vatLabel=row=>row.vatStatus==='regular-si'?'regular-si':row.vatStatus==='consumer'?'consumer':row.vatStatus==='atypical'?('atypical '+(row.vatScope==='O'?'O':row.vatScope==='P'?'P':'P/O')):(row.vatStatus||'');
    const registerQuery=()=>{const vat=$('#mVat').value.trim(),digits=vat.replace(/^SI\s*/i,'').replace(/\s/g,'');return /^\d{6,8}$/.test(digits)?vat:$('#mName').value.trim();};
    const showWait=()=>{const state=$('#mRegisterState');state.replaceChildren();const spin=document.createElement('span');spin.className='lookup-spin';spin.setAttribute('aria-hidden','true');state.append(spin, document.createTextNode(' Iščem v aktualnem registru FURS (lahko traja do minute) …'));};
    const search=async()=>{
      const query=registerQuery();
      const digits=query.replace(/^SI\s*/i,'').replace(/\s/g,'');
      if($('#mCountry').value.trim().toUpperCase()!=='SI'){$('#mRegisterState').textContent='Iskanje FURS je na voljo za Slovenijo.';return;}
      if(!(/^\d{6,8}$/.test(digits)||query.trim().length>=3)){$('#mRegisterState').textContent='Vpiši davčno številko ali vsaj 3 znake naziva.';return;}
      if(lookupAbort)lookupAbort.abort();
      $('#mRegisterSearch').disabled=true;
      $('#mRegisterMatches').hidden=true;$('#mRegisterFull').hidden=true;chosenRegister=null;
      lookupAbort=new AbortController();
      const version=++lookupVersion;
      const snapshot=['mName','mVat','mAddress','mPost','mVatStatus'].map(id=>$('#'+id).value).join('|');
      showWait();
      try{
        const result=await fetchJSON('/finance/v5/customers/lookup',{method:'POST',body:{query},timeout:85000,signal:lookupAbort.signal});
        if(version!==lookupVersion||!document.body.contains(lookupBox))return;
        const state=$('#mRegisterState');
        const select=$('#mRegisterMatches');
        select.replaceChildren();
        if(result.indexing){select.hidden=true;state.textContent=result.note||'Register FURS se pripravlja, poskusi čez minuto ali vpiši davčno številko.';return;}
        const candidates=result.candidates||[];
        const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Izberi pravo stranko';select.appendChild(placeholder);
        candidates.forEach((row,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent=[HTCompanyName.names(row).short,row.address,row.taxId||row.vatId,vatLabel(row)].filter(Boolean).join(' · ');select.appendChild(option);});
        select.hidden=!candidates.length;
        const apply=row=>{const names=HTCompanyName.names(row);chosenRegister=names;registerName=names.full;$('#mName').value=names.short;$('#mRegisterFull').hidden=names.short===names.full;$('#mVat').value=row.vatId||'';$('#mAddress').value=row.address||'';$('#mVatStatus').value=row.vatStatus||'unverified';registerEvidence=row.vatEvidence||null;state.textContent=row.needsVatReview?(row.groupVatId?'Skupina za DDV: preveri identifikacijo skupine.':'Obseg DDV identifikacije preveri ročno. '+(result.note||'')):((result.source||'DDV')+' · '+(result.note||(row.vatEvidence&&row.vatEvidence.checkedAt?new Date(row.vatEvidence.checkedAt).toLocaleDateString('sl-SI'):'')));};
        select.onchange=()=>{if(select.value!=='')apply(candidates[Number(select.value)]);};
        const unchanged=snapshot===['mName','mVat','mAddress','mPost','mVatStatus'].map(id=>$('#'+id).value).join('|');
        if(candidates.length===1&&unchanged&&(result.exact||String(candidates[0].name||'').trim().toLowerCase()===query.trim().toLowerCase()))apply(candidates[0]);
        else state.textContent=candidates.length?'Izberi pravo stranko iz rezultatov.':(result.note||'Ni zadetka; podatke in DDV preveri ročno.');
      }catch(error){
        if(lookupAbort&&lookupAbort.signal.aborted||version!==lookupVersion||!document.body.contains(lookupBox))return;
        if(error.name==='AbortError'){$('#mRegisterState').textContent='Iskanje je trajalo predolgo. Poskusi znova ali vpiši podatke ročno.';return;}
        $('#mRegisterState').textContent=error.message;
      }finally{
        if(version===lookupVersion&&document.body.contains(lookupBox)){$('#mRegisterSearch').disabled=false;lookupAbort=null;}
      }
    };
    const stopLookup=()=>{if(lookupAbort)lookupAbort.abort();lookupAbort=null;lookupVersion++;$('#mRegisterSearch').disabled=false;$('#mRegisterMatches').hidden=true;};
    const invalidateRegister=()=>{registerEvidence=null;registerName='';chosenRegister=null;$('#mRegisterFull').hidden=true;stopLookup();$('#mVatStatus').value='unverified';$('#mRegisterState').textContent='Za iskanje klikni Preveri v registru FURS.';};
    $('#mRegisterFull').hidden=!chosenRegister||chosenRegister.full===c.name;$('#mRegisterSearch').onclick=search;$('#mRegisterFull').onclick=()=>{if(chosenRegister)$('#mName').value=chosenRegister.full;};
    $('#mVat').addEventListener('input',invalidateRegister);
    $('#mName').addEventListener('input',invalidateRegister);
    $('#mCountry').addEventListener('input',invalidateRegister);
    $('#mVatStatus').addEventListener('change',()=>{registerEvidence=null;});
    const saveButton=$('#entitySave');
    const saveClick=saveButton.onclick;
    saveButton.onclick=event=>{stopLookup();return saveClick.call(saveButton, event);};

    const holder=$("#mProjects")?.closest('.field');
    if(holder){
      const selected=new Set((c.projectIds||[]).map(String));
      holder.innerHTML=`<span>Dodeljeni projekti</span><div id="mProjectChecks" class="project-checks">${state.projects.map(p=>`<label class="project-check"><input type="checkbox" value="${esc(p.id)}" ${selected.has(String(p.id))?'checked':''}><span>${esc(p.name)}</span></label>`).join('') || '<div class="muted">Najprej dodaj projekt.</div>'}</div>`;
    }
  }
  function openServiceModal(s={}){
    openEntity(s.id ? "Uredi storitev" : "Nova storitev", [
      {id:"mCat",label:"Kategorija",value:s.category}, {id:"mSrvName",label:"Naziv",value:s.name},
      {id:"mUom",label:"EM",value:s.uom||"h"}, {id:"mPrice",label:"Cena brez DDV",type:"number",value:toNum(s.price)}
    ], async()=>{
      const obj = { ...s, id:s.id||uid(), category:$("#mCat").value.trim(), name:$("#mSrvName").value.trim(), uom:$("#mUom").value.trim()||"h", price:toNum($("#mPrice").value) };
      const list = state.services.filter(x=>x.id!==obj.id); list.push(obj);
      state.services = await fetchJSON("/finance/services", { method:"PUT", body:list });
      await refreshSavedCatalog();
    });
  }

  let historyRead;
  // Only these views use transaction history, payments or the saved settlement index.
  async function loadViewHistory(view){
    historyRead?.abort();
    if(view==='costs')return projectFinance.loadCosts();
    if(view!=='bank'&&view!=='payments'&&!(view==='docs'&&state.docsFocus==='settlement'))return;
    historyRead=new AbortController();
    const {signal}=historyRead;
    const read=path=>fetchJSON('/finance/'+path,{signal});
    const panel=$('#view-'+view);
    panel.setAttribute('aria-busy','true');
    if(view!=='docs')panel.inert=true;
    try{
      if(view==='bank'){
        const [transactions,bankSummary]=await Promise.all([read('transactions'),read(projectFinance?.bankPath()||'accounts')]);
        if(signal.aborted||session.signal.aborted)return;
        if(!Array.isArray(transactions))throw Error('Podatki o transakcijah niso veljavni.');
        Object.assign(state,{transactions,bankSummary});
        renderBank();
      }else if(view==='payments'){
        const payments=await read('payments');
        if(signal.aborted||session.signal.aborted)return;
        state.payments=payments;
        renderPayments();
      }else{
        const [saved,editor,billable]=await Promise.all([read('work-settlements'),read('settlement-editor'),read('billable-settlements').catch(()=>null)]);
        if(signal.aborted||session.signal.aborted)return;
        state.settlements=[...saved,...editor];
        state.billable=Array.isArray(billable)?billable:[];
        if(!billable)toast('Preostanka ni mogoče prikazati. Ponovno odpri obračune.',true);
        renderDocs();
      }
      panel.inert=false;
      return true;
    }catch(error){
      if(!signal.aborted&&!session.signal.aborted)toast('Podatkov ni mogoče naložiti. Znova odpri zavihek.',true);
    }finally{
      if(historyRead.signal===signal||currentView!==view)panel.removeAttribute('aria-busy');
    }
  }
  function switchView(view,{preparePayroll=false}={}){
    if(currentView==='imports'&&view!=='imports'&&window.HTInbound?.dirty){
      window.HTInbound.flush().then(()=>switchView(view,{preparePayroll})).catch(e=>toast(e.message,true));
      return;
    }
    if(currentView==='imports'&&view!=='imports')window.HTInbound?.cancelPending?.();
    if(view!=='payroll')window.HTPayrollDraft?.reset?.();if(view==='v5')view='catalog'; if(view==='settlements'){state.docsFocus='settlement'; view='docs';}
    if(!document.getElementById('view-'+view))return;
    ++settlementRequest;
    currentView = view;
    syncDocsAddButton();
    document.querySelectorAll(".nav-btn, .nav-sub-btn").forEach(b=>{
      const typeMatch=!b.dataset.docType || b.dataset.docType===(state.docsFocus||"all");
      b.classList.toggle("active", b.dataset.view===view && typeMatch && (view!=="docs" || !!b.dataset.docType || b.classList.contains("nav-btn")));
    });
    $$(".view").forEach(v=>v.classList.toggle("active", v.id === "view-" + view));
    window.HTInbound?.activate?.(view);
    const activeSub=document.querySelector(".nav-sub-btn.active");
    $("#viewTitle").textContent = (activeSub ? activeSub.textContent : $(`.nav-btn[data-view="${view}"] span`)?.textContent) || "Finance";
    document.querySelector(".finance-search")?.classList.remove("hidden");
    $('#financeSidebar').classList.remove('mobile-menu-open');$('#financeMenuToggle').setAttribute('aria-expanded','false');
    // Only redraw the active workspace. Navigating no longer rebuilds every table and form.
    const render={dashboard:renderDashboard,settlements:renderDocs,docs:renderDocs,customers:renderCustomers,catalog:renderCatalog,vat:renderVat,received:renderReceived,payroll:()=>{}};
    if(view==='builder'){renderBuilderRefs();renderBuilder();renderDocs();}else render[view]?.();
    if(view==='payroll')loadPayrollArchive({startDraft:preparePayroll});
    return loadViewHistory(view);
  }
  function includeExtra(index,item,rows){
    if(formDoc.optionalItems?.[index]!==item)return;
    const doc=collectForm();
    doc.optionalItems=doc.optionalItems.filter((_,i)=>i!==index);
    doc.preparationQuestions=doc.preparationQuestions.filter(q=>!q.endsWith('): '+item.description+'. Dodaj ročno po potrditvi.'));
    state.items.push(...rows.map(i=>({...i,id:uid(),desc:i.description,name:i.description,description:i.detail||'',
      sourceText:item.sourceText,sourceLine:item.sourceLine,refKind:i.kind==='MATERIAL'?'material':'service',
      refId:i.catalogId||'',discount:0,vat:null})));
    doc.preparationMode='manual';formDoc=doc;renderBuilder();scheduleDraft();
    toast('Postavka je dodana. Preveri količino, enoto, ceno in DDV.');
  }
  function rowJobIds(row){
    return [row.sourceJobId,row.jobId,...(Array.isArray(row.sourceJobIds)?row.sourceJobIds:[])].filter(Boolean).map(String);
  }
  function journalIds(items){
    const ids=new Set(items.flatMap(rowJobIds));
    // Keep old, document-only links until an operator reviews them.
    const old=state.docs.find(d=>d.id===editingDocId);
    if(old&&!old.billingVersion){
      const linked=new Set((old.items||[]).flatMap(rowJobIds));
      for(const id of rowJobIds(old))if(!linked.has(id))ids.add(id);
    }
    return [...ids];
  }
  function newJournalLines(rows){
    const keys=new Set(state.items.map(i=>i.sourceLineKey).filter(Boolean));
    const uncertain=new Set(state.items.filter(i=>!i.sourceLineKey).flatMap(rowJobIds));
    const linked=new Set(state.items.flatMap(rowJobIds));
    for(const id of journalIds(state.items))if(!linked.has(id))uncertain.add(id);
    return rows.filter(r=>{
      if(r.ownership==='own'||r.internalOnly||r.billable===false)return false;
      if(!r.jobId||!r.key||r.remaining===0||keys.has(r.key)||uncertain.has(String(r.jobId)))return false;
      keys.add(r.key);
      return true;
    });
  }
  function journalRow(r){
    const material=r.kind==='material'||r.refKind==='material';
    return {
      id:uid(), sourceLineKey:r.key,sourceJobId:r.jobId,sourceJobIds:[r.jobId],
      sourceObjectId:r.objectId,desc:r.description,detail:r.date,qty:r.remaining??r.qty,uom:r.uom,
      price:r.price,discount:0,vat:r.vat??state.settings.defaultVat??22,refKind:material?'material':'service',
      refId:r.catalogId||'',taxCategory:r.taxCategory||(material?'goods':'service')
    };
  }
  async function importProjectJobs(){
    const projectId=$("#projectSelect").value;
    if(!projectId)return toast('Najprej izberi projekt.',true);
    if($('#docType').value!=='invoice')return;
    const button=$('#importJobsBtn'),initial=formDoc;
    if(button.disabled)return;
    button.disabled=true;
    try{
      const jobs=await fetchJSON('/finance/unbilled-jobs?projectId='+encodeURIComponent(projectId)+'&track=invoice');
      if(projectId!==$('#projectSelect').value||formDoc!==initial)return;
      const lines=newJournalLines(jobs.flatMap(j=>j.billableLines||[]));
      if(!lines.length)return toast('Projekt nima neobračunanih postavk za dodajanje. Preveri že vključene vrstice.');
      if(!confirm('Dodam postavke iz dnevnikov ('+lines.length+')? Obstoječe postavke ostanejo.'))return;
      state.items.push(...lines.map(journalRow));
      formDoc=collectForm();renderBuilder();scheduleDraft();
      const incomplete=lines.some(r=>r.price==null||!r.uom||!(r.qty>0));
      toast('Uvoženih postavk iz dnevnikov: '+lines.length+'. '+(incomplete?'Dopolni manjkajoče podatke pred izdajo.':'Preglej postavke.'),incomplete);
    }catch{toast('Uvoz dnevnikov ni uspel. Preveri povezavo in poskusi znova.',true);}
    finally{button.disabled=false;}
  }
  function useJournalReport(report){
    if(report.kind!=='projects'||$('#docType').value!=='invoice')return;
    const lines=newJournalLines([...report.work.map(r=>({...r,kind:'work'})),...report.material.map(r=>({...r,kind:'material'}))]);
    if(!lines.length)return toast('Projekt nima neobračunanih postavk za dodajanje. Preveri že vključene vrstice.');
    const projects=[...new Set(lines.map(r=>r.projectId).filter(Boolean))];
    const projectId=projects.length===1?projects[0]:'';
    if(state.items.length){
      if(formDoc.projectId && projectId!==formDoc.projectId)return toast('Izberi isti projekt kot na računu.',true);
      if(!confirm('Dodam samo manjkajoče postavke? Obstoječe ostanejo nespremenjene.'))return;
    }
    const items=lines.map(r=>{
      const item=journalRow(r);
      if(report.issues?.includes('Potrdi predlagano količino iz materiala: '+r.description))item.qty=null;
      return item;
    });
    state.items.push(...items);
    formDoc={...collectForm(),preparationMode:'manual',preparationQuestions:report.issues||[],
      serviceDate:report.from,serviceRange:{from:report.from,to:report.to},projectId};
    renderBuilderRefs();renderBuilder();scheduleDraft();
    $('#docForm').scrollIntoView({behavior:'smooth'});
    toast('Predlog je pripravljen. Preglej podatke in postavke.');
  }
  function applyPreparedDocument(prepared){
    if(!prepared.items?.length)return toast('Ni postavk za prenos.',true);
    if(state.items.some(i=>String(i.desc||'').trim())&&!confirm('Zamenjam trenutne postavke s pripravljenim predlogom?'))return false;
    const {items,...fields}=prepared;formDoc={...collectForm(),optionalItems:[],preparationQuestions:[],...fields,preparationMode:"manual"};
    state.items=items.map(i=>({...i,id:uid()}));
    $('#builderTaxManual').checked=false;formDoc.taxManualConfirmed=false;
    renderBuilderRefs();renderBuilder();scheduleDraft();$('#docForm').scrollIntoView({behavior:'smooth'});toast('Predlog je pripravljen. Preglej podatke in postavke.');return true;
  }
  function billingError(e){
    const reason=e.data?.message||e.data?.error;
    if(typeof reason==='string' && reason.includes(' '))return reason;
    return e.status===409?'Podatki so se spremenili. Osveži seznam in preveri preostanek.':
      'Shranitve ni mogoče preveriti. Preveri povezavo in poskusi znova z istim izborom.';
  }
  let billFromSettlement;
  function bind(){
    projectFinance=window.HTProjectFinance?.init({state,esc,money,displayDate,toast,fetchJSON,openEntity,saveTransactions,
      fileUrl,transactionMoney,toNum,signal:session.signal,switchView,renderBank,
      headers:()=>({...accessToken?{Authorization:'Bearer '+accessToken}:{},...financeToken?{'X-Finance-Token':financeToken}:{}})});
    $('#documentObject')?.addEventListener('change',()=>{formDoc=collectForm();scheduleDraft();});
    billFromSettlement=window.HTBillableSettlements?.init({
      fetchJSON, esc, displayDate, money, uid, errorMessage:billingError,
      canOpen:()=>canLeaveSettlement()&&(!state.items.some(i=>i.desc)||formDoc.type==='internal'||
        confirm('Odpre se ločen osnutek računa. Neshranjene spremembe v trenutnem obrazcu ne bodo prenesene. Nadaljujem?')),
      openDraft(doc){
        state.docs=[doc,...state.docs.filter(d=>d.id!==doc.id)];
        state.docsFocus='invoice';
        editDocument(doc.id);
        scheduleDraft();
        $('#builderHeading').scrollIntoView({block:'center'});
        toast('Osnutek je shranjen. Pred izdajo preveri stranko, postavke in DDV.');
      }
    });
    $('#billFromSettlement')?.addEventListener('click',()=>billFromSettlement());
    $('#billingMode')?.addEventListener('change',event=>{
      if(event.target.disabled||!window.HTBillableSettlements?.linked({...formDoc,items:state.items}))return;
      formDoc={...formDoc,billingMode:event.target.value};
      renderBillingDisplay();
      scheduleDraft();
    });
    $('#billingAttachment')?.addEventListener('click',async event=>{
      const doc=state.docs.find(d=>d.id===formDoc.id);
      if(!doc||doc.type!=='invoice'||doc.billingMode!=='summary'||!doc.sourceSettlementId)return;
      const button=event.currentTarget;
      button.disabled=true;
      try{
        const headers={};
        if(accessToken)headers.Authorization='Bearer '+accessToken;
        if(financeToken)headers['X-Finance-Token']=financeToken;
        const path='/finance/docs/'+encodeURIComponent(doc.id)+'/settlement.pdf';
        const result=await fetch(path,{headers,credentials:'include',signal:session.signal,cache:'no-store'});
        if(!result.ok)throw Error('Zunanja priloga ni na voljo. Preveri shranjeni obračun.');
        const link=document.createElement('a');
        link.href=fileUrl(await result.blob());
        link.download='Priloga-'+downloadName(doc);
        link.click();
      }catch(error){if(!session.signal.aborted)toast(error.message,true);}
      finally{if(!session.signal.aborted)renderBillingDisplay();}
    });
    $('#docsBody').addEventListener('click',e=>{
      const button=e.target.closest('[data-bill-settlement]');
      if(button)billFromSettlement(button.dataset.billSettlement);
    });
    window.HTDocumentItems.init({items:()=>state.items,confirmAlias:async row=>{
      const alias=row.sourceAlias,catalogId=row.catalogId;
      if(!alias||!catalogId||!confirm('Za prihodnje predloge podjetja povežem »'+alias+'« s postavko »'+row.desc+'«? Cena se bo vedno prebrala iz aktualnega cenika.'))return;
      try{
        const {rule}=await fetchJSON('/finance/v5/learning/aliases',{method:'POST',body:{
          alias,catalogId,sourceLine:row.sourceLine,sourceKind:row.sourceKind,sourceUnit:row.sourceUnit,
          confirmed:true,source:'Potrjena izbira v urejevalniku dokumenta'
        }});
        if(state.items.includes(row)&&row.catalogId===catalogId){
          row.learningRuleId=rule.id;row.matchSource='confirmed-alias';row.manualSelection=false;
          renderItems();scheduleDraft();
        }
        toast('Povezava je shranjena. Prekličeš jo lahko v razdelku Uvoz in izvoz.');
      }catch(error){toast(error.message,true);}
    },catalog:priceOptions,calculate:recalcItem,defaultVat:()=>['reverse','zero','exempt'].includes($('#vatMode').value)?0:state.settings.defaultVat??22,zeroVat:()=>['reverse','zero','exempt'].includes($('#vatMode').value),tierPrice:closestTier,saveTier:saveCatalogTier,changed:(options)=>{renderItems(options);scheduleDraft();},allowAlternatives:()=>["offer","proforma"].includes(normalizeType($("#docType")?.value||formDoc.type)),editAlternative:(index,altIndex=null)=>{
const row=state.items[index];if(!row||row.type==='section')return;
const alt=altIndex==null?{}:row.alternatives?.[altIndex];if(!alt)return;
let selected=null;
openEntity(altIndex==null?"Nova alternativa":"Uredi alternativo",[{id:"altSearch",label:"Iskanje po ceniku",wide:true},{id:"altName",label:"Naziv",value:alt.name},{id:"altOpis",label:"Opis",type:"textarea",wide:true,value:alt.description},{id:"altQty",label:"Količina (prazno = količina postavke)",value:alt.qty==null?"":String(alt.qty)},{id:"altPrice",label:"Cena/enoto neto",value:alt.price==null?"":String(alt.price)}],async()=>{
const name=window.HTDocumentItems.resolveAlternativeName($("#altName").value,selected),raw=$("#altPrice").value.trim(),price=Number(raw.replace(",","."));
const qtyRaw=$("#altQty").value.trim(),qty=qtyRaw===""?null:Number(qtyRaw.replace(",","."));
if(!name||!raw||!Number.isFinite(price)||price<0)throw Error("Vnesi naziv in veljavno ceno alternative.");
if(qtyRaw&&(!Number.isFinite(qty)||qty<=0))throw Error("Količina alternative mora biti pozitivna.");
const next={...alt,id:alt.id||uid(),name,description:$("#altOpis").value.trim(),price,...(selected?{refId:selected.id,catalogId:selected.catalogId||"",refKind:selected.kind}:{})};
if(qty==null)delete next.qty;else next.qty=qty;
row.alternatives=[...(row.alternatives||[])];if(altIndex==null)row.alternatives.push(next);else row.alternatives[altIndex]=next;renderItems();scheduleDraft();
});
const results=document.createElement("div");results.className="field wide";$("#altSearch").closest("label").after(results);
const alternativeOptions=priceOptions();
$("#altSearch").oninput=()=>{results.replaceChildren();window.HTDocumentItems.searchCatalog(alternativeOptions,$("#altSearch").value).slice(0,20).forEach(({item})=>{const btn=document.createElement("button");btn.type="button";btn.className="btn";btn.textContent=item.label+" · "+(item.price==null?"brez cene":money(item.price)+" / "+item.uom);btn.onclick=()=>{const fields=window.HTDocumentItems.fillAlternativeCatalog(item,{name:$("#altName"),description:$("#altOpis"),price:$("#altPrice"),search:$("#altSearch")});if(!fields){toast("Izbrana postavka nima naziva. Preveri cenik.",true);return;}selected=item;results.replaceChildren();};results.appendChild(btn);});};
}});
    window.HTInbound.init({fetchJSON,toast,folderAdmin:()=>me?.roles?.some(r=>['Owner','CEO','Admin','admin'].includes(r)),reload:loadAll,openView:switchView,managerLink,catalog:()=>state.catalog?.items||[],download:async(path,body)=>{
      const headers={Authorization:'Bearer '+accessToken,'X-Finance-Token':financeToken};if(body!==undefined)headers['Content-Type']='application/json';
      const response=await fetch(API_BASE+path,{signal:session.signal,method:body===undefined?'GET':'POST',headers,credentials:'include',body:body===undefined?undefined:JSON.stringify(body)});
      if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||data.message||'Izvoz ni uspel.');}
      return response.blob();
    }});
    $('#financeMenuToggle').addEventListener('click',()=>{const open=$('#financeSidebar').classList.toggle('mobile-menu-open');$('#financeMenuToggle').setAttribute('aria-expanded',String(open));});
    $('#catalogSearch')?.addEventListener('input',renderCatalog);
    for(const key of ['materials','services'])$('#'+key+'Pages')?.addEventListener('click',event=>{
      const button=event.target.closest('[data-page]');
      if(!button||button.disabled)return;
      catalogPages[key]+=Number(button.dataset.page);
      renderCatalog();
    });
    $('#materialsBody').addEventListener('input',event=>{
      const input=event.target,id=input.dataset.matPrice;
      if(!id)return;
      if(input.value===input.defaultValue)materialPriceEdits.delete(id);
      else materialPriceEdits.set(id,{id,value:input.value,name:state.materials.find(m=>m.id===id)?.name});
    });
    $('#materialsBody').addEventListener('click',event=>{
      const button=event.target.closest('[data-save-mat]');
      if(!button)return;
      const id=button.dataset.saveMat;
      HTSaveGuard.run('finance:material-price:'+id,()=>saveMaterialPrice(id),button);
    });
    document.addEventListener('click',e=>{const go=e.target.closest('[data-go-view]'),create=e.target.closest('[data-new-document]');if(go)switchView(go.dataset.goView);if(create){
      if(!canLeaveSettlement())return;
      if(create.dataset.newDocument==='payslip'){
        e.preventDefault();
        switchView('payroll',{preparePayroll:true});
        return;
      }
      if(state.items.some(i=>String(i.desc||'').trim())&&!confirm('Odpreš nov dokument? Trenutni osnutek bo zamenjan.'))return;resetBuilder(contextualNewType(create.dataset.newDocument));switchView('builder');scheduleDraft();}});
    $('#builderAdvances').onchange=()=>{
      formDoc.advanceDocIds=[...$('#builderAdvances').selectedOptions].map(o=>o.value);
      formDoc.advancesConfirmed=false;
      state.items=state.items.filter(i=>!i.advanceDeduction);
      renderItems();scheduleDraft();
    };
    $('#builderApplyAdvances').onclick=async()=>{try{
      const data=collectForm(),key=d=>JSON.stringify([d.id,d.type,d.customer,d.projectId,d.items,d.advanceDocIds]);
      const result=await fetchJSON('/finance/v5/advance-preview',{method:'POST',body:data});
      if(key(data)!==key(collectForm()))return toast('Podatki so se spremenili. Ponovno uporabi avanse.',true);
      state.items=result.items;formDoc={...formDoc,advanceDocIds:result.advanceDocIds,advancesConfirmed:false};renderItems();scheduleDraft();toast('Plačani avansi so odšteti v zaključku računa.');}catch(e){toast(e.message,true);}};
    window.HTV5.init({fetchJSON,toast,canManageMaterials,fillCatalogSelect,catalog:()=>state.catalog?.items||[],customers:()=>state.customers,reload:loadAll,openDocument:doc=>{if(!doc||typeof doc!=="object")return;editingDocId=doc.id;formDoc={...emptyDoc(),...doc,type:normalizeType(doc.type)};state.items=Array.isArray(doc.items)?doc.items.filter(Boolean).map(i=>({...i})):[];if(!state.docs.some(d=>d.id===doc.id))state.docs.push(doc);switchView('builder');renderBuilder();}});
    window.HTProformaAgreement?.init({state,fetchJSON,toast,renderProjectOptions,director:canManageMaterials,current:()=>formDoc,
      changed:()=>{formDoc=collectForm();scheduleDraft();}});
    window.HTDocumentWorkflow.init({includeExtra,fetchJSON,toast,director:canManageMaterials,documents:()=>state.docs,settings:()=>state.settings,chain:(id)=>chainDocument(id,'invoice'),projects:()=>state.projects,people:()=>Object.entries(state.users).map(([email,u])=>({email,name:u.name||email})),hasItems:()=>state.items.some(i=>String(i.desc||'').trim()),setMode:mode=>{formDoc={...collectForm(),preparationMode:mode};renderBuilder();scheduleDraft();},apply:applyPreparedDocument});
    window.HTSettlements.init({fetchJSON,toast,billFromSettlement,director:canManageMaterials,fileUrl,signal:session.signal,canLeave:canLeaveSettlement,saved:record=>{state.settlements=[record,...state.settlements.filter(s=>s.id!==record.id)];},modeChanged:mode=>{if($("#docType").value!=="internal")return;const custom=mode==="custom",host=$("#obracunEditor");host.classList.toggle("hidden",!custom);if(custom){formDoc.obracun={mode:"custom",periodFrom:$("#settleFrom").value,periodTo:$("#settleTo").value};HTObracunEditor.render($("#obracunEditorBody"),formDoc.obracun);}else formDoc.obracun=null;},useItems:useJournalReport,headers:()=>({...accessToken?{Authorization:'Bearer '+accessToken}:{},...financeToken?{'X-Finance-Token':financeToken}:{}})});
    window.HTObracunEditor?.bind({fetchJSON,toast,billFromSettlement,createInvoice:window.HTBillableSettlements?.createInvoice,
      canSeeNotes:()=>me?.roles?.some(role=>['Owner','CEO'].includes(role))===true,
      invoiceCreated:doc=>{state.docs=[doc,...state.docs.filter(row=>row.id!==doc.id)];renderDocs();},
      headers:()=>({...accessToken?{Authorization:'Bearer '+accessToken}:{},...financeToken?{'X-Finance-Token':financeToken}:{}}),document:()=>formDoc,assign:next=>{formDoc={...formDoc,obracun:next};const summary={...next,from:next.periodFrom,to:next.periodTo,editor:true};state.settlements=[summary,...state.settlements.filter(s=>s.id!==next.id)];const host=$("#obracunEditor");if(host){host.classList.remove("hidden");HTObracunEditor.render($("#obracunEditorBody"), next);}}});
    window.HTPayrollDraft?.init({fetchJSON,toast,reload:loadPayrollArchive});$('#payrollMonth').addEventListener('change',()=>{window.HTPayrollDraft?.reset();loadPayrollArchive();});
    $('#payrollUploadForm').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button'),file=$('#payrollDocumentFile').files[0];if(!file)return;if(file.size>8*1024*1024)return toast('Datoteka je večja od 8 MB.',true);button.disabled=true;try{const fd=new FormData();fd.append('month',$('#payrollMonth').value);fd.append('type',$('#payrollDocumentType').value);fd.append('file',file);await fetchJSON('/finance/payroll/documents',{method:'POST',body:fd});$('#payrollDocumentFile').value='';await loadPayrollArchive();toast('Plačilni dokument shranjen.');}catch(error){toast(error.message,true);}finally{button.disabled=false;}};
    const toggle=$('#sidebarToggle');
    function setSidebar(collapsed){$('#appShell').classList.toggle('sidebar-collapsed',collapsed);toggle.setAttribute('aria-expanded',String(!collapsed));toggle.title=toggle.ariaLabel=collapsed?'Razširi navigacijo':'Zoži navigacijo';toggle.innerHTML='<i class="fa-solid '+(collapsed?'fa-angles-right':'fa-angles-left')+'"></i>';}
    $('#sideNav').querySelectorAll('[data-view]').forEach(button=>{button.title=button.textContent.trim();button.setAttribute('aria-label',button.title);});
    $('#financeLogout').onclick=async()=>{
if(!confirm('Se želiš odjaviti iz HOUSETECH OPS? Neshranjen lokalni osnutek bo odstranjen.'))return;
const button=$('#financeLogout');button.disabled=true;
try{await fetchJSON('/auth/logout',{method:'POST',finance:false,local401:true});}
catch(e){if(e.status!==401){toast('Odjava strežnika ni uspela: '+e.message,true);button.disabled=false;return;}}
clearTimeout(draftTimer);
[draftKey,'finance_token','jwt','me','pendingNfcMaterialIds'].forEach(key=>localStorage.removeItem(key));
endFinanceSession();
window.google?.accounts?.id?.disableAutoSelect?.();
location.replace('./index.html');
};
    setSidebar(localStorage.getItem('financeSidebarCollapsed')==='true');
    toggle.onclick=()=>{const collapsed=!$('#appShell').classList.contains('sidebar-collapsed');setSidebar(collapsed);localStorage.setItem('financeSidebarCollapsed',String(collapsed));};
    
    $("#twofaSubmit").onclick = verify2FA;
    $("#twofaCode").addEventListener("keydown", e=>{ if(e.key==="Enter"){ e.preventDefault(); verify2FA(); } });
    $("#twofaSetup").onclick = setup2FA;
    $("#twofaCopy").onclick = async()=>{ await navigator.clipboard.writeText($("#twofaOtpAuth").value || ""); toast("Kopirano."); };
    document.querySelectorAll("#financeSidebar [data-view]").forEach(b=>b.addEventListener("click", (event)=>{
      if(event.target.closest('[data-new-document]')){event.preventDefault();return;}
      if(b.dataset.docType){state.docsFocus=b.dataset.docType; state.newDocType=contextualNewType(b.dataset.docType);}
      switchView(b.dataset.view);
    }));
    const taxControls=["builderIssuer","builderRecipient","builderCountry","builderReverse","builderHousing","builderTaxReason","builderTaxManual"];
    const captureTax=()=>{formDoc=collectForm();formDoc.vatConfirmed=false;renderIssueChecks();scheduleDraft();};
    taxControls.forEach(id=>$("#"+id)?.addEventListener("input",captureTax));
    $$('[name="builderSupplyType"]').forEach(el=>el.addEventListener("change",captureTax));
    ["docType","builderPersonSelect","docStatus","docNo","docDate","dueDate","advancePaidDate","serviceDate","serviceFrom","serviceTo","issuePlace","payMethod","customerSelect","projectSelect","referenceDoc","vatMode","notes","propertyAddress","paymentDays","advancePercent"].forEach(id => $("#"+id)?.addEventListener("input", () => {
      if(id==="docType"&&$("#docType").value==="payslip"){
        $("#docType").value=formDoc.type||"";
        switchView('payroll',{preparePayroll:true});
        return;
      }
      if(id==="docType"&&(formDoc.type==='internal'||$("#docType").value==='internal')){
        const wanted=$("#docType").value;
        if(!canLeaveSettlement()){$("#docType").value=formDoc.type;return;}
        resetBuilder(wanted);
        return;
      }
      if(id==="serviceDate"&&$("#serviceFrom")) $("#serviceFrom").value=$("#serviceDate").value;
      if(id==="dueDate"){
        formDoc.dueDateManual=true;
        const span=(Date.parse($("#dueDate").value)-Date.parse($("#docDate").value))/86400000;
        if(Number.isSafeInteger(span)&&span>=0)$("#paymentDays").value=String(span);
      } if(id==="paymentDays") formDoc.dueDateManual=false;
      if(id==="customerSelect"||id==="docType"||id==="paymentDays"||id==="docDate"){ const c=state.customers.find(x=>x.id===$("#customerSelect").value); if(id==="customerSelect"){renderProjectOptions(c?.id||"", ""); if(c){$("#builderRecipient").value=c.vatStatus||"unverified"; $("#builderCountry").value=c.country||"SI";}} const decision=vatDecision(c); if((id==="customerSelect"||id==="docType")&&!(formDoc.type==="advance"&&formDoc.referenceDocId&&id==="customerSelect")){$("#vatMode").value=decision.mode; state.items.forEach(i=>{if(i.advanceDeduction)return; i.vat=decision.rate; i.reverseCharge=decision.mode==="reverse"; i.tax=decision.mode==="reverse"?{mode:"reverse",underlyingRate:$("#builderHousing")?.checked?9.5:22,vat:0}:undefined;}); if($("#builderReverse"))$("#builderReverse").checked=decision.mode==="reverse"; toast(decision.reason, decision.mode==="reverse");} const days=Number($("#paymentDays")?.value); if((id==="paymentDays"||(id==="docDate"&&formDoc.dueDateManual!==true))&&Number.isFinite(days)&&$("#docDate").value)$("#dueDate").value=$("#paymentDays").value===""?"":addDays($("#docDate").value, days); }
      if(id==="vatMode" && ["reverse","zero","exempt"].includes($("#vatMode").value)) state.items.forEach(i=>i.vat=0);
      if(['customerSelect','projectSelect','docType','referenceDoc'].includes(id)){
        state.items=state.items.filter(i=>!i.advanceDeduction);
        formDoc.advancesConfirmed=false;
        for(const option of $('#builderAdvances').options||[])option.selected=false;
      }
      let next=collectForm();
      if(id==='docType'&&editingDocId&&state.docs.find(d=>d.id===editingDocId)?.type!==next.type){editingDocId=null;next.id=uid();next.no='';next.status='Osnutek';delete next.sourceKey;}
      if(id==='docType'&&!editingDocId) next=ensureNewAdvancePaidDate(next);
      formDoc = next; renderBuilder(); scheduleDraft();
    }));
    $("#importJobsBtn").onclick=importProjectJobs;
    $("#newDocBtn").onclick = ()=>{if(canLeaveSettlement())resetBuilder($("#docType").value);};
    $("#saveDraftBtn").onclick = ()=>saveDocument({ issue:false });
    $("#issueDocBtn").onclick = ()=>saveDocument({ issue:true });
    $('#eInvoiceRequested')?.addEventListener('change',()=>{
      $('#eInvoiceError').classList.add('hidden');
      scheduleDraft();
      eInvoiceWarning();
    });
    if(window.HTFinanceLegal){
      HTFinanceLegal.schedule=()=>{
        clearTimeout(legalTimer);
        const generation=++legalGeneration,host=$("#legalCheck");
        if(!host)return;
        host.textContent="Preverjam davčne podatke …";
        legalTimer=setTimeout(async()=>{
          if(!["invoice","proforma","advance","credit"].includes($("#docType").value)){host.replaceChildren();return;}
          try{
            const draft=collectForm();
            const check=await fetchJSON("/finance/v5/document-check",{method:"POST",body:HTFinanceLegal.payload(draft,draft.totals)});
            if(generation===legalGeneration)HTFinanceLegal.renderCompliance(host,check);
          }catch{
            if(generation===legalGeneration)host.textContent="Pregled ni uspel. Pred izdajo znova preveri dokument.";
          }
        },450);
      };
      $("#paymentReference")?.addEventListener("input",e=>{
        HTFinanceLegal.referenceHint(e.target,$("#refHint"));HTFinanceLegal.schedule();
      });
    }
    $("#builderHousing")?.addEventListener("change",()=>{const facts=$("#builderHousingFacts");if(facts)facts.hidden=!$("#builderHousing").checked;});
    $("#previewDocBtn").onclick = ()=>openPreview(); $("#pdfPreviewClose")?.addEventListener("click", ()=>$("#pdfPreviewDialog")?.close()); $("#serviceRangeToggle")?.addEventListener("click", ()=>{formDoc.serviceRangeOn=formDoc.serviceRangeOn!==true; if(!formDoc.serviceRangeOn)formDoc.serviceRange={...(formDoc.serviceRange||{}),to:""}; renderBuilder(); scheduleDraft();}); $("#confirmAllSuggestions")?.addEventListener("click", ()=>{state.items.forEach(row=>{if(row.priceSuggested||row.generated)row.priceConfirmed=true;}); formDoc.vatConfirmed=true; formDoc.advancesConfirmed=true; renderIssueChecks();scheduleDraft();});
    let worklistDraft=null;
    $('#worklistPrepare')?.addEventListener('click', async()=>{
      const text=$('#worklistText')?.value||'';
      if(!text.trim()) return toast('Vpiši, kaj je treba narediti.', true);
      // The legacy worklist button uses the same server-side review as the main builder.
      const type=$('#docType').value;
      let plan;
      try{
        plan=await fetchJSON('/finance/v5/document-plan',{method:'POST',body:{type,text,date:$('#docDate').value}});
      }catch(error){return toast(error.message,true);}
      if(type!==$('#docType').value||text!==$('#worklistText').value)return;
      const lines=plan.items.filter(i=>i.type!=='section').map(row=>({...row,
        name:row.description,description:row.detail||'',refKind:row.kind==='MATERIAL'?'material':'service'}));
      const result={lines,questions:plan.questions||[],groups:lines.map(row=>({source:row.sourceText,lines:[row]}))};
      worklistDraft=result;
      const host=$('#worklistPreview');
      host.classList.remove('hidden');
      host.innerHTML='<p>'+esc(result.questions.join(' '))+'</p>'+result.groups.map(group=>
        '<div class="worklist-group"><p>'+esc(group.source)+'</p><ul>'+group.lines.map(row=>
          '<li>'+esc(row.name)+' · '+esc(row.qty??'—')+' '+esc(row.uom||'')+' · '+(row.price==null?'brez cene':esc(money(row.price)))+'</li>'
        ).join('')+'</ul></div>').join('')+'<div class="row-actions"><button type="button" class="btn btn-primary" id="worklistAdd">Dodaj v dokument</button><button type="button" class="btn" id="worklistCancel">Prekliči</button></div>';
      $('#worklistCancel').onclick=()=>{worklistDraft=null;host.classList.add('hidden');host.innerHTML='';};
      $('#worklistAdd').onclick=()=>{
        if(!worklistDraft) return;
        if(state.items.some(row=>row.type!=='section'&&String(row.desc||row.name||'').trim())&&!confirm('Dodam pripravljene postavke k obstoječim?')) return;
        if(type!==$('#docType').value||text!==$('#worklistText').value)return toast('Ponovi pripravo za trenutni spisek.',true);
        state.items.push(...worklistDraft.lines.map(row=>({...row,id:uid(),desc:row.name,discount:0,vat:null})));
        formDoc.preparationQuestions=[...new Set([...(formDoc.preparationQuestions||[]),...worklistDraft.questions])];
        worklistDraft=null;host.classList.add('hidden');host.innerHTML='';
        renderItems();scheduleDraft();
        toast('Postavke so dodane. Preglej predloge pred izdajo.');
      };
    }); document.querySelectorAll("[data-settings-tab]").forEach(b=>b.addEventListener("click", ()=>showSettingsTab(b.dataset.settingsTab))); document.querySelectorAll("[data-catalog-tab]").forEach(b=>b.addEventListener("click", ()=>showCatalogTab(b.dataset.catalogTab))); showSettingsTab("company"); showCatalogTab("stock");
    $("#quickCustomerBtn").onclick = ()=>openCustomerModal();
    $("#addCustomerBtn").onclick = ()=>openCustomerModal();
    $("#addServiceBtn").onclick = ()=>openServiceModal();
    $("#docSearch").addEventListener("input", renderDocs);
    $("#docSearchClear")?.addEventListener("click",()=>{$("#docSearch").value="";renderDocs();});
    $("#docFiltersClear")?.addEventListener("click",()=>{["docFilterYear","docFilterType","docFilterStatus","docFilterCustomer","docFilterProject"].forEach(id=>{if($("#"+id))$("#"+id).value="all";});$("#docSearch").value="";renderDocs();});
    $("#docFilterType").addEventListener("change", renderDocs);$("#docFilterYear").addEventListener("change",renderDocs);
    $("#docFilterStatus").addEventListener("change", renderDocs);
    $("#customerSearch").addEventListener("input", renderCustomers);
    $("#saveSettingsBtn").onclick = saveSettings;
    $("#setLogo")?.addEventListener("change",()=>{
      const file=$("#setLogo").files&&$("#setLogo").files[0];
      if(!file) return;
      if(!/^image\/(png|jpeg)$/.test(file.type)) return toast("Logo mora biti PNG ali JPG.", true);
      const reader=new FileReader();
      reader.onload=()=>{
        const img=new Image();
        img.onload=()=>{
          const fit=window.HTDocumentItems.fitLogoPixels(img.naturalWidth, img.naturalHeight);
          const canvas=document.createElement("canvas");
          canvas.width=fit.width; canvas.height=fit.height;
          const ctx=canvas.getContext("2d");
          ctx.clearRect(0,0,fit.width,fit.height);
          ctx.drawImage(img,0,0,fit.width,fit.height);
          const png=file.type==="image/png";
          let url=canvas.toDataURL(png?"image/png":"image/jpeg", 0.92);
          if(!png){let quality=0.92; while(logoBytes(url)>500*1024 && quality>0.45){quality=Math.round((quality-0.07)*100)/100; url=canvas.toDataURL("image/jpeg", quality);}}
          if(logoBytes(url)>500*1024) return toast("Logo je lahko velik največ 500 KB.", true);
          state.settings.logoDataUrl=url; renderSettings();
        };
        img.onerror=()=>toast("Logotipa ni mogoče prebrati.", true);
        img.src=String(reader.result||"");
      };
      reader.readAsDataURL(file);
    });
    $("#setLogoClear")?.addEventListener("click",()=>{state.settings.logoDataUrl="";if($("#setLogo"))$("#setLogo").value="";renderSettings();});
    $("#entityClose").onclick = closeEntity;
    $("#entityCancel").onclick = closeEntity;
    $("#modalBackdrop").onclick = closeEntity;
  }

  function bindCatalogCleanup(){
    const panel=$("#catalogCleanup"); if(!panel) return;
    const allowed=canManageMaterials();
    panel.classList.toggle("hidden", !allowed);
    if(!allowed) return;
    const status=$("#catalogCleanupStatus");
    const report=$("#cleanupReport");
    let planHash='',backupId='',version=0;
    const approve=$('#cleanupApprove'),apply=$('#cleanupApply'),undo=$('#cleanupRollback');
    function reset(){
      version++;planHash='';apply.disabled=approve.disabled=true;
      report.textContent='Za pregled izberi izvorno in ciljno storitev.';
    }
    function latest(id){
      backupId=id||'';undo.disabled=!backupId;
      undo.title=backupId?'Povrni kopijo '+backupId:'Brez preverjene kopije';
    }
    reset();latest();
    $('#cleanupFrom').onchange=$('#cleanupTo').onchange=reset;
    const route='/finance/catalog/cleanup/';
    fetchJSON(route+'latest').then(r=>{if(!backupId)latest(r.backupId);}).catch(()=>{});
    async function run(action){
      const mappings=[{fromId:$('#cleanupFrom').value,toId:$('#cleanupTo').value}];
      if(action==='rollback'&&!confirm('Povrnem stanje cenika, materiala in dokumentov iz zadnje kopije pred čiščenjem?'))return;
      if(action==='apply'&&!confirm('Izvedem pregledano preslikavo in ustvarim varnostno kopijo?'))return;
      const request=++version;
      const button=$('#cleanup'+action[0].toUpperCase()+action.slice(1));
      button.disabled=true;
      try{
        const result=await fetchJSON(route+action,{method:'POST',body:{mappings,planHash,backupId}});
        if(action==='apply'||action==='rollback'){
          reset();latest(result.backupId&&action==='apply'?result.backupId:'');
          status.textContent=(action==='apply'?'Preslikava izvedena · kopija ':'Katalog povrnjen iz kopije ')+result.backupId;
          await loadAll();return;
        }
        if(request!==version)return;
        const count=result.approvals||0,required=result.required||result.requiredApprovals;
        if(action==='preview'){
          planHash=result.canApply?result.planHash:'';
          const p=result.mappings[0],q=result.preservedQuantities[0];
          report.textContent=result.errors.length?result.errors.join(' '):
            p.fromName+' → '+p.toName+' · Prenos '+p.historicalQty+' · Skupaj '+q.historicalQty+
            ' · Spremenjeni osnutki '+result.affectedDrafts.length+' · Nespremenjeni izdani in arhivirani dokumenti '+result.issuedUntouched+' · Izbrisov 0';
        }
        status.textContent='Odobritve '+count+' / '+required;
        approve.disabled=!planHash||action==='approve'||count>=required;
        apply.disabled=!planHash||count<required;
      }catch(error){if(request===version){reset();status.textContent=error.message;}toast(error.message,true);}
      finally{if(action==='preview'||action==='rollback')button.disabled=action==='rollback'&&!backupId;}
    }
    for(const action of ['Preview','Approve','Apply','Rollback'])$('#cleanup'+action).onclick=()=>run(action.toLowerCase());
  }

  async function init(){
    applyTheme();
    bind();
    HTSession.watch();
    try{
      const restored=await HTSession.restore();
      if(session.signal.aborted)return;
      me=restored;
      if(HTSession.resumeMaterial(me))return;
      accessToken=localStorage.getItem('jwt')||'';
      financeToken=localStorage.getItem('finance_token')||'';
      if(!hasFinanceRole())return showAuthGate();
      // The old unscoped draft has no reliable owner. Do not adopt or overwrite it.
      draftKey='ht_finance_draft_v3:'+HTSession.scope(me);
      if(!await check2FA())return;
      showApp();
      bindCatalogCleanup();
      await loadRules();
      await loadAll();
      await restoreFinanceView();
    }catch(e){
      if(e.status === 503) return HTSession.unavailable();
      showAuthGate();
      if(e.status !== 401 && e.message !== "AUTH_REQUIRED") toast("Napaka pri nalaganju Finance Pro: " + e.message, true);
    }
  }
  document.addEventListener("DOMContentLoaded", init);
  window.addEventListener("hashchange",()=>restoreFinanceView().catch(e=>toast(e.message,true)));

  $('#addTxBtn')?.addEventListener('click',HTSaveGuard.wrap(async()=>{ const description=prompt('Opis transakcije:'); if(!description)return; const amount=toNum(prompt('Znesek EUR:')); if(!amount)return; const type=(prompt('Tip: priliv ali odliv?','odliv')||'odliv').toLowerCase().startsWith('p')?'in':'out'; const category=prompt('Kategorija (material, gorivo, trgovina, plača, drugo):','drugo')||'drugo'; state.transactions.push({id:uid(),date:today(),description,amount:Math.abs(amount),type,category}); await saveTransactions(); },'finance:add-transaction'));
  document.addEventListener('click',async e=>{ const a=e.target.closest('[data-del-tx]'); if(a){try{await saveTransactions(state.transactions.filter(x=>x.id!==a.dataset.delTx));}catch(e){toast(e.message,true);}} const edit=e.target.closest('[data-edit-rec]');if(edit){openReceivedModal(state.received.find(x=>x.id===edit.dataset.editRec));return;}const paid=e.target.closest('[data-paid-rec]');if(paid){const row=state.received.find(x=>x.id===paid.dataset.paidRec);if(!row||hasPartial(row)||row.status==='Za pregled')return;openEntity('Potrdi plačilo prejetega računa',[{id:'recPaidDate',label:'Dejanski datum plačila',type:'date',value:today()}],async()=>{const date=$('#recPaidDate').value;if(!date||date>today())throw new Error('Vnesi veljaven datum plačila.');const updated=await fetchJSON('/finance/received/'+encodeURIComponent(row.id)+'/payment',{method:'PATCH',body:{paidDate:date}});state.received=state.received.map(x=>x.id===updated.id?updated:x);renderReceived();renderDashboard();toast('Račun je označen kot plačan.');});return;}const b=e.target.closest('[data-del-rec]'); if(b&&confirm('Res izbrišem prejeti račun iz evidence?')){try{await saveReceived(state.received.filter(x=>x.id!==b.dataset.delRec));}catch(e){toast(e.message,true);}} });
  function openReceivedModal(data={}){
    if(data.source==='pdf'&&!data.recognizedInvoiceNo)data={...data,recognizedInvoiceNo:data.no||''};
    let assign;
    openEntity(data.id ? 'Uredi prejeti račun' : data.source==='pdf'?'Prejeti račun – pregled analize':'Nov prejeti račun', [
      {id:'rSupplier',label:'Dobavitelj',value:data.supplier||''},{id:'rVat',label:'SI DDV / davčna',value:data.vatId||''},
      {id:'rNo',label:'Številka računa',value:data.no||''},{id:'rDate',label:'Datum računa',type:'date',value:data.date||(data.source==='pdf'?'':today())},
      {id:'rDue',label:'Rok plačila',type:'date',value:data.dueDate||''},{id:'rAmount',label:'Znesek z DDV',type:'number',value:data.amount??''},
      {id:'rNet',label:'Osnova brez DDV',type:'number',value:data.net??''},{id:'rVatAmount',label:'DDV znesek',type:'number',value:data.vatAmount??''},
      {id:'rIban',label:'IBAN',value:data.iban||''},{id:'rRef',label:'Sklic',value:data.reference||''},
      {id:'rStatus',label:'Status plačila',value:data.status||'Odprto'},{id:'rCategory',label:'Kategorija stroška',value:data.category||''}
    ], async()=>{
      const obj={...data,id:data.id||uid(),supplier:$('#rSupplier').value.trim(),vatId:$('#rVat').value.trim().toUpperCase(),no:$('#rNo').value.trim(),date:$('#rDate').value,dueDate:$('#rDue').value,status:$('#rStatus').value,amount:toNum($('#rAmount').value),net:toNum($('#rNet').value),vatAmount:toNum($('#rVatAmount').value),iban:$('#rIban').value.trim(),reference:$('#rRef').value.trim(),category:$('#rCategory').value.trim(),source:data.source||'manual',analysisConfidence:data.analysisConfidence||null};
      assign(obj);
      if(!obj.date||!obj.supplier||!obj.no||['rAmount','rNet','rVatAmount'].some(k=>$('#'+k).value==='')||Math.abs(obj.net+obj.vatAmount-obj.amount)>.02)throw new Error('Preveri datum, dobavitelja, številko ter osnova + DDV = skupaj.');
      const list=state.received.filter(x=>x.id!==obj.id); list.push(obj); await saveReceived(list);
    });
    $('#rStatus').outerHTML='<select id="rStatus"><option>Odprto</option><option>Plačano</option><option>Stornirano</option></select>';
    if(hasPartial(data))$('#rStatus').append(new Option('Delno plačano','Delno plačano'));
    $('#rStatus').value=hasPartial(data)?'Delno plačano':isPaid(data)?'Plačano':isCancelled(data)?'Stornirano':'Odprto';
    $('#rStatus').disabled=!!data.bankPayments?.length||hasPartial(data);
    assign=projectFinance.allocationEditor(data,true);

    const box=document.createElement('div');box.className='field wide';box.innerHTML='<button type="button" class="btn" data-vat-find>Preveri dobavitelja po davčni številki</button><p data-vat-result role="status"></p><button type="button" class="btn" data-vat-use hidden>Izpolni polno ime</button>';$('#entityBody').appendChild(box);
    const lookup=async(event)=>{const manual=Boolean(event);const supplierBefore=$('#rSupplier')?.value,vat=$('#rVat')?.value.trim(),digits=vat?.replace(/^SI\s*/i,'').replace(/\s/g,'');if(!/^\d{8}$/.test(digits||''))return;const own=String(state.settings.companyVat||'').replace(/\D/g,'');if(own&&digits===own){box.querySelector('[data-vat-result]').textContent='To je davčna številka vašega podjetja, ne dobavitelja.';return;}const button=box.querySelector('[data-vat-find]'),note=box.querySelector('[data-vat-result]'),use=box.querySelector('[data-vat-use]');button.disabled=true;use.hidden=true;note.textContent='Preverjam davčno številko v FURS …';try{const local=state.customers.find(c=>String(c.vatId||'').replace(/^SI\s*/i,'').replace(/\s/g,'')===digits);const result=local?{candidates:[local]}:await fetchJSON('/finance/v5/customers/lookup',{method:'POST',body:{query:vat},timeout:85000});if(!box.isConnected||$('#rVat').value.trim()!==vat)return;const found=(result.candidates||[]).filter(r=>String(r.taxId||r.vatId||'').replace(/^SI\s*/i,'').replace(/\s/g,'')===digits);if(found.length!==1){note.textContent='Ni enoličnega zadetka. Preveri dobavitelja ročno.';return;}const r=found[0],names=HTCompanyName.names(r);note.textContent=[names.short,r.address,r.post,r.taxId||r.vatId].filter(Boolean).join(' · ')+' — preveri, da gre za dobavitelja, ne kupca.';if(r.name&&$('#rSupplier').value===supplierBefore&&(manual||!data.id||!supplierBefore)){ $('#rSupplier').value=names.short;note.textContent=names.short+' — samodejno izpolnjeno po enolični davčni številki. Preveri na izvirniku.';}use.hidden=names.short===names.full;use.onclick=()=>{if($('#rVat').value.trim()===vat)$('#rSupplier').value=names.full;};}catch(e){note.textContent='Register trenutno ni dosegljiv. Podatke lahko vneseš ročno.';}finally{button.disabled=false;}};
    box.querySelector('[data-vat-find]').onclick=lookup;if(data.source==='pdf'&&data.vatId)lookup();
    if(data.analysisMessage){ const body=$('#entityBody'); body.insertAdjacentHTML('afterbegin',`<div class="analysis-note field wide"><b>AI/PDF analiza</b><br>${esc(data.analysisMessage)}</div>`); }
  }
  $('#addReceivedBtn')?.addEventListener('click',()=>openReceivedModal({source:'manual'}));
  $('#analyzeReceivedPdfBtn')?.addEventListener('click',()=>$('#receivedPdfInput')?.click());
  $('#receivedPdfInput')?.addEventListener('change',async e=>{
    const file=e.target.files?.[0]; if(!file)return;
    const btn=$('#analyzeReceivedPdfBtn'); btn?.classList.add('pdf-working');
    try{ const fd=new FormData(); fd.append('invoice',file); const data=await fetchJSON('/finance/received/analyze',{method:'POST',body:fd}); openReceivedModal(data); toast('PDF analiziran – preveri podatke in potrdi.'); }catch(err){ toast('PDF analize ni bilo mogoče dokončati: '+err.message); }finally{btn?.classList.remove('pdf-working'); e.target.value='';}
  });



  // Import preview and publication always remain explicit user actions.
  let bankPreview=[],bankPreviewAccounts=[];
  const errorText=e=>e?.data?.message||e?.data?.error||e?.message||String(e||'Neznana napaka.');
  function warnings(errors){return errors?.length?`<div class="validation"><b>Napake dokumentov:</b><br>${errors.map(x=>`${esc(x.file)}: ${esc(x.error)}`).join('<br>')}</div>`:'';}
  async function importRequest(url,form,host){
    session.signal.throwIfAborted();
    const job=crypto.randomUUID();let timer,xhr;
    const status=document.createElement('p');status.className='analysis-note';status.setAttribute('role','status');status.setAttribute('aria-live','polite');host.replaceChildren(status);status.textContent='Nalaganje dokumentov...';
    const poll=async()=>{try{const p=await fetchJSON('/finance/import-progress/'+job);if(p.message)status.textContent=p.message;}catch{} };
    try{return await new Promise((resolve,reject)=>{
      xhr=new XMLHttpRequest();requests.add(xhr);
      xhr.onabort=()=>reject(new DOMException('Nalaganje je preklicano.','AbortError'));
      xhr.open('POST',API_BASE+url);xhr.setRequestHeader('Authorization','Bearer '+accessToken);if(financeToken)xhr.setRequestHeader('X-Finance-Token',financeToken);xhr.setRequestHeader('X-Import-Job',job);
      xhr.upload.onprogress=e=>{status.textContent=e.lengthComputable?`Nalaganje dokumentov... ${Math.round(e.loaded/e.total*100)} %`:'Nalaganje dokumentov...';};
      xhr.upload.onload=()=>{status.textContent='Pripravljam analizo dokumentov...';timer=setInterval(poll,1000);poll();};
      xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{return reject(new Error('Strežnik ni vrnil JSON.'));}if(xhr.status>=200&&xhr.status<300)resolve(data);else reject(Object.assign(new Error(data.message||data.error||'Napaka strežnika'),{data}));};
      xhr.onerror=()=>reject(new Error('Povezava s strežnikom je prekinjena.'));xhr.send(form);
    });}finally{clearInterval(timer);requests.delete(xhr);}
  }
  $('#bankImportBtn')?.addEventListener('click',()=>$('#bankImportInput').click());
  $('#bankImportInput')?.addEventListener('change',async e=>{
    const file=e.target.files?.[0];if(!file)return;const host=$('#bankImportPreview'),btn=$('#bankImportBtn');btn.disabled=true;
    try{
      const fd=new FormData();fd.append('statement',file);fd.append('accountId',$('#bankImportAccount').value);const r=await importRequest('/finance/bank/import',fd,host);bankPreview=r.transactions||[];bankPreviewAccounts=r.accounts||[];const q=r.summary;const bankStatus=$('#bankImportStatus');if(bankStatus)bankStatus.textContent='Analiziranih '+(q.totalParsed??q.transactionsFound)+'. Novih '+(q.imported??q.newTransactions)+'. Preskočenih dvojnikov '+(q.duplicatesSkipped??q.duplicates)+'. '+(q.autoMatched||0)+' povezav z dokazom. '+(q.review||0)+' predlogov ostane odprtih.';
      if(bankStatus)bankStatus.textContent+=' Preveri izpisek in dokaze za povezave. Predogled velja 30 minut.';
      host.innerHTML=warnings(r.errors)+bankPreviewAccounts.filter(a=>a.closingBalance!=null).map(a=>`<p><b>${esc(a.bankName||a.name)} · ${esc(a.accountIban||a.cardLast4)}</b>: ${qty(a.closingBalance)} ${esc(a.currency)} · ${esc(a.balanceDate)}</p>`).join('')+`<div class="import-summary">${[[q.filesAnalyzed,'datotek analiziranih'],[q.transactionsFound,'transakcij najdenih'],[q.newTransactions,'novih'],[q.duplicates,'že obstaja'],[q.autoMatched,'predlaganih avtomatskih povezav'],[q.review,'transakcij za pregled']].map(([n,label])=>`<div><b>${n}</b> ${label}</div>`).join('')}</div>`+
      `<div class="table-wrap"><table class="data-table"><thead><tr><th>Datum / valuta</th><th>Lastni račun / partner</th><th>Namen / sklic</th><th>Tip</th><th>Znesek</th><th>Povezava</th></tr></thead><tbody>${bankPreview.map(t=>`<tr><td>${esc(t.date)}<small>${esc(t.valueDate)}</small><small>${esc(t.sourceFile||'')}</small></td><td><b>${esc(t.accountIban|| (bankPreviewAccounts.find(a=>a.id===t.accountId)||state.bankSummary?.accounts.find(a=>a.id===t.accountId))?.name||'Lastni račun ni prepoznan')}</b><small>${esc(t.payerPayee)} · ${esc(t.iban)}</small></td><td>${esc(t.purpose||t.description)}<small>${esc(t.reference)}</small></td><td>${t.type==='in'?'PRILIV':'ODLIV'}</td><td>${qty(t.amount)} ${esc(t.currency)}</td><td>${t.duplicateKind==='possible'?'<label><input type="checkbox" data-distinct="'+esc(t.id)+'"> Možen dvojnik · potrjujem ločeno plačilo</label>':t.duplicate?'ŽE OBSTAJA':t.matchStatus==='auto'?'Predlagana povezava · '+esc(t.match?.label)+'<small>'+esc(projectFinance.signals(t.match?.signals).join(' · '))+'</small>':t.matchStatus==='review'?'Za pregled: '+(t.matchCandidates||[]).map(c=>esc(c.label)).join(', '):'Novo'}</td></tr>`).join('')}</tbody></table></div><button id="commitBankImport" class="btn btn-primary" ${q.newTransactions||bankPreviewAccounts.length||bankPreview.some(t=>t.duplicateKind==='possible')?'':'disabled'}>Potrdi uvoz novih transakcij</button>`;
      $('#commitBankImport').onclick=async function(){this.disabled=true;try{const result=await fetchJSON('/finance/bank/commit',{method:'POST',body:{transactions:bankPreview,accounts:bankPreviewAccounts,distinct:[...host.querySelectorAll('[data-distinct]:checked')].map(e=>e.dataset.distinct),confirmed:true}});const skipped=bankPreview.length-result.added;const bankStatus=$('#bankImportStatus');if(bankStatus)bankStatus.textContent='Shranjenih '+(result.imported??result.added)+'. Preskočenih dvojnikov '+skipped+'. '+(result.review||0)+' predlogov ostane odprtih.';host.innerHTML=`<div class="analysis-note">${q.filesAnalyzed} datotek analiziranih · ${q.transactionsFound} transakcij najdenih · ${result.added} novih · ${skipped} preskočenih · ${result.autoMatched} računov avtomatsko povezanih · ${result.review} transakcij za pregled</div>`;await loadAll();}catch(err){toast(errorText(err),true);this.disabled=false;}};
    }catch(err){host.innerHTML=`<p class="validation">${esc(errorText(err))}</p>`;}finally{btn.disabled=false;e.target.value='';}
  });
  let confirmedRules=[],rulesVisible=50;
  function renderRules(){
    const q=($('#aiRulesSearch').value||'').trim().toLocaleLowerCase('sl'),rows=confirmedRules.slice().reverse().filter(r=>[r.from,r.to,r.category,r.supplier,r.uom].join(' ').toLocaleLowerCase('sl').includes(q));
    $('#aiRulesCount').textContent=String(confirmedRules.length);
    $('#aiRulesList').innerHTML=rows.slice(0,rulesVisible).map(r=>`<div class="list-row"><div><b>${esc(r.from)} → ${esc(r.to)}</b><small>${esc(r.category||'')} ${esc(r.supplier||'')}${r.price!=null?' · '+money(r.price):''} ${esc(r.uom||'')}</small><small>${esc(r.source||r.type)} · ${esc(r.confirmedBy)} · ${esc(new Date(r.confirmedAt).toLocaleString('sl-SI'))}</small></div>${r.revokedAt?'Preklicano · '+esc(r.revokedBy)+' · '+esc(new Date(r.revokedAt).toLocaleString('sl-SI')):`<button class="btn" data-rule-delete="${esc(r.id)}">Prekliči</button>`}</div>`).join('')||'<p class="muted">Ni pravil.</p>';
    $('#aiRulesMore').classList.toggle('hidden',rows.length<=rulesVisible);
  }
  async function loadRules(){try{confirmedRules=await fetchJSON('/finance/ai/rules');renderRules();}catch(e){$('#aiRulesList').textContent=errorText(e);}}
  $('#aiRulesSearch').addEventListener('input',()=>{rulesVisible=50;renderRules();});
  $('#aiRulesMore').addEventListener('click',()=>{rulesVisible+=50;renderRules();});
  $('#aiRulesList')?.addEventListener('click',async e=>{const b=e.target.closest('[data-rule-delete]');if(!b||!confirm('Prekličem pravilo za prihodnje predloge?'))return;try{await fetchJSON('/finance/ai/rules/'+encodeURIComponent(b.dataset.ruleDelete),{method:'DELETE'});await loadRules();}catch(err){toast(errorText(err),true);}});
  window.addEventListener('storage',e=>{if(e.key==='jwt'&&!e.newValue){accessToken='';financeToken='';showAuthGate();}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)applyTheme();});window.addEventListener('storage',e=>{if(e.key==='theme')applyTheme();});
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-link-tx]');if(!b)return;const t=state.transactions.find(x=>x.id===b.dataset.linkTx);if(!t)return;b.disabled=true;try{
   const data=await fetchJSON('/finance/transactions/'+encodeURIComponent(t.id)+'/candidates');const candidates=data.candidates||[],exact=candidates.filter(c=>c.exactAmount&&!c.fx),foreign=candidates.filter(c=>c.fx),partial=candidates.filter(c=>c.partial&&!c.fx&&!c.exactAmount),others=candidates.filter(c=>!c.partial&&!c.exactAmount&&!c.fx);
   openEntity('Poveži transakcijo z računom',[{id:'bankCandidateFilter',label:'Išči po dobavitelju / kupcu ali številki',value:'',wide:true},{id:'linkDocument',label:t.type==='out'?'Prejeti račun · dobavitelj':'Izdani račun · kupec',value:'',wide:true}],async()=>{
    const chosen=[...exact,...partial,...foreign].find(c=>c.id===$('#linkDocument').value);if(!chosen)throw Error('Izberi račun z ustreznim odprtim zneskom.');
    if(chosen.ibanConflict&&!confirm('IBAN se razlikuje. Potrjuješ, da gre za pravi račun?'))throw Error('Povezava ni potrjena.');
    let payment={};
    if(chosen.partial){
      if(!confirm('Potrdi delno plačilo · '+chosen.label+' · '+money(t.amount)+'. Preostane '+money(chosen.after)+'.'))throw Error('Povezava ni potrjena.');
      payment.confirmPartial=true;
    }
    if(chosen.fx){
      const amounts=HTFinanceFX.settle(chosen.remaining,t.amount,$('#fxFee').value);
      if(!confirm('Potrdi celotno plačilo računa '+chosen.label+' · '+chosen.partner+' · '+money(amounts.paidEUR)+' in provizijo '+money(amounts.feeEUR)+'. Tečajna razlika '+money(amounts.differenceEUR)+'.'))throw Error('Povezava ni potrjena.');
      payment={...amounts,fxConfirmed:true};
    }
    await fetchJSON('/finance/transactions/'+encodeURIComponent(t.id)+'/link',{method:'POST',body:{documentId:chosen.id,...payment,confirmDifferentPartner:chosen.ibanConflict===true}});await loadAll();await loadRules();
   });
   $('#linkDocument').outerHTML='<select id="linkDocument"></select>';
   const fees=document.createElement('label');
   fees.className='field wide';fees.hidden=true;
   fees.innerHTML='<span>Provizija, vključena v odliv (EUR)</span><input id="fxFee" inputmode="decimal" value="0"><output id="fxDelta"></output>';
   $('#entityBody').insertAdjacentHTML('beforeend','<div class="wide fp-evidence" id="linkReason" role="status"></div>');
   $('#entityBody').append(fees);
   function update(){
     projectFinance.evidence(candidates.find(c=>c.id===$('#linkDocument').value),t);
     const chosen=foreign.find(c=>c.id===$('#linkDocument').value);
     fees.hidden=!chosen;
     if(!chosen)return;
     const out=$('#fxDelta');
     try{
       const p=HTFinanceFX.settle(chosen.remaining,t.amount,$('#fxFee').value);
       out.textContent='Knjigovodsko '+money(p.bookedEUR)+' · Plačilo '+money(p.paidEUR)+' · Tečajna razlika '+money(p.differenceEUR)+' (pozitivna pomeni višji odliv)';
     }catch(e){out.textContent=e.message;}
   }
   $('#fxFee').oninput=update;$('#linkDocument').onchange=()=>{$('#fxFee').value='0';update();};
   const render=()=>{const q=$('#bankCandidateFilter').value,select=$('#linkDocument'),previous=select.value,append=(label,rows,disabled)=>{const group=document.createElement('optgroup');group.label=label;rows.filter(c=>searchLocalMatch(q,[c.partner,c.label,c.remaining,c.date])).forEach(c=>{const opt=new Option([c.partner||'Neznan partner',c.label,new Intl.NumberFormat('sl-SI',{style:'currency',currency:c.currency}).format(c.remaining),c.fx?[c.fx.amount,c.fx.currency,c.date,...projectFinance.signals(c.signals)].join(' '):c.proven?'ujema se sklic / številka':c.ibanConflict?'preveri IBAN':''].filter(Boolean).join(' · '),c.id);opt.disabled=disabled;group.append(opt);});if(group.children.length)select.append(group);};select.replaceChildren(new Option('Izberi račun',''));append('Ustrezen odprti znesek',exact,false);append('Delno plačilo · preveri preostanek',partial,false);append('Tuja valuta · ročna potrditev',foreign,false);append('Drugi odprti računi – znesek se ne ujema',others,true);if([...exact,...partial,...foreign].some(c=>c.id===previous))select.value=previous;update();};
   $('#bankCandidateFilter').oninput=render;render();$('#entitySave').textContent='Potrdi povezavo';const note=document.createElement('p');note.className='muted';note.textContent='Transakcija: '+transactionMoney(t)+' · '+(t.payerPayee||t.description||'')+' · '+exact.length+' računov z enakim odprtim zneskom. Preveri predlog in ročno izberi dokument.';$('#entityBody').prepend(note);
  }catch(err){toast(err.message,true);}finally{b.disabled=false;}});


  function logoBytes(url){const data=String(url||'').split(',')[1]||'';const clean=data.replace(/\s/g,'');return Math.floor(clean.length*3/4)-(clean.endsWith('==')?2:clean.endsWith('=')?1:0);}
  function renderProjectChain(){
    const host=$('#projectChain'); if(!host) return;
    const projectId=$('#projectSelect')?.value||'';
    const related=projectId?state.docs.filter(d=>String(d.projectId)===String(projectId)&&d.id!==(formDoc.id||editingDocId)):[];
    host.textContent=related.length?related.map(d=>docTypeLabel(d.type)+' '+(d.no||'Osnutek')).join(', '):'';
  }
  // Phase 2 can fill #offerOptions with equipment choices. Totals stay derived from the selected lines.
  function chainDocument(id, kind, selectedAdvance=null){
    const source=state.docs.find(d=>d.id===id); if(!source) return;
    if(kind==='invoice'&&source.type==='internal')return billFromSettlement(id);
    const type=kind==='advance'?'advance':kind==='credit'?'credit':kind==='proforma'?'proforma':'invoice';
    if(type==='advance' && !['offer','proforma'].includes(normalizeType(source.type))) return toast('Avans pripravim iz ponudbe ali predračuna.', true);
    if(type==='proforma' && normalizeType(source.type)!=='offer') return toast('Predračun pripravim iz ponudbe.', true);
    if(type==='invoice' && !['offer','proforma','advance','internal'].includes(normalizeType(source.type))) return toast('Končni račun pripravim iz ponudbe, predračuna ali avansa.', true);
    if(type==='credit' && normalizeType(source.type)!=='invoice') return toast('Dobropis pripravim iz računa.', true);
    if(type==='advance'){const linked=normalizeType(source.type)==='offer'?source:state.docs.find(d=>d.id===(source.sourceOfferId||source.referenceDocId)&&normalizeType(d.type)==='offer');const offerId=(linked&&normalizeType(linked.type)==='offer'?linked.id:source.sourceOfferId)||source.id;const offerNo=(linked&&normalizeType(linked.type)==='offer'?linked.no:source.sourceOfferNo)||source.no||'';editingDocId=null;formDoc=ensureNewAdvancePaidDate({...emptyDoc(),id:uid(),type,preparationMode:'auto',referenceDocId:source.id,sourceDocumentNo:source.no||'',sourceOfferId:offerId,sourceOfferNo:offerNo,sourceKey:'offer:'+offerId,customer:source.customer||{},projectId:source.projectId||'',propertyAddress:source.propertyAddress||'',taxProfile:{...(source.taxProfile||{})},vatMode:source.vatMode||'standard',dueDate:''});state.items=[];switchView('builder');renderBuilder();return;}
    if(type==='invoice'&&normalizeType(source.type)==='advance'){const original=state.docs.find(d=>d.id===source.referenceDocId);if(!original)return toast('Odpri izvorni predračun in izberi plačani avans.',true);chainDocument(original.id,'invoice',source);return;}
    const quotes=window.HTDocumentItems.configurationQuotes(source.items||[]);
    const configurable=quotes.groups.length&&(type==='invoice'||type==='proforma')&&['offer','proforma'].includes(normalizeType(source.type));
    const finish=async(picks)=>{
      editingDocId=null;
      const percent=Number(source.advancePercent);
      let items=picks?window.HTDocumentItems.applyConfiguration(source.items||[], picks): (source.items||[]).map(i=>({...i}));
      items=items.map(i=>({...i,id:uid()}));
      if(type==='advance' && Number.isFinite(percent) && percent>0) items=items.map(i=>({...i, qty:Number(i.qty)*percent/100}));
      if(type==='invoice' && normalizeType(source.type)==='advance') items.push({id:uid(), desc:'Odšteti avans '+(source.no||''), qty:1, uom:'kos', price:-(Number(source.totals?.net)||0), discount:0, vat:source.items?.[0]?.vat??22, advanceDeduction:true});
      formDoc={...emptyDoc(), type, status:'Osnutek', no:'', customer:source.customer||{}, projectId:source.projectId||'', project:source.project||'', propertyAddress:source.propertyAddress||'', referenceDocId:source.id, sourceDocumentNo:source.no||'', advanceDocIds:selectedAdvance?[selectedAdvance.id]:[], taxProfile:{...(selectedAdvance?.taxProfile||{}),...(source.taxProfile||{})}, taxManualConfirmed:source.taxManualConfirmed===true, taxManualReason:source.taxManualReason||'', vatMode:source.vatMode||'standard', payMethod:'TRR', advancePercent:source.advancePercent||''};
      if(selectedAdvance){const prepared=await fetchJSON('/finance/v5/advance-preview',{method:'POST',body:{...formDoc,items}});items=prepared.items;formDoc.advancesConfirmed=false;}
      state.items=items;
      switchView('builder');
      renderBuilder();
      toast(type==='credit'?'Dobropis se sklicuje na originalni račun.':'Dokument je pripravljen. Preveri postavke.');
    };
    if(!configurable&&!selectedAdvance) return finish(null).catch(e=>toast(e.message,true));
    openEntity(selectedAdvance?'Priprava končnega računa':'Izbira konfiguracije', [], async()=>{
      const picks={};
      document.querySelectorAll('[data-config-group]').forEach(sel=>{picks[sel.dataset.configGroup]=Number(sel.value);});
      await finish(picks);
    });
    $('#entitySave').textContent='Pripravi dokument';
    const box=document.createElement('div');box.className='wide configuration-modal';
    box.innerHTML=(selectedAdvance?`<div class="configuration-summary"><b>Podlaga: ${esc(source.no||'')}</b><span>Prejeti avans ${esc(selectedAdvance.no||'')}: ${esc(money(selectedAdvance.totals?.gross))}</span><small>Avans bo odštet od končnega računa.</small></div>`:'')+quotes.groups.map(group=>`<label class="field"><span>${esc(group.label)}</span><select data-config-group="${group.index}"><option value="-1">${esc(group.label)} (osnovna)</option>${group.options.map((opt,index)=>`<option value="${index}">${esc(opt.name)} · doplačilo ${esc(money(opt.surcharge))}</option>`).join('')}</select></label>`).join('');
    $('#entityBody').appendChild(box);
    const summary=document.createElement('div');summary.className='configuration-summary';box.appendChild(summary);
    const refresh=()=>{const picks={};box.querySelectorAll('[data-config-group]').forEach(el=>picks[el.dataset.configGroup]=Number(el.value));const t=HTFinanceCalc.documentTotals(window.HTDocumentItems.applyConfiguration(source.items||[],picks));summary.textContent='Skupaj: '+money(t.gross)+(selectedAdvance?' · Preostanek: '+money(t.gross-Number(selectedAdvance.totals?.gross||0)):'');};box.addEventListener('change',refresh);refresh();
  }
  async function showNumberPreview(){
    const el=$('#numberPreview'); if(!el) return;
    const type=$('#docType')?.value; if(!type||$('#docNo')?.value){el.textContent=$('#docNo')?.value?'':'Številko dodeli strežnik ob izdaji.'; return;}
    try{const year=($('#docDate').value||today()).slice(0,4); const data=await fetchJSON('/finance/next-number?type='+encodeURIComponent(normalizeType(type))+'&year='+encodeURIComponent(year)); el.textContent='Predogled številke: '+data.no+' (dodeljena ob izdaji)';}
    catch(e){el.textContent='Številko dodeli strežnik ob izdaji.';}
  }
  function closestTier(option, qty){
    const tiers=(option?.priceTiers||[]).filter(t=>Number.isFinite(Number(t.price)));
    if(tiers.length<2) return {price:option?.price??null, suggested:false};
    const q=Number(qty)||1;
    const best=tiers.slice().sort((a,b)=>Math.abs(Number(a.qty||1)-q)-Math.abs(Number(b.qty||1)-q))[0];
    return {price:Number(best.price), suggested:true};
  }
  async function saveCatalogTier(row){
    if(!row||row.price==null||row.price===""||!Number.isFinite(Number(row.price))) return toast("Vnesi ceno pred shranjevanjem v cenik.", true);
    await fetchJSON("/finance/catalog/price-tier", {method:"POST", body:{price:Number(row.price), qty:row.qty, date:$("#docDate")?.value||"", docNo:$("#docNo")?.value||"", catalogId:row.refId, name:row.desc, uom:row.uom, kind:row.refKind}});
    state.catalog=await fetchJSON("/catalog");
    toast("Cena je shranjena v cenik kot količinski razred.");
  }
  function issueSections(){
    const lines=state.items.filter(i=>i.type!=='section');
    const low=lines.filter(i=>i.generated&&Number(i.confidence)<70&&!i.priceConfirmed);
    const missing=lines.filter(i=>!(Number(i.qty)>0)||((!i.generated||i.confidence==null)&&(i.price==null||i.price===""||!Number.isFinite(Number(i.price)))));
    const suggested=lines.filter(i=>!i.priceConfirmed&&!low.includes(i)&&(i.priceSuggested||(i.generated&&Number(i.confidence)>=70)));
    const itemScore=!lines.length||missing.length||low.length?40:suggested.length?80:100;
    const issuer=$("#builderIssuer")?.value||state.settings.vatIssuerStatus;
    const vatScore=!issuer?45:formDoc.vatConfirmed?100:80;
    const selected=(formDoc.advanceDocIds||[]).length;
    const calculated=new Set(state.items.filter(i=>i.advanceDeduction).map(i=>i.sourceAdvanceDocId));
    const differs=selected!==calculated.size||(formDoc.advanceDocIds||[]).some(id=>!calculated.has(id));
    const advScore=differs?40:selected&&!formDoc.advancesConfirmed?80:100;
    return [
      {id:"items", title:"Postavke", score:itemScore, el:"#itemsHeading"},
      {id:"vat", title:"DDV", score:vatScore, el:"#builderIssuer"},
      {id:"advances", title:differs?"Klikni Uporabi izbrane avanse":"Odštetje izbranih plačanih avansov", score:advScore, el:"#builderAdvances"}
    ];
  }
  function confirmCheck(id){
    if(id==="items") state.items.forEach(row=>{if(row.priceSuggested||row.generated)row.priceConfirmed=true;});
    if(id==="vat") formDoc.vatConfirmed=true;
    if(id==="advances") formDoc.advancesConfirmed=true;
    renderIssueChecks();
  }
  function renderIssueChecks(){
    eInvoiceWarning();
    const host=$("#issueChecks"); if(!host) return;
    host.innerHTML=issueSections().map(section=>{
      if(section.score<70) return `<article class="issue-alert" data-check="${section.id}"><b>${esc(section.title)}</b><p>Manjkajo podatki. Dopolni razdelek pred izdajo.</p></article>`;
      if(section.score<100) return `<article class="issue-suggest" data-check="${section.id}"><span class="pill">Nepotrjen predlog</span><b>${esc(section.title)}</b><button type="button" class="btn" data-confirm-check="${section.id}">Potrdi</button></article>`;
      return "";
    }).join("");
    host.querySelectorAll("[data-confirm-check]").forEach(button=>button.onclick=()=>confirmCheck(button.dataset.confirmCheck));
  }
  function organizeSettings(){
    const grid=$('#view-settings .form-grid');if(!grid||grid.dataset.organized)return;grid.dataset.organized='true';
    const sections=[['company','Podatki podjetja',['setCompanyName','setAddress','setPost','setVatId','setRegNo','setIban','setBank','setEmail','setPhone','setWebsite']],['company','Podoba dokumentov',['setOwnerLine','setWordmark','setSlogan','setLogo','setFooter']],['company','Besedila dokumentov',['setPdfEstimate','setPdfReservation','setPdfPaymentTerm','setPdfQuestions','setPdfVatStandard','setPdfVatReduced','setPdfVatReverse']],['company','Poslovna opozorila',['setHourlyRate','setWarnUnbilledHours','setWarnPriceDeviation']],['tax','DDV in plačilni pogoji',['setIssuerStatus','setDefaultVat','setVatBusinessType','setVatText','setPaymentDays','setAdvancePercent']],['tax','Spremljanje plačil',['setWarnDueDays','setMatchTolerance']],['rules','Priprava dokumentov in učenje',['setAiLanguage','setAiLearning','setWorklistMaterial','setAiInstructions']]];
    const original=[...grid.children];for(const [group,title,ids] of sections){const section=document.createElement('section');section.className='settings-section';section.dataset.settingsGroup=group;section.innerHTML='<h3>'+esc(title)+'</h3><div class="settings-fields"></div>';const fields=section.lastElementChild;for(const id of ids){const element=original.find(el=>el.querySelector('#'+id));if(element)fields.appendChild(element);}grid.appendChild(section);}
    for(const el of original)if(el.parentNode===grid){const section=[...grid.querySelectorAll(':scope > .settings-section')].find(x=>x.dataset.settingsGroup===el.dataset.settingsGroup);if(section)section.lastElementChild.appendChild(el);}
    grid.classList.add('settings-layout');
  }
  function showSettingsTab(tab){
    organizeSettings();
    document.querySelectorAll("#view-settings [data-settings-group]").forEach(el=>el.classList.toggle("hidden", el.dataset.settingsGroup!==tab));
    document.querySelectorAll("[data-settings-tab]").forEach(button=>button.classList.toggle("active", button.dataset.settingsTab===tab));
  }
  function showCatalogTab(tab){
    if(tab==='reference')window.HTV5?.references?.();
    document.querySelectorAll("[data-catalog-pane]").forEach(el=>el.classList.toggle("hidden", el.dataset.catalogPane!==tab));
    document.querySelectorAll("[data-catalog-tab]").forEach(button=>button.classList.toggle("active", button.dataset.catalogTab===tab));
  }
function downloadName(record){
  const part=(value,max=100)=>String(value||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/\s+/g,' ').trim().slice(0,max).replace(/[. ]+$/g,'');
  const no=part(record.no||record.number,60)||'Brez-stevilke';
  const customer=part(record.customer?.name||record.customerName)||'Brez stranke';
  return no+'-'+customer+'.pdf';
}
  let legalTimer=null,legalGeneration=0;
  async function openPreview(){
    const dialog=$("#pdfPreviewDialog"); if(!dialog) return;
    const id=editingDocId||formDoc.id;
    const saved=state.docs.find(d=>d.id===id);
    const issued=saved&&officialStatus(saved.status);
    const record=issued?saved:formDoc;
    const projected=record.type==='invoice'&&record.sourceSettlementId&&['summary','sections'].includes(record.billingMode);
    // Drafts can have unsaved edits. A stored PDF represents the last save only.
    if(issued||projected){
      // Open synchronously from the click to avoid popup blocking after fetch.
      const tab=window.open("about:blank","_blank");
      if(tab){tab.opener=null;tab.document.title="Predogled PDF";tab.document.body.textContent="Priprava predogleda PDF …";}
      try{
        const headers={};
        if(accessToken) headers.Authorization="Bearer "+accessToken;
        if(financeToken) headers["X-Finance-Token"]=financeToken;
        const request={signal:session.signal,headers,credentials:"include"};
        if(!issued){
          headers['Content-Type']='application/json';
          request.method='POST';
          request.body=JSON.stringify(collectForm());
        }
        const res=await fetch("/finance/docs/"+encodeURIComponent(id)+(issued?"/pdf":"/preview"),request);
        if(res.ok){
          const blob=await res.blob();
          if(tab&&!tab.closed){tab.location.replace(fileUrl(blob));return;}
          const url=fileUrl(blob,false);
          dialog.addEventListener('close',()=>releaseUrl(url),{once:true});
          const frame=document.createElement("iframe"); frame.className="pdf-frame"; frame.title="Predogled PDF"; frame.src=url; $("#pdfPreviewBody").replaceChildren(frame);
          dialog.showModal();
          return;
        }
      }catch(e){console.warn("PDF preview failed",e);}
      if(tab&&!tab.closed)tab.close();
      if(session.signal.aborted)return;
      if(projected)return toast("Predogleda računa ni mogoče pripraviti. Preveri izbrane postavke in povezavo z obračunom.",true);
      toast("PDF ni na voljo. Prikazan je trenutni osnutek.",true);
    }
    try{renderLivePreview();}catch(error){console.error(error);const host=$("#pdfPreviewBody");if(host){host.replaceChildren();const note=document.createElement("p");note.textContent="Predogleda ni bilo mogoče prikazati.";host.appendChild(note);}}
    dialog.showModal();
  }
  function sheetNode(tag, className, text){
    const node=document.createElement(tag);
    if(className) node.className=className;
    if(text!=null) node.textContent=text;
    return node;
  }
  function sheetPair(parent, label, value, className){
    const row=sheetNode("div", className||"");
    row.appendChild(sheetNode("span", "", label));
    row.appendChild(sheetNode("b", "", value));
    parent.appendChild(row);
  }
  function renderLivePreview(){
    const host=$("#pdfPreviewBody"); if(!host) return;
    const d=collectForm();
    const billable=(Array.isArray(state.items)?state.items:[]).filter(row=>row&&!row.advanceDeduction);
    const advanceRows=normalizeType(d.type)==='invoice'?state.items.filter(row=>row.advanceDeduction):[];
    const totals=HTFinanceCalc.documentTotals(billable);
    const payableTotals=HTFinanceCalc.invoicePayable(state.items);
    const sign=normalizeType(d.type)==='credit'?-1:1;
    const s=state.settings||{};
    const linesState=billable.filter(row=>row.type!=='section').map(row=>{
      const qtyN=toNum(row.qty);
      const missing=row.price==null||row.price==='';
      const priceN=missing?null:Number(row.price);
      const before=priceN==null||!Number.isFinite(priceN)?null:HTFinanceCalc.lineNetCents({...row,discount:0})/100;
      const discount=before==null?0:before*toNum(row.discount)/100;
      return {row, before, discount, missing};
    });
    const sumBefore=linesState.reduce((sum,line)=>sum+(line.before||0),0);
    const discountSum=sumBefore-totals.net;
    const reverse=(payableTotals.reverseChargeVat||0)>0||d.vatMode==='reverse'||$('#builderReverse')?.checked;
    const titles={invoice:'RAČUN',offer:'PONUDBA',proforma:'PREDRAČUN',advance:'AVANSNI RAČUN',credit:'DOBROPIS',internal:'OBRAČUN'};
    const title=titles[normalizeType(d.type)]||'DOKUMENT';
    const payable=payableTotals.gross;
    const article=sheetNode("article", "sheet");
    const header=sheetNode("header", "sheet-head");
    const company=sheetNode("div", "sheet-company");
    company.appendChild(sheetNode("b", "", s.companyName||"HOUSETECH"));
    [s.address, s.post, s.companyVat, s.email, s.iban].filter(Boolean).forEach(line=>company.appendChild(sheetNode("div", "", line)));
    const ident=sheetNode("div", "sheet-id");
    ident.appendChild(sheetNode("div", "sheet-title", title));
    ident.appendChild(sheetNode("div", "", d.no||"NNN/LLLL"));
    header.append(company, ident);
    const party=sheetNode("section", "sheet-party");
    party.appendChild(sheetNode("div", "muted", "Prejemnik"));
    party.appendChild(sheetNode("b", "", d.customer?.name||"—"));
    [d.customer?.address, d.customer?.post, d.customer?.vatId].filter(Boolean).forEach(line=>party.appendChild(sheetNode("div", "", line)));
    const meta=sheetNode("section", "sheet-meta");
    meta.appendChild(sheetNode("div", "", "Datum izdaje: "+(d.date||"")));
    meta.appendChild(sheetNode("div", "", "Datum opravljene storitve: "+(d.serviceDate||d.serviceRange?.from||"")));
    meta.appendChild(sheetNode("div", "", "Rok plačila: "+(d.dueDate||"")));
    if(d.propertyAddress) meta.appendChild(sheetNode("div", "", "Nepremičnina: "+d.propertyAddress));
    if(d.sourceOfferId||d.sourceOfferNo) meta.appendChild(sheetNode("div", "", "Vezano na ponudbo: "+(d.sourceOfferNo||d.sourceOfferId)));
    if(d.referenceDocId) meta.appendChild(sheetNode("div", "", "Vezano na: "+(state.docs.find(x=>x.id===d.referenceDocId)?.no||d.sourceDocumentNo||d.referenceDocId)));
    const table=sheetNode("table", "sheet-lines");
    const thead=sheetNode("thead");
    const headRow=sheetNode("tr");
    ["Opis","Kol.","EM","Cena","Znesek"].forEach(label=>headRow.appendChild(sheetNode("th", "", label)));
    thead.appendChild(headRow);
    const tbody=sheetNode("tbody");
    const groups=HTDocumentItems.sectionGroups(billable);
    const subs=HTDocumentItems.sectionSubtotals(billable);
    let zap=0, any=false;
    groups.forEach((group,index)=>{
      if(group.name){
        const section=sheetNode("tr", "sheet-section");
        const cell=sheetNode("td"); cell.colSpan=5; cell.appendChild(sheetNode("b", "", group.name));
        section.appendChild(cell); tbody.appendChild(section);
      }
      group.lines.forEach(row=>{
        any=true; zap+=1;
        const name=row.name||row.desc||"";
        const detail=typeof row.description==="string"?row.description:(row.detail||"");
        const missing=row.price==null||row.price==="";
        const priceN=missing?null:Number(row.price);
        const before=priceN==null||!Number.isFinite(priceN)?null:HTFinanceCalc.lineNetCents({...row,discount:0})/100;
        const tr=sheetNode("tr", missing?"price-missing":"");
        const first=sheetNode("td");
        first.appendChild(sheetNode("span", "sheet-no", zap+"."));
        first.appendChild(document.createTextNode(" "+name));
        if(detail&&detail!==name) first.appendChild(sheetNode("div", "sheet-detail", detail));
        tr.append(first, sheetNode("td", "", qty(row.qty)), sheetNode("td", "", row.uom||""), sheetNode("td", "", missing?"Cena manjka":money(row.price)), sheetNode("td", "", before==null?"—":money(sign*before)));
        tbody.appendChild(tr);
      });
      if(group.name){
        const sub=sheetNode("tr", "sheet-subtotal");
        const label=sheetNode("td", "", "Vsota sklopa"); label.colSpan=4;
        sub.append(label, sheetNode("td", "", money(sign*(subs[index]?.net||0))));
        tbody.appendChild(sub);
      }
    });
    if(!any){const empty=sheetNode("tr"); const cell=sheetNode("td", "", "Ni postavk."); cell.colSpan=5; empty.appendChild(cell); tbody.appendChild(empty);}
    table.append(thead, tbody);
    const sum=sheetNode("section", "sheet-sum");
    sheetPair(sum, "Vsota (pred popustom)", money(sign*sumBefore));
    sheetPair(sum, "Popust", money(sign*discountSum));
    (totals.vatBreakdown||[]).forEach(row=>sheetPair(sum, "Osnova s popustom "+row.rate+" %", money(sign*row.net)));
    (totals.vatBreakdown||[]).filter(row=>!row.reverseCharge).forEach(row=>sheetPair(sum, "DDV "+row.rate+" %", money(sign*row.vat)));
    if(advanceRows.length)for(const entry of advanceSummary(advanceRows))sheetPair(sum,entry.label,money(sign*entry.amount));
    if(d.type==='proforma'&&d.advancePercent&&payable>0){
      sheetPair(sum,"Vrednost predračuna",money(payable));
      sheetPair(sum,"Predplačilo "+d.advancePercent+" %",money(HTFinanceCalc.advanceShare(payable,d.advancePercent)),"sheet-total");
    }else sheetPair(sum, "Skupaj za plačilo", money(sign*payable), "sheet-total");
    sheetPair(sum, "TRR", s.iban||"");
    const reference=window.HTFinanceLegal?HTFinanceLegal.displayReference(d):"";
    if(reference) sheetPair(sum, "Sklic", reference);
    const legal=d.legalText||(reverse?(s.pdfVatReverse||""):(totals.vatBreakdown||[]).some(row=>Number(row.rate)&&Number(row.rate)<22)?(s.pdfVatReduced||""):(s.pdfVatStandard||""));
    if(legal) sum.appendChild(sheetNode("p", "sheet-note", legal));
    if(reverse) sum.appendChild(sheetNode("p", "sheet-note", "Obrnjena davčna obveznost. DDV ni vključen v Skupaj za plačilo. Informativni DDV: "+money(sign*(totals.reverseChargeVat||0))+"."));
    if(d.type==="invoice")sum.appendChild(sheetNode("p","sheet-note","Morebitne zakonske zamudne obresti niso vključene v prikazani znesek."));
    if(d.notes)sum.appendChild(sheetNode("p","sheet-note",d.notes));
    article.append(header, party, meta, table, sum);
    const sheet=article;
    host.replaceChildren(sheet);
    window.HTDocumentItems.appendSwapPreview?.(sheet, state.items);
  }
  const financeSearchPanel=document.getElementById('financeSearchResults'),searchInput=$('#financeSearch');
  let financeSearchTimer=null,financeSearchAbort=null,searchRevision=0;
  const searchNames={document:'Izdani dokumenti',received:'Prejeti računi',transaction:'Banka / transakcije',customer:'Stranke',catalog:'Cenik',settlement:'Obračuni',editor:'Obračuni'};
  function searchLocalMatch(query,values){const fold=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();const words=fold(query).trim().split(/\s+/).filter(Boolean),hay=values.map(fold).join(' ');return words.every(w=>hay.includes(w));}
  function closeFinanceSearch(){searchRevision++;clearTimeout(financeSearchTimer);financeSearchAbort?.abort();financeSearchPanel.hidden=true;searchInput.setAttribute('aria-expanded','false');}
  async function openSearchResult(row){
   closeFinanceSearch();const id=row.targetId||row.id;
   if(row.kind==='received'){const record=state.received.find(x=>x.id===id);if(!record)return toast('Računa ni v trenutnem seznamu; osveži aplikacijo.',true);$('#receivedFilter').value='all';switchView('received');openReceivedModal(record);return;}
   if(row.kind==='transaction'){if($('#bankSearch'))$('#bankSearch').value='';if($('#bankFilterAccount'))$('#bankFilterAccount').value='';if($('#bankFilterDirection'))$('#bankFilterDirection').value='';if(!await switchView('bank'))return;const el=$('[data-tx-row="'+CSS.escape(id)+'"]');if(el){el.scrollIntoView({block:'center',behavior:'smooth'});el.classList.add('finance-search-highlight');setTimeout(()=>el.classList.remove('finance-search-highlight'),2600);}else toast('Transakcije ni v trenutnem seznamu.',true);return;}
   if(row.kind==='customer'){const record=state.customers.find(x=>x.id===id);if(record){switchView('customers');openCustomerModal(record);}else toast('Stranke ni v trenutnem seznamu.',true);return;}
   if(row.kind==='catalog'){const record=state.services.find(x=>x.id===id)||state.materials.find(x=>x.id===id);catalogFocus=id;$('#catalogSearch').value=record?.name||row.title||'';showCatalogTab('stock');switchView('catalog');return;}
   if(row.kind==='settlement'||row.kind==='editor'){state.docsFocus='settlement';if(!await switchView('docs'))return;const button=$('[data-open-settlement="'+CSS.escape(id)+'"]');if(button)button.click();else toast('Obračuna ni v trenutnem seznamu.',true);return;}
   editDocument(id);
  }
  function showFinanceSearch(data,error){
   financeSearchPanel.replaceChildren();const results=data?.results||[];const header=document.createElement('div');header.className='finance-search-summary';header.textContent=error||(!results.length?'Ni zadetkov.':data.total+' zadetkov · izberi rezultat');financeSearchPanel.append(header);
   const grouped=new Map();for(const row of results){const key=searchNames[row.kind]||'Dokumenti';if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(row);}
   for(const [name,rows] of grouped){const h=document.createElement('div');h.className='finance-search-group';h.textContent=name;financeSearchPanel.append(h);for(const row of rows){const button=document.createElement('button');button.type='button';button.className='finance-search-result';const title=document.createElement('b'),subtitle=document.createElement('small');title.textContent=[row.docNo||row.title,row.partner].filter(Boolean).join(' · ');subtitle.textContent=row.snippet||'';button.append(title,subtitle);button.onclick=()=>openSearchResult(row);financeSearchPanel.append(button);}}
   financeSearchPanel.hidden=false;searchInput.setAttribute('aria-expanded','true');
  }
  async function runFinanceSearch(){
   const q=searchInput.value.trim();if(q.length<2){closeFinanceSearch();return;}
   financeSearchAbort?.abort();const rev=++searchRevision;financeSearchAbort=new AbortController();const signal=financeSearchAbort.signal;showFinanceSearch(null,'Iščem …');
   try{const data=await fetchJSON('/finance/search?q='+encodeURIComponent(q)+'&limit=36',{signal});if(!signal.aborted&&rev===searchRevision&&q===searchInput.value.trim())showFinanceSearch(data);}
   catch(error){if(!signal.aborted&&rev===searchRevision)showFinanceSearch(null,'Iskanje ni uspelo. Poskusi znova.');}
  }
  searchInput.setAttribute('aria-controls','financeSearchResults');searchInput.setAttribute('aria-expanded','false');
  searchInput.addEventListener('input',()=>{closeFinanceSearch();if(searchInput.value.trim().length>=2)financeSearchTimer=setTimeout(runFinanceSearch,260);});
  searchInput.addEventListener('keydown',e=>{if(e.key==='Escape'){closeFinanceSearch();searchInput.blur();}else if(e.key==='Enter'){e.preventDefault();clearTimeout(financeSearchTimer);runFinanceSearch();}else if(e.key==='ArrowDown'&&!financeSearchPanel.hidden){e.preventDefault();financeSearchPanel.querySelector('button')?.focus();}});
  financeSearchPanel.addEventListener('keydown',e=>{if(e.key==='Escape'){closeFinanceSearch();searchInput.focus();}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const rows=[...financeSearchPanel.querySelectorAll('button')],index=rows.indexOf(document.activeElement);rows[index+(e.key==='ArrowDown'?1:-1)]?.focus();}});
  document.addEventListener('click',e=>{if(!financeSearchPanel.contains(e.target)&&!searchInput.contains(e.target)&&!e.target.closest('.finance-search'))closeFinanceSearch();});
  ['bankSearch','bankFilterAccount','bankFilterDirection'].forEach(id=>$('#'+id)?.addEventListener(id==='bankSearch'?'input':'change',renderBank));
  $('#docFilterCustomer')?.addEventListener('change',renderDocs); $('#docFilterProject')?.addEventListener('change',renderDocs);
})();
