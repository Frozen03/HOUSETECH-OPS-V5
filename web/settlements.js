(function(){
  const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=value=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:4}).format(value||0), money=value=>num(value)+' €';
  const unitMoney=value=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:4}).format(value||0)+' €';
  let api,options={projects:[],people:[]},draft=null,saved=null,workPrices={},workQuantities={},materialPrices={},workOverrides=null,workDescriptions={},monthlyAdjustments=[],fontPromise;
  const checkedObjects=()=>[...document.querySelectorAll('#settleObjects input:checked')].map(e=>e.value);
  const pdfChecks=()=>[...document.querySelectorAll('[data-settle-pdf]')];
  const pdfSelection=()=>Object.fromEntries(pdfChecks().map(el=>[el.dataset.settlePdf,el.checked]));
  function setPdfSelection(value){pdfChecks().forEach(el=>{el.checked=value?.[el.dataset.settlePdf]!==false;});}
  let profiles,previousId='',saveAttempt=null,sequence=0,dirty=false;
  const isInternal=()=>$('docType').value==='internal';
  const base='/finance/work-settlements';
  const dateLabel=value=>String(value||'').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,(_,year,month,day)=>Number(day)+'. '+Number(month)+'. '+year);
  const profileEnabled=()=>!!saved&&!!(saved.workflow||saved.version);
  function input(){
    const scopeMode=$('settleKind').value,kind=scopeMode==='sites'?'projects':scopeMode;
    const projectId=kind==='projects'?$('settleProject').value:'';
    const project=isInternal()&&kind==='projects';
    return {kind,scopeMode,from:$('settleFrom').value,to:$('settleTo').value,projectId,
      email:kind==='people'?$('settlePerson').value:'',
      objectIds:projectId&&(scopeMode==='sites'||!project&&!$('settleAllObjects').checked)?checkedObjects():null,
      workPrices:{...workPrices},workQuantities:{...workQuantities},materialPrices:{...materialPrices},
      workDescriptions:{...workDescriptions},monthlyAdjustments:monthlyAdjustments.map(row=>({...row})),
      workOverrides:workOverrides||undefined,workOverridesConfirmed:$('settleAIConfirmed').checked,
      ...(isInternal()?{workflow:true,previousId,pdfOptions:pdfSelection()}:{}),
      ...(project?{pricingMode:$('settlePzi').value?'all':$('settlePricingMode').value,
        pziId:$('settlePzi').value,recipient:$('settleRecipient').value.trim()}:{})};
  }
  function invalidate(){
    sequence++;draft=null;saved=null;dirty=false;saveAttempt=null;profiles?.reset();
    workOverrides=null;$('settleAIConfirmed').checked=false;
    workPrices={};workQuantities={};materialPrices={};workDescriptions={};monthlyAdjustments=[];
    $('settleMessage').textContent='';
    $('settlePreview').innerHTML='<p class="muted">Izberi vir in pripravi postavke za dokument.</p>';
    buttons();
  }
  function buttons(){
    const internal=isInternal(),kind=$('settleKind').value,custom=kind==='custom',people=kind==='people';
    const project=internal&&!custom&&!people;
    $('settleKind').closest('label').classList.toggle('hidden',!internal);
    $('settleProjectFields').classList.toggle('hidden',people||custom);
    $('settlePersonField').classList.toggle('hidden',!people);
    $('settleAllObjects').closest('label').classList.toggle('hidden',internal);
    $('settleObjects').classList.toggle('hidden',internal?kind!=='sites':$('settleAllObjects').checked);
    $('settlePricing').classList.toggle('hidden',!project);
    $('settlePricingHint').classList.toggle('hidden',!project||!!saved);
    $('settleRevisionHint').classList.toggle('hidden',!previousId||!!saved);
    $('settlePreview').classList.toggle('hidden',custom);
    $('settlePdfOptions').classList.toggle('hidden',!internal||custom||!!saved);
    $('settleBuild').classList.toggle('hidden',custom||!!saved);
    $('settleAnalyzeAI').classList.toggle('hidden',people||custom||!!saved);
    $('settleAIConfirmed').closest('label').classList.toggle('hidden',!workOverrides||people||custom||!!saved);
    for(const el of $('settleSourcePanel').querySelectorAll('input,select')){
      el.disabled=!!saved||!!previousId&&['settleKind','settleProject','settlePerson','settleObject'].includes(el.id||el.name);
    }
    $('settlePricingMode').disabled=!!saved||!!previousId||!!$('settlePzi').value;
    $('settlePzi').disabled=!!saved||!!previousId&&$('settlePricingMode').value!=='all';
    $('settleInvoice').classList.toggle('hidden',!project||!saved||profileEnabled()&&!['Potrjeno','Poslano','Sprejeto'].includes(saved.status));
    const incomplete=monthlyAdjustments.some(a=>!a.description.trim()||a.amount==='');
    const none=internal&&!Object.values(pdfSelection()).some(Boolean);
    const empty=!draft||(!draft.work.length&&!draft.adjustments.length&&!draft.material.length);
    $('settleSave').classList.toggle('hidden',!!saved);
    $('settleSave').disabled=none||empty||incomplete||!!saved||dirty||!!draft?.issues.length;
    $('settlePdf').disabled=!draft||!saved&&(none||dirty);
    $('settlePdf').textContent=saved?'PDF':'Interni predogled PDF';
    $('settleExcel').classList.toggle('hidden',!saved);
    $('settleExcel').disabled=!saved;
    $('settleResultActions').classList.toggle('hidden',!draft||!internal||custom);
    $('settleWorkflow').classList.toggle('hidden',!profileEnabled());
    $('settleProfilePreview').classList.toggle('hidden',!saved);
  }
  function updatePricing(){
    const pzi=$('settlePzi').value;
    if(pzi)$('settlePricingMode').value='all';
    $('settlePricingMode').querySelector('[value="all"]').textContent=pzi?'Po sklopih PZI':'Skupni pregled';
    $('settlePricingHint').textContent=pzi
      ?'Količine sledijo izvedbi. Od prve obletnice PZI veljajo dogovorjene cene oziroma aktualni cenik.'
      :'Brez PZI pripravi ločena obračuna po enotah in po urah. Skupni pregled pokaže celotno izvedbo.';
  }
  function renderPzi(value=''){
    const project=$('settleProject').value,sites=$('settleKind').value==='sites';
    const choices=(options.pzi||[]).filter(p=>p.projectId===project&&(!sites||!p.objectId||checkedObjects().includes(p.objectId)));
    $('settlePzi').innerHTML='<option value="">Brez PZI</option>'+choices.map(p=>
      '<option value="'+esc(p.id)+'">'+esc([p.name,dateLabel(p.date)||'Datum ni znan'].join(' · '))+'</option>').join('');
    if(choices.some(p=>p.id===value))$('settlePzi').value=value;
    updatePricing();
  }
  function renderObjects(){
    const p=options.projects.find(p=>p.id===$('settleProject').value);
    const sites=$('settleKind').value==='sites';
    $('settleObjects').innerHTML=(p?.objects||[]).map(o=>'<label class="project-check"><input name="settleObject" type="'+
      (sites?'radio':'checkbox')+'" value="'+esc(o.id)+'"'+(sites?'':' checked')+'><span>'+esc(o.name)+'</span></label>').join('');
    $('settleAllObjects').checked=!sites;
    $('settleRecipient').value='';
    $('settlePricingMode').value='units';
    renderPzi();
    invalidate();
  }
  function toggleKind(){
    previousId='';
    renderObjects();
    api?.modeChanged?.($('settleKind').value);
  }
  function details(row){
    const detail=row.priceDetails||{};
    const source=[row.priceSource,row.priceSource?.includes(detail.number)?null:detail.number,detail.version&&'r. '+detail.version,dateLabel(detail.date)].filter(Boolean).join(' · ');
    const object=options.projects.find(p=>p.id===row.projectId)?.objects?.find(o=>o.id===row.objectId);
    const location=[row.object||object?.name,row.section].filter(Boolean).join(' · ');
    const inputs=[detail.sourceQty!=null?'Vir · '+num(detail.sourceQty)+' '+esc(row.uom):'',
      detail.sourcePrice!=null?'Cena · '+unitMoney(detail.sourcePrice):'',
      detail.discount?'Popust · '+num(detail.discount)+' %':''].filter(Boolean).join(' · ');
    return (location?'<small>'+esc(location)+'</small>':'')+
      (source?'<small class="settle-source">'+esc(source)+'</small>':'')+
      (inputs?'<small>'+inputs+'</small>':'')+
      (row.includesInstallation?'<small>Dobava z montažo</small>':'')+
      (row.priceIssue?'<small class="settle-warning">'+esc(row.priceIssue)+'</small>':'');
  }
  function scopeHeading(r,title,view,internal){
    const number=r.number||'Ob shranitvi',status=saved?r.status||'Shranjeno':'Predogled';
    return '<div class="settlement-heading"><div><div class="eyebrow">'+esc(r.company?.name||"HOUSETECH")+'</div><h2>'+esc(title)+'</h2>'+
      (internal?'<dl class="settle-meta">'+[
        ['Številka',number],['Različica',r.version||'—'],['Prejemnik',r.recipient||$('settleRecipient').value||'—'],
        ['Obdobje',dateLabel(r.from)+' – '+dateLabel(r.to)],['Vrednost',money(r.totals.total)]].map(([label,v])=>
        '<div><dt>'+label+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>':
        '<p>'+esc(view.scopeLabel)+' · '+esc(r.from)+' – '+esc(r.to)+'</p>')+
      '</div><span class="settlement-status" id="settleStatus">'+esc(status)+'</span></div>';
  }
  function priceCell(row,kind){
    if(saved||draft.kind==='people'&&(kind==='work'||row.ownership!=='own')){
      return row.monthly?'Fiksno':row.price==null?'—':unitMoney(row.price);
    }
    const proposed=row.priceIssue&&row.price!=null;
    const hint=row.suggestedPrice!=null&&row.price==null?'<small>Predlog iz cenika · '+esc(unitMoney(row.suggestedPrice))+'</small>':'';
    return '<input class="settlement-price" aria-label="Cena '+esc(row.description)+'" type="number" min="0" step="0.0001" data-settle-price="'+kind+
      '" data-key="'+esc(row.key)+'" value="'+esc(row.price??'')+'" placeholder="Vnesi ceno">'+hint+
      (proposed?'<button type="button" class="btn" data-accept-price>Potrdi predlog</button>':'');
  }
  function table(heads,rows){
    const labels=heads.map(esc);
    const body=rows.map(row=>{
      let n=0;
      return row.replace(/<td(?=[ >])/g,()=>'<td data-label="'+labels[n++]+'"');
    }).join('');
    return '<div class="table-wrap"><table class="data-table"><thead><tr>'+labels.map(h=>'<th>'+h+'</th>').join('')+
      '</tr></thead><tbody>'+(body||'<tr><td colspan="'+heads.length+'">Ni postavk.</td></tr>')+'</tbody></table></div>';
  }
  function lineTotals(r){
    if(!r.pricingMode)return '';
    const groups=new Map();
    for(const row of [...r.work,...r.material]){
      if(!row.content||row.price==null||row.priceIssue||row.qty==null||!row.uom)continue;
      const key=JSON.stringify([row.key.split(':')[0],row.projectId,row.objectId,row.section,row.agreementId,
        row.content,row.uom,row.price,row.priceSource,row.priceDetails?.lineId]);
      if(!groups.has(key))groups.set(key,{...row,qty:0,value:0,count:0});
      const g=groups.get(key);
      g.qty+=row.qty;g.value+=row.value;g.count++;
    }
    const totals=[...groups.values()].filter(g=>g.count>1);
    if(!totals.length)return '';
    return '<details class="settle-groups"><summary>Seštevki enakih postavk · '+totals.length+'</summary>'+
      table(['Postavka','Objekt in sklop','Vrstice','Količina','Cena na enoto','Vrednost'],totals.map(g=>
        '<tr><td>'+esc(g.content)+'</td><td>'+esc([g.object,g.section].filter(Boolean).join(' · '))+'</td><td>'+num(g.count)+
        '</td><td>'+num(g.qty)+' '+esc(g.uom)+'</td><td>'+unitMoney(g.price)+'</td><td>'+money(g.value)+'</td></tr>'))+'</details>';
  }
  function lineTable(r,view,kind){
    const work=kind==='work',project=r.kind==='projects',rows=work?r.work:r.material;
    const showObject=view.showObject&&!r.pricingMode;
    const heads=['Datum',showObject?(project?'Objekt':'Projekt / objekt'):null,view.showPeople?(work?'Oseba':'Lastnik'):null,
      work?'Opis dela':'Material','Količina','Cena na enoto (€)','Vrednost'].filter(Boolean);
    return table(heads,rows.map(row=>{
      const owner=row.ownership==='own'?'Lastni · '+(row.ownerName||''):'HOUSETECH';
      const editable=work&&!saved;
      const desc=editable?'<textarea rows="2" data-settle-description="'+esc(row.key)+'" aria-label="Opis dela">'+esc(row.description)+'</textarea>':esc(row.description);
      const quantity=editable&&project?'<input class="settlement-price" type="number" min="0" step="0.01" data-settle-price="quantity" aria-label="Količina '+esc(row.description)+
        '" data-key="'+esc(row.key)+'" value="'+esc(row.qty??'')+'" placeholder="Količina">':row.qty==null?'—':num(row.qty);
      return '<tr><td>'+esc(dateLabel(row.date))+(work?'<small>'+esc([row.timeFrom,row.timeTo].filter(Boolean).join('–'))+'</small>':'')+'</td>'+
        (showObject?'<td>'+esc(project?window.HTSettlementLayout.objectLabel(r,row):[row.project,row.object].filter(Boolean).join(' / '))+'</td>':'')+
        (view.showPeople?'<td>'+esc(work?row.person:owner)+'</td>':'')+
        '<td class="settlement-description">'+desc+(r.pricingMode?details(row):'')+'</td><td>'+quantity+' '+esc(row.uom)+
        (work&&project?'<small>'+esc(row.quantitySource||'')+'</small>':'')+
        (editable&&row.quantitySource==='predlog iz porabe materiala'&&!Object.hasOwn(workQuantities,row.key)?'<button type="button" class="btn" data-accept-price>Potrdi količino</button>':'')+
        '</td><td>'+priceCell(row,kind)+'</td><td>'+(row.value==null?'—':money(row.value))+'</td></tr>';
    }));
  }
  function render(){
    const r=draft;if(!r)return;const internal=$('docType').value==='internal',title=internal?r.title:($('docType').selectedOptions[0]?.textContent||'Dokument');const view=window.HTSettlementLayout.layout(r);
    $('settlePreview').innerHTML=scopeHeading(r,title,view,internal)+`
      ${r.analysis?.requiresReview&&!saved?'<p class="muted">Izvedba iz dnevnikov izbranega obdobja. Preveri količine in vir cene pri vsaki postavki.</p>':''}
      <div class="kpi-grid settlement-totals"><article class="kpi"><span>Delo</span><b>${money(r.totals.labour)}</b></article><article class="kpi"><span>Lastni material</span><b>${money(r.totals.ownMaterial)}</b></article><article class="kpi"><span>${r.kind==='people'?'Dodatki / odbitki':'Material HOUSETECH'}</span><b>${money(r.kind==='people'?r.totals.adjustments:r.totals.companyMaterial)}</b></article><article class="kpi"><span>${r.kind==='people'?'Informativno skupaj':'Skupaj brez DDV'}</span><b>${money(r.totals.total)}</b></article></div>
      ${r.issues.length?`<div class="settlement-issues"><b>Pred shranjevanjem preveri postavke</b><ul>${r.issues.map(s=>`<li>${esc(s)}</li>`).join('')}</ul><button type="button" id="settleRecalc" class="btn">Preveri cene in preračunaj</button></div>`:''}
      ${(r.pricingNotes||[]).map(note=>'<p class="muted">'+esc(note)+'</p>').join('')}
      ${lineTotals(r)}
      ${r.byPerson.length?'<h3>Obračun po osebah</h3>'+table(['Oseba','Ure','Delo','Lastni material','Dodatki / odbitki','Informativno skupaj'],r.byPerson.map(p=>`<tr><td>${esc(p.name)}</td><td>${num(p.hours)}</td><td>${money(p.labour)}</td><td>${money(p.ownMaterial)}</td><td>${money(p.adjustments)}</td><td><b>${money(p.total)}</b></td></tr>`)):''}
      <h3>Celoten popis dela</h3>${r.kind==='projects'&&!saved?'<p class="muted">Preveri delo, količino in ceno na enoto. Predlagane količine iz materiala potrdi.</p>':''}
      ${lineTable(r,view,'work')}
      <h3>Porabljen material</h3>${lineTable(r,view,'material')}
      ${r.adjustments.length?'<h3>Fiksna plačila, dodatki in odbitki</h3>'+table(['Oseba','Postavka','Znesek'],r.adjustments.map(a=>`<tr><td>${esc(a.person)}</td><td>${esc(a.description)}</td><td>${money(a.value)}</td></tr>`)):''}
      ${r.kind==='people'&&!saved?`<div class="settings-section"><h3>Dodatki in odbitki za to obdobje</h3><div id="settleMonthlyRows">${monthlyAdjustments.map((a,i)=>`<div class="payroll-entry settlement-monthly-row" data-adjustment="${i}"><select aria-label="Oseba" data-adjust-field="email">${r.byPerson.map(p=>`<option value="${esc(p.email)}" ${p.email===a.email?'selected':''}>${esc(p.name)}</option>`).join('')}</select><select aria-label="Vrsta" data-adjust-field="kind"><option value="addition" ${a.kind==='addition'?'selected':''}>Dodatek</option><option value="deduction" ${a.kind==='deduction'?'selected':''}>Zakonit odbitek</option></select><input aria-label="Opis" data-adjust-field="description" placeholder="Opis / pravna podlaga" value="${esc(a.description)}"><input aria-label="Znesek" data-adjust-field="amount" type="number" min="0" step="0.01" value="${esc(a.amount)}"><button type="button" class="btn" data-remove-adjustment="${i}">Odstrani</button></div>`).join('')}</div><button id="settleAddAdjustment" class="btn" type="button">+ Dodatek / odbitek</button><p class="muted">Vnosi veljajo samo za ta obračun. Odbitki zahtevajo zakonito podlago. Za obračun nadur in plačilne liste uporabi Plače.</p></div>`:''}
      <p class="muted settlement-note">${esc(internal?r.notes:'Preglej delo, material, količine in cene pred prenosom v dokument.')}</p>`;
    buttons();
  }
  function showState(record){
    previousId='';saveAttempt=null;dirty=false;
    draft=saved=record;
    setPdfSelection(record.pdfOptions);
    const director=api.director(),status=record.status;
    const pending=record.kind==='projects'&&status==='Poslano';
    const available={confirm:status==='Osnutek',sent:record.kind==='projects'&&status==='Potrjeno',accept:pending,reject:pending};
    for(const button of $('settleActions').querySelectorAll('[data-settle-action]')){
      button.classList.toggle('hidden',!director||!available[button.dataset.settleAction]);
    }
    $('settleActionNote').value='';
    $('settleActionNote').closest('label').classList.toggle('hidden',!director||!pending);
    $('settleRevision').classList.toggle('hidden',status==='Nadomeščeno'||!!record.supersededBy);
    const hint={
      Osnutek:'Obračun čaka na potrditev direktorja.',
      Potrjeno:record.kind==='projects'?'Prenesi izpis za stranko. Po pošiljanju ga tu označi kot poslanega. Aplikacija ga ne pošlje.':'Potrjen interni obračun.',
      Poslano:'Obračun je označen kot poslan. Odgovor stranke zabeleži, ko ga prejmeš.',
      Sprejeto:'Stranka je sprejela to različico.',
      Zavrnjeno:'Stranka je zavrnila to različico.',
      Nadomeščeno:'Obračun ima novejšo različico.'
    };
    $('settleWorkflowHint').textContent=[hint[status],director&&record.responseNote].filter(Boolean).join(' ');
    profiles.open(record);
    render();
  }
  async function action(name){
    if(!saved||!api.director())return;
    const record=saved;
    const result=await api.fetchJSON(base+'/'+encodeURIComponent(record.id)+'/action',{
      method:'POST',body:{action:name,version:record.version,note:$('settleActionNote').value.trim()}});
    if(api.signal.aborted)return;
    api.saved(result);
    if(saved!==record)return;
    showState(result);
    api.toast('Stanje obračuna · '+result.status);
  }
  async function startRevision(){
    if(!saved)return;
    const record=saved;
    previousId=record.id;
    $('settleRevisionHint').textContent='Nova različica obračuna '+record.number+' · prejšnja različica '+record.version+'. Preveri trenutne cene in izvedbo iz dnevnikov.';
    invalidate();
    await preview();
  }
  async function save(){
    if(!draft||saved||dirty||draft.issues.length)return;
    if(monthlyAdjustments.some(a=>!a.description.trim()||a.amount===''))throw Error('Dopolni dodatek ali odbitek.');
    if(draft.kind==='people'&&monthlyAdjustments.some(a=>a.kind==='deduction')&&!confirm('Potrjujem, da ima vsak odbitek zakonito podlago in ustrezno dovoljenje.'))return;
    const body={...input(),deductionsConfirmed:true},signature=JSON.stringify(body),request=sequence;
    if(saveAttempt?.signature!==signature)saveAttempt={signature,key:HTSaveGuard.key()};
    const result=await api.fetchJSON(base,{method:'POST',body,headers:{'Idempotency-Key':saveAttempt.key}});
    if(api.signal.aborted)return;
    api.saved(result);
    if(request!==sequence)return;
    showState(result);
    api.toast('Osnutek obračuna je shranjen.');
  }
  async function preview(){
    const payload=input(),type=$('docType').value,request=sequence;
    if(payload.scopeMode==='sites'&&(!payload.projectId||payload.objectIds?.length!==1))throw Error('Izberi projekt in en objekt.');
    const report=await api.fetchJSON(base+'/preview',{method:'POST',body:payload});
    if(request!==sequence||type!==$('docType').value||JSON.stringify(payload)!==JSON.stringify(input()))return false;
    draft=report;saved=null;dirty=false;
    render();
    return true;
  }
  let busyRunning=false;
  async function busy(fn,label='Pripravljam obračun …'){
    if(busyRunning)return;
    busyRunning=true;
    const panel=$('documentPreparation'),message=$('settleMessage');
    message.classList.remove('settle-warning');
    message.textContent=label;
    panel.setAttribute('aria-busy','true');
    const active=[...panel.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled')];
    active.forEach(el=>el.disabled=true);
    try{
      await fn();
      message.textContent='';
    }catch(error){
      if(api.signal.aborted)return;
      const text=error.name==='TypeError'?'Preveri povezavo in poskusi znova. Vneseni podatki so ohranjeni.':error.message;
      message.textContent=text;
      message.classList.add('settle-warning');
      api.toast(text,true);
    }finally{
      busyRunning=false;
      panel.removeAttribute('aria-busy');
      active.forEach(el=>el.disabled=false);
      if(!api.signal.aborted)buttons();
    }
  }
  async function pdf(){
    fontPromise ||= fetch('./vendor/fonts/DejaVuSans.ttf').then(r=>{if(!r.ok)throw new Error('Pisave za PDF ni mogoče naložiti.');return r.arrayBuffer();}).then(buffer=>{let raw='';const bytes=new Uint8Array(buffer);for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw);}).catch(e=>{fontPromise=null;throw e;});
    const fontBase64=await fontPromise;
    const report=saved||{...draft,number:'PREDOGLED',notes:draft.notes+' PREDOGLED — nepotrjene ali manjkajoče postavke niso končni obračun.'};
    const doc=window.HTSettlementPDF.create(report,{jsPDF:window.jspdf.jsPDF,autoTable:(doc,opts)=>doc.autoTable(opts),fontBase64});doc.save((saved?.number||'Predogled-obracuna')+'.pdf');
  }
  window.HTSettlements={
    init(config){api=config;
      profiles=window.HTSettlementProfiles.create({api,esc,num,money,unitMoney,table,busy,dateLabel});
      api.signal.addEventListener('abort',()=>{sequence++;draft=null;saved=null;saveAttempt=null;profiles.reset();options={projects:[],people:[]};},{once:true});
      $('settleInvoice').onclick=()=>api.billFromSettlement(saved.id);
      $('settleActions').onclick=e=>{
        const button=e.target.closest('[data-settle-action]');
        if(button)busy(()=>action(button.dataset.settleAction),'Beležim stanje …');
      };
      $('settleRevision').onclick=()=>busy(startRevision);
      $('settlePzi').onchange=()=>{updatePricing();invalidate();};
      $('settlePricingMode').onchange=invalidate;
      $('settleRecipient').onchange=()=>{if(draft&&!saved)busy(preview);};
      const now=new Date(),year=now.getFullYear(),month=now.getMonth();
      const date=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      $('settleFrom').value=date(new Date(year,month,1));$('settleTo').value=date(new Date(year,month+1,0));
      $('settlePdfOptions').addEventListener('change',()=>{if(draft&&!saved)draft.pdfOptions=pdfSelection();buttons();});
      $('settleKind').onchange=()=>{
        if(api.canLeave?.()===false){$('settleKind').value='custom';return;}
        toggleKind();
      };$('settleProject').onchange=renderObjects;
      ['settleFrom','settleTo','settlePerson'].forEach(id=>$(id).onchange=invalidate);
      $('settleAllObjects').onchange=()=>{$('settleObjects').classList.toggle('hidden',$('settleAllObjects').checked);invalidate();};
      $('settleObjects').onchange=()=>{renderPzi($('settlePzi').value);invalidate();};
      $('settleBuild').onclick=()=>busy(async()=>{if(await preview()&&!isInternal())api.useItems(draft);});
      $('settleAnalyzeAI').onclick=()=>busy(async()=>{if(!draft||draft.kind!=='projects')throw new Error('Najprej pripravi projektne postavke.');const result=await api.fetchJSON('/finance/v5/journal-analysis',{method:'POST',body:{jobIds:[...new Set(draft.work.map(w=>w.jobId))],useAI:true}});workOverrides=result.items;workPrices={};workQuantities={};$('settleAIConfirmed').checked=false;await preview();});
      $('settleAIConfirmed').onchange=()=>busy(preview);

      $('settlePreview').addEventListener('input',e=>{dirty=true;const desc=e.target.dataset.settleDescription;if(desc){workDescriptions[desc]=e.target.value;$('settleSave').disabled=true;$('settlePdf').disabled=true;return;}const adjustment=e.target.closest('[data-adjustment]');if(adjustment&&e.target.dataset.adjustField){monthlyAdjustments[Number(adjustment.dataset.adjustment)][e.target.dataset.adjustField]=e.target.value;$('settleSave').disabled=true;$('settlePdf').disabled=true;return;}const kind=e.target.dataset.settlePrice;if(!kind)return;(kind==='quantity'?workQuantities:kind==='work'?workPrices:materialPrices)[e.target.dataset.key]=e.target.value;$('settleSave').disabled=true;$('settleExcel').disabled=true;$('settlePdf').disabled=true;});
      $('settlePreview').addEventListener('change',e=>{if(e.target.dataset.settlePrice||e.target.dataset.settleDescription||e.target.dataset.adjustField){if(e.target.dataset.adjustField){const a=monthlyAdjustments[Number(e.target.closest('[data-adjustment]').dataset.adjustment)];if(monthlyAdjustments.some(a=>!a.description.trim()||a.amount===''))return;}busy(preview);}});
      $('settlePreview').addEventListener('click',e=>{
        if(e.target.closest('[data-accept-price]')){
          const input=e.target.closest('td').querySelector('[data-settle-price]');
          input.dispatchEvent(new Event('input',{bubbles:true}));
          input.dispatchEvent(new Event('change',{bubbles:true}));
        }
        if(e.target.closest('#settleRecalc'))busy(preview);
        if(e.target.closest('#settleAddAdjustment')){monthlyAdjustments.push({email:draft.byPerson[0]?.email||'',kind:'addition',description:'',amount:''});render();}
        const remove=e.target.closest('[data-remove-adjustment]');
        if(remove){monthlyAdjustments.splice(Number(remove.dataset.removeAdjustment),1);busy(preview);}
      });
      $('settleSave').onclick=()=>busy(save,'Shranjujem osnutek …');
      $('settleExcel').onclick=()=>busy(()=>profiles.download('excel'),'Pripravljam Excel …');
      $('settlePdf').onclick=()=>busy(()=>saved?profiles.download('pdf'):pdf(),'Pripravljam PDF …');
    },
    reset(){setPdfSelection();$('settleKind').value='projects';toggleKind();},
    configure(type){
      if(type!=='internal'&&saved)invalidate();
      if(type!=='internal'&&$('settleKind').value!=='projects'){$('settleKind').value='projects';toggleKind();}
      if(draft)render();else buttons();
    },
    async open(id,download=false,loaded){
      await busy(async()=>{
        const original=loaded||await api.fetchJSON(base+'/'+encodeURIComponent(id));
        const record={work:[],material:[],adjustments:[],byPerson:[],issues:[],...original};
        $('settleKind').value=record.scopeMode==='sites'?'sites':record.kind;
        toggleKind();
        $('settleFrom').value=record.from;
        $('settleTo').value=record.to;
        $('settleProject').value=record.filters?.projectId||'';
        $('settlePerson').value=record.filters?.email||'';
        renderObjects();
        if(record.filters?.objectIds){
          $('settleAllObjects').checked=false;
          $('settleObjects').querySelectorAll('input').forEach(e=>e.checked=record.filters.objectIds.includes(e.value));
        }
        $('settlePricingMode').value=record.pricingMode||'all';
        renderPzi(record.pziId);
        $('settleRecipient').value=record.recipient||'';
        showState(record);
        if(download)await profiles.download('pdf');
      });
    },
    async load(){options=await api.fetchJSON('/finance/work-settlements/options');
      $('settleProject').innerHTML='<option value="">Vsi projekti</option>'+options.projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
      $('settlePerson').innerHTML='<option value="">Vsi ljudje</option>'+options.people.map(p=>`<option value="${esc(p.email)}">${esc(p.name)}${p.contractor?' · s.p.':''}</option>`).join('');
      renderObjects();
    }
  };
})();
