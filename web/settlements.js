(function(){
  const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=value=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:4}).format(value||0), money=value=>num(value)+' €';
  const unitMoney=value=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:4}).format(value||0)+' €';
  let api,options={projects:[],people:[]},draft=null,saved=null,workPrices={},workQuantities={},materialPrices={},workOverrides=null,fontPromise;
  const checkedObjects=()=>[...document.querySelectorAll('#settleObjects input:checked')].map(e=>e.value);
  function input(){return {kind:$('settleKind').value,from:$('settleFrom').value,to:$('settleTo').value,
    projectId:$('settleKind').value==='projects'?$('settleProject').value:'',email:$('settleKind').value==='people'?$('settlePerson').value:'',
    objectIds:$('settleKind').value==='projects'&&$('settleProject').value&&!$('settleAllObjects').checked?checkedObjects():null,workPrices,workQuantities,materialPrices,workOverrides:workOverrides||undefined,workOverridesConfirmed:$('settleAIConfirmed').checked};}
  function invalidate(){draft=null;saved=null;workOverrides=null;$('settleAIConfirmed').checked=false;workPrices={};workQuantities={};materialPrices={};$('settlePreview').innerHTML='<p class="muted">Izberi vir in pripravi postavke za dokument.</p>';buttons();}
  function buttons(){ const empty=!draft||(!draft.work.length&&!draft.adjustments.length&&!draft.material.length);$('settleSave').disabled=empty||!!saved||!!draft.issues.length;$('settleExcel').disabled=!saved;$('settlePdf').disabled=!draft;$('settleInvoice').disabled=empty; }
  function renderObjects(){
    const p=options.projects.find(p=>p.id===$('settleProject').value);
    $('settleObjects').innerHTML=(p?.objects||[]).map(o=>`<label class="project-check"><input type="checkbox" value="${esc(o.id)}" checked><span>${esc(o.name)}</span></label>`).join('');
    $('settleAllObjects').checked=true;$('settleObjects').classList.add('hidden');invalidate();
  }
  function toggleKind(){const people=$('settleKind').value==='people';$('settleAnalyzeAI').classList.toggle('hidden',people);$('settleProjectFields').classList.toggle('hidden',people);$('settlePersonField').classList.toggle('hidden',!people);invalidate();}
  function priceCell(row,kind){
    if(saved||draft.kind==='people'&&kind==='work') return row.monthly?'Fiksno':row.price==null?'—':unitMoney(row.price);
    if(draft.kind==='people'&&row.ownership!=='own'&&kind==='material')return row.price==null?'—':unitMoney(row.price);
    return `<input class="settlement-price" aria-label="Cena ${esc(row.description)}" type="number" min="0" step="0.0001" data-settle-price="${kind}" data-key="${esc(row.key)}" value="${row.price??''}" placeholder="Vnesi ceno">`;
  }
  const table=(heads,rows)=>`<div class="table-wrap"><table class="data-table"><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${heads.length}">Ni postavk.</td></tr>`}</tbody></table></div>`;
  function render(){
    const r=draft;if(!r)return;const internal=$('docType').value==='internal',title=internal?r.title:($('docType').selectedOptions[0]?.textContent||'Dokument');const view=window.HTSettlementLayout.layout(r);
    $('settlePreview').innerHTML=`<div class="settlement-heading"><div><div class="eyebrow">${esc(r.company.name)}</div><h2>${esc(title)}</h2><p class="muted">${esc(r.from)} – ${esc(r.to)} · ${esc(internal?(r.number||'Predogled'):'Predlog postavk')}</p>${r.kind==='projects'?`<p>${esc(view.scopeLabel)}</p>`:''}</div><span class="settlement-status">${saved?'SHRANJENO':'PREDOGLED'}</span></div>
      <div class="kpi-grid settlement-totals"><article class="kpi"><span>Delo</span><b>${money(r.totals.labour)}</b></article><article class="kpi"><span>Lastni material</span><b>${money(r.totals.ownMaterial)}</b></article><article class="kpi"><span>${r.kind==='people'?'Dodatki / odbitki':'Material HOUSETECH'}</span><b>${money(r.kind==='people'?r.totals.adjustments:r.totals.companyMaterial)}</b></article><article class="kpi"><span>Skupaj brez DDV</span><b>${money(r.totals.total)}</b></article></div>
      ${r.issues.length?`<div class="settlement-issues"><b>Pred shranjevanjem dopolni cene</b><ul>${r.issues.map(s=>`<li>${esc(s)}</li>`).join('')}</ul><button type="button" id="settleRecalc" class="btn">Preveri cene in preračunaj</button></div>`:''}
      ${r.byPerson.length?'<h3>Obračun po osebah</h3>'+table(['Oseba','Ure','Delo','Lastni material','Dodatki / odbitki','Za izplačilo'],r.byPerson.map(p=>`<tr><td>${esc(p.name)}</td><td>${num(p.hours)}</td><td>${money(p.labour)}</td><td>${money(p.ownMaterial)}</td><td>${money(p.adjustments)}</td><td><b>${money(p.total)}</b></td></tr>`)):''}
      <h3>Celoten popis dela</h3>${r.kind==='projects'?'<p class="muted">Preveri razčlenjena dela in količine ter vnesi ceno/enoto. Količine iz materiala so samo predlog in potrebujejo potrditev.</p>':''}
      ${table(['Datum',view.showObject?(r.kind==='projects'?'Objekt':'Projekt / objekt'):null,view.showPeople?'Oseba':null,'Opis dela','Količina','Cena/enoto (€)','Vrednost'].filter(Boolean),r.work.map(w=>`<tr><td>${esc(w.date)}<small>${esc(w.timeFrom)}${w.timeTo?'–'+esc(w.timeTo):''}</small></td>${view.showObject?`<td>${esc(r.kind==='projects'?window.HTSettlementLayout.objectLabel(r,w):w.project+' / '+w.object)}</td>`:''}${view.showPeople?`<td>${esc(w.person)}</td>`:''}<td class="settlement-description">${esc(w.description)}</td><td>${!saved&&r.kind==='projects'?`<input class="settlement-price" type="number" min="0" step="0.01" data-settle-price="quantity" data-key="${esc(w.key)}" value="${w.qty??''}" placeholder="Količina"><small>${esc(w.quantitySource||'')}</small>`:num(w.qty)} ${esc(w.uom)}</td><td>${priceCell(w,'work')}</td><td>${money(w.value)}</td></tr>`))}
      <h3>Porabljen material</h3>${table(['Datum',view.showObject?(r.kind==='projects'?'Objekt':'Projekt / objekt'):null,'Material',view.showPeople?'Lastnik':null,'Količina','Cena/enoto (€)','Količina × cena'].filter(Boolean),r.material.map(m=>`<tr><td>${esc(m.date)}</td>${view.showObject?`<td>${esc(r.kind==='projects'?window.HTSettlementLayout.objectLabel(r,m):m.project+' / '+m.object)}</td>`:''}<td>${esc(m.description)}</td>${view.showPeople?`<td><span class="${m.ownership==='own'?'settlement-own':''}">${m.ownership==='own'?'Lastni: '+esc(m.ownerName):'HOUSETECH'}</span></td>`:''}<td>${num(m.qty)} ${esc(m.uom)}</td><td>${priceCell(m,'material')}</td><td>${money(m.value)}</td></tr>`))}
      ${r.adjustments.length?'<h3>Fiksna plačila, dodatki in odbitki</h3>'+table(['Oseba','Postavka','Znesek'],r.adjustments.map(a=>`<tr><td>${esc(a.person)}</td><td>${esc(a.description)}</td><td>${money(a.value)}</td></tr>`)):''}
      <p class="muted settlement-note">${esc(internal?r.notes:'Preglej delo, material, količine in cene pred prenosom v dokument.')}</p>`;
    buttons();
  }
  async function preview(){const payload=input(),type=$('docType').value,report=await api.fetchJSON('/finance/work-settlements/preview',{method:'POST',body:payload});if(type!==$('docType').value||JSON.stringify(payload)!==JSON.stringify(input()))return false;draft=report;saved=null;render();return true;}
  async function history(){const rows=await api.fetchJSON('/finance/work-settlements');$('settleHistory').innerHTML=rows.map(r=>`<button type="button" class="settlement-history-row" data-settlement="${esc(r.id)}"><span><b>${esc(r.number)} · ${esc(r.title)}</b><small>${esc(r.from)} – ${esc(r.to)}</small></span><b>${money(r.totals.total)}</b></button>`).join('')||'<p class="muted">Še ni shranjenih obračunov.</p>';}
  let busyRunning=false;
  async function busy(fn){if(busyRunning)return;busyRunning=true;const buttons=[...document.querySelectorAll('#documentPreparation .row-actions button')];buttons.forEach(b=>b.disabled=true);try{await fn();}catch(e){api.toast(e.message,true);}finally{busyRunning=false;buttons.forEach(b=>b.disabled=false);buttonsUpdate();}}
  function buttonsUpdate(){buttons();}
  async function pdf(){
    fontPromise ||= fetch('./vendor/fonts/DejaVuSans.ttf').then(r=>{if(!r.ok)throw new Error('Pisave za PDF ni mogoče naložiti.');return r.arrayBuffer();}).then(buffer=>{let raw='';const bytes=new Uint8Array(buffer);for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw);}).catch(e=>{fontPromise=null;throw e;});
    const fontBase64=await fontPromise;
    const report=saved||{...draft,number:'PREDOGLED',notes:draft.notes+' PREDOGLED — nepotrjene ali manjkajoče postavke niso končni obračun.'};
    const doc=window.HTSettlementPDF.create(report,{jsPDF:window.jspdf.jsPDF,autoTable:(doc,opts)=>doc.autoTable(opts),fontBase64});doc.save((saved?.number||'Predogled-obracuna')+'.pdf');
  }
  window.HTSettlements={
    init(config){api=config;
      const now=new Date(),year=now.getFullYear(),month=now.getMonth();
      const date=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      $('settleFrom').value=date(new Date(year,month,1));$('settleTo').value=date(new Date(year,month+1,0));
      $('settleKind').onchange=toggleKind;$('settleProject').onchange=renderObjects;
      ['settleFrom','settleTo','settlePerson'].forEach(id=>$(id).onchange=invalidate);
      $('settleAllObjects').onchange=()=>{$('settleObjects').classList.toggle('hidden',$('settleAllObjects').checked);invalidate();};
      $('settleObjects').onchange=invalidate;
      $('settleBuild').onclick=()=>busy(async()=>{if(await preview()&&$('docType').value!=='internal')api.useItems(draft);});
      $('settleAnalyzeAI').onclick=()=>busy(async()=>{if(!draft||draft.kind!=='projects')throw new Error('Najprej pripravi projektne postavke.');const result=await api.fetchJSON('/finance/v5/journal-analysis',{method:'POST',body:{jobIds:[...new Set(draft.work.map(w=>w.jobId))],useAI:true}});workOverrides=result.items;workPrices={};workQuantities={};$('settleAIConfirmed').checked=false;await preview();});
      $('settleAIConfirmed').onchange=()=>busy(preview);

      $('settlePreview').addEventListener('input',e=>{const kind=e.target.dataset.settlePrice;if(!kind)return;(kind==='quantity'?workQuantities:kind==='work'?workPrices:materialPrices)[e.target.dataset.key]=e.target.value;$('settleSave').disabled=true;$('settleExcel').disabled=true;$('settlePdf').disabled=true;$('settleInvoice').disabled=true;});
      $('settlePreview').addEventListener('change',e=>{if(e.target.dataset.settlePrice)busy(preview);});
      $('settlePreview').addEventListener('click',e=>{if(e.target.closest('#settleRecalc'))busy(preview);});
      $('settleSave').onclick=()=>busy(async()=>{saved=await api.fetchJSON('/finance/work-settlements',{method:'POST',body:input()});draft=saved;render();await history();api.toast('Obračun shranjen.');});
      $('settleExcel').onclick=()=>busy(async()=>{const response=await fetch('/finance/work-settlements/'+encodeURIComponent(saved.id)+'/excel',{headers:api.headers(),credentials:'same-origin'});if(!response.ok)throw new Error('Excel izvoza ni mogoče prenesti.');const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download=saved.number+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);});
      $('settlePdf').onclick=()=>busy(pdf);
      $('settleInvoice').onclick=()=>api.useItems(draft);
      $('settleHistory').onclick=e=>{const button=e.target.closest('[data-settlement]');if(button)busy(async()=>{saved=await api.fetchJSON('/finance/work-settlements/'+encodeURIComponent(button.dataset.settlement));draft=saved;render();});};
    },
    configure(type){
      const people=type==='internal';$('settleKind').closest('label').classList.toggle('hidden',!people);
      if(!people&&$('settleKind').value!=='projects'){$('settleKind').value='projects';toggleKind();}
      $('settleAnalyzeAI').classList.toggle('hidden',$('settleKind').value==='people');if(draft)render();
    },
    async open(id,download=false){await busy(async()=>{saved=await api.fetchJSON('/finance/work-settlements/'+encodeURIComponent(id));draft=saved;render();if(download)await pdf();});},
    async load(){options=await api.fetchJSON('/finance/work-settlements/options');
      $('settleProject').innerHTML='<option value="">Vsi projekti</option>'+options.projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
      $('settlePerson').innerHTML='<option value="">Vsi ljudje</option>'+options.people.map(p=>`<option value="${esc(p.email)}">${esc(p.name)}${p.contractor?' · s.p.':''}</option>`).join('');
      renderObjects();await history();
    }
  };
})();
