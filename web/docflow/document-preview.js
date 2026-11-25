(function(){
  const HTFinanceCalc = (function loadHTFinanceCalc(){
    const g = typeof globalThis !== 'undefined' ? globalThis : this;
    if (g.HTFinanceCalc) return g.HTFinanceCalc;
    if (typeof document === 'undefined' || !document.currentScript || !document.currentScript.src) throw new Error('Izračunski modul se ni naložil.');
    const src = new URL(document.currentScript.src.includes('/docflow/') ? '../finance-calc.js' : 'finance-calc.js', document.currentScript.src).href;
    const xhr = new XMLHttpRequest();
    xhr.open('GET', src, false);
    xhr.send(null);
    if (xhr.status !== 200 && xhr.status !== 0) throw new Error('Izračunski modul se ni naložil.');
    (0, eval)(xhr.responseText);
    if (!g.HTFinanceCalc) throw new Error('Izračunski modul se ni naložil.');
    return g.HTFinanceCalc;
  })();
  const accessToken = localStorage.getItem("jwt") || "";
  const financeToken = localStorage.getItem("finance_token") || "";
  const PREVIEW_KEY = "ht_docflow_preview_v1";
  const $ = (id) => document.getElementById(id);
  const toNum = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const safe = (v, f="") => v == null ? f : String(v);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const eur = (v) => new Intl.NumberFormat("sl-SI",{minimumFractionDigits:2,maximumFractionDigits:2}).format(toNum(v)) + " €";
  const unitPrice=v=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:4}).format(toNum(v))+' €';
  const qty = (v) => new Intl.NumberFormat("sl-SI",{maximumFractionDigits:2}).format(toNum(v));
  const pct = (v) => String(toNum(v)).replace(".",",") + "%";
  const date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v||"")) ? String(v).split("-").reverse().join(".") : safe(v);
  const typeOf = (t) => {
    const s = String(t||"invoice").toLowerCase();
    if(s.includes("pred") || s==="proforma") return "proforma";
    if(s.includes("avan") || s==="advance") return "advance";
    if(s.includes("dobrop") || s==="credit") return "credit";
    if(s.includes("pon") || s==="offer") return "offer";
    if(s.includes("intern") || s==="internal") return "internal";
    return "invoice";
  };
  const labels = {
    invoice:"RAČUN", proforma:"PREDRAČUN", advance:"AVANSNI RAČUN",
    credit:"DOBROPIS", offer:"PONUDBA", internal:"INTERNI OBRAČUN"
  };
  const noLabels = {
    invoice:"ŠT. RAČUNA", proforma:"ŠT. PREDRAČUNA", advance:"ŠT. AVANSNEGA RAČUNA",
    credit:"ŠT. DOBROPISA", offer:"ŠT. PONUDBE", internal:"ŠT. OBRAČUNA"
  };
  async function fetchJSON(url){
    const headers = {};
    if(accessToken) headers.Authorization = "Bearer " + accessToken;
    if(financeToken) headers["X-Finance-Token"] = financeToken;
    const res = await fetch(url, { headers, credentials:"include" });
    const data = await res.json().catch(()=>({}));
    if(!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }
  async function loadData(){
    const url = new URL(location.href);
    if(url.searchParams.get("mode")==="saved" && url.searchParams.get("id")){
      try{ return await fetchJSON("/finance/docs/" + encodeURIComponent(url.searchParams.get("id"))); }
      catch(e){ console.warn("Saved document fetch failed", e); }
    }
    return JSON.parse(localStorage.getItem(PREVIEW_KEY) || "null");
  }
  function calc(row){
    return HTFinanceCalc.previewLine(row);
  }
  function rowKind(row){
    if(row.refKind === "material") return "Material";
    if(row.refKind === "service") return "Storitev";
    return "Postavka";
  }
  function fillStatic(d){
    const t = typeOf(d.type);
    const s = d.settingsSnapshot || {};
    $("companyName").textContent = s.companyName || "Jon Rutar s.p. - HOUSETECH";
    $("companyAddress1").textContent = s.address || "Fužine 134";
    $("companyAddress2").textContent = s.post || "1241 Kamnik";
    $("companyContact").textContent = [s.email, s.phone, s.website].filter(Boolean).join(" · ");
    $("companyVat").textContent = s.companyVat || "SI31875327";
    $("companyReg").textContent = s.companyReg || "9778691000";
    $("companyIban").textContent = s.iban || "SI56 6100 0002 9808 835";
    $("companyBankLine").textContent = s.bank ? ("Banka: " + s.bank) : "";
    $("docTitle").textContent = labels[t] || "DOKUMENT";
    $("docNumberLabel").textContent = noLabels[t] || "ŠT. DOKUMENTA";
    $("recipientBlockTitle").textContent = t === "proforma" || t === "offer" ? "PREJEMNIK:" : "PREJEMNIK RAČUNA:";
    $("recipientName").textContent = safe(d.customer?.name, "—");
    $("recipientAddress1").textContent = safe(d.customer?.address);
    $("recipientAddress2").textContent = safe(d.customer?.post);
    $("recipientVat").textContent = d.customer?.vatId ? "ID št. za DDV: " + d.customer.vatId : "";
    $("recipientTaxNote").textContent = d.customer?.vatPayer ? "Kupec JE zavezanec za DDV" : "Kupec NI zavezanec za DDV";
    $("projectLine").textContent = d.project ? "Objekt/projekt: " + d.project : "";
    $("referenceLine").textContent = d.referenceDocId ? "Vezava na originalni dokument: " + d.referenceDocId : "";
    $("docDate").textContent = date(d.date);
    $("docNumber").textContent = safe(d.no, t === "invoice" ? "Osnutek" : "");
    $("issuePlace").textContent = safe(d.issuePlace || "Kamnik");
    $("paymentMethod").textContent = safe(d.payMethod || s.payMethod || "TRR");
    const showService = ["invoice","credit"].includes(t);
    const serviceText = d.serviceRange?.from || d.serviceRange?.to ? `${date(d.serviceRange?.from)} - ${date(d.serviceRange?.to)}` : date(d.serviceDate || d.dueDate);
    $("serviceDateLabel").textContent = showService ? "Datum opr. storitve:" : "Velja do:";
    $("serviceDate").textContent = serviceText;
    $("serviceDateLabel").closest("tr").style.display = serviceText ? "" : "none";
    $("ibanLine").textContent = s.iban ? "Nakazilo na TRR: " + s.iban + "." : "";
    $("taxNote").textContent = safe(d.ddvClause || s.vatText || "DDV je obračunan v skladu z ZDDV-1.");
    $("paymentNote").textContent = safe(s.note);
    $("notesLine").textContent = d.notes ? "Opombe: " + d.notes : "";
    $("contactLine").textContent = "(" + (s.email || "info@housetech.si") + ")";
    $("footerThanks").textContent = s.footer || "ZAHVALJUJEMO SE VAM ZA SODELOVANJE";
  }
  function fillItems(d){
    const t = typeOf(d.type);
    const sign = t === "credit" ? -1 : 1;
    const rows = Array.isArray(d.items) ? d.items : [];
    let subtotal = 0, discount = 0, net = 0, vat = 0, gross = 0;
    const vatMap = new Map();
    $("itemsBody").innerHTML = rows.map(row => {
      const r = calc(row);
      subtotal += r.base; discount += r.base - r.net; net += r.net; vat += r.vat; gross += r.gross;
      const key = String(toNum(row.vat));
      const cur = vatMap.get(key) || { rate:key, net:0, vat:0, gross:0 };
      cur.net += r.net; cur.vat += r.vat; cur.gross += r.gross; vatMap.set(key, cur);
      return `<tr><td>${esc(row.title||row.desc)}</td><td>${esc(row.detail||((row.description&&row.description!==row.desc)?row.description:""))}</td><td>${qty(row.qty)}</td><td>${esc(row.uom)}</td><td>${unitPrice(row.price)}</td><td>${toNum(row.discount)?pct(row.discount):""}</td><td>${eur(sign*r.base)}</td></tr>`;
    }).join("") || `<tr><td colspan="7">Ni postavk.</td></tr>`;
    $("subtotalCell").textContent = eur(sign * subtotal);
    $("discountCell").textContent = eur(sign * discount);
    $("baseAfterDiscountCell").textContent = eur(sign * net);
    $("vatCell").textContent = eur(sign * vat);
    $("grandTotalLabel").textContent = t === "proforma" || t === "offer" ? "SKUPAJ" : "SKUPAJ ZA PLAČILO";
    $("grandTotalCell").textContent = eur(sign * gross);
    $("discountRow").style.display = discount > 0.005 ? "" : "none";
    $("vatBreakdownBody").innerHTML = [...vatMap.values()].sort((a,b)=>toNum(b.rate)-toNum(a.rate)).map(v => `<tr><td>${pct(v.rate)}</td><td>${eur(sign*v.net)}</td><td>${eur(sign*v.vat)}</td><td>${eur(sign*v.gross)}</td></tr>`).join("") || `<tr><td colspan="4">Ni DDV podatkov.</td></tr>`;
  }
  async function render(){
    const data = await loadData();
    if(!data){ alert("Ni podatkov za dokument."); return; }
    const draft=String(data.status||'Osnutek').toLowerCase()==='osnutek';
    $('draftNotice').hidden=!(draft||data.taxReview);$('draftNotice').textContent=data.taxReview?'OSNUTEK – DDV ZA PREGLED':'OSNUTEK – NI IZDAN DOKUMENT';
    fillStatic(data);
    fillItems(data);
  }
  $("printBtn").addEventListener("click", () => window.print());
  $("reloadBtn").addEventListener("click", () => render().catch(e=>alert(e.message)));
  render().catch(e => { console.error(e); alert("Napaka pri predogledu: " + e.message); });
})();
