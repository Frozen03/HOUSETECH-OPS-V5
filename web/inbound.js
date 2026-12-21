(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let api,workspace={folders:[],batches:[]},batch=null,busy=false,dirty=false,saveCurrentDraft=null;
 const call=(path,body)=>api.fetchJSON('/finance/v5/imports'+path,{method:body===undefined?'GET':'POST',body});
 const purpose=p=>({received:'Prejeti računi','issued-documents':'Izdani dokumenti',issued:'Izdani računi',catalog:'Cenik in materiali',customers:'Stranke',archive:'Drugi dokumenti',unknown:'Potreben odgovor'}[p]||p);
 const outputLabels={invoice:'Računi',offer:'Ponudbe',proforma:'Predračuni',advance:'Avansni računi',credit:'Dobropisi',internal:'Obračuni'};
 const supported=f=>/\.(pdf|xlsx|xls|csv)$/i.test(f.name);
 const folderSearches=new Map();
 const folderView=folder=>'folder-'+encodeURIComponent(folder.id);
 function remoteLink(value){try{const u=new URL(value);return u.protocol==='https:'&&(u.hostname==='onedrive.live.com'||u.hostname==='1drv.ms'||u.hostname.endsWith('.sharepoint.com'))?u.href:'';}catch{return '';}}
 function folderFiles(panel,folder){
  const query=panel.querySelector('[data-folder-search]').value.toLocaleLowerCase('sl');folderSearches.set(folder.id,query);
  const matches=folder.files.filter(f=>(f.path||f.name).toLocaleLowerCase('sl').includes(query));
  panel.querySelector('[data-folder-count]').textContent='Datoteke: '+matches.length+' / '+folder.files.length;
  panel.querySelector('[data-folder-files]').innerHTML=matches.map(file=>{const url=remoteLink(file.webUrl),subpath=(file.path||'').split('/').slice(0,-1).join('/');return `<div class="folder-file-row"><i class="fa-regular fa-file${/\.pdf$/i.test(file.name)?'-pdf':''}" aria-hidden="true"></i><div class="folder-file-name"><b>${esc(file.name)}</b>${subpath?`<small>${esc(subpath)}</small>`:''}</div><span class="muted">${Math.round((file.size||0)/1024)} KB</span>${url?`<a class="icon-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Odpri izvirnik v OneDrive" aria-label="Odpri ${esc(file.name)} v OneDrive"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>`:''}</div>`;}).join('')||'<p class="muted">'+(query?'Ni datotek, ki ustrezajo iskanju.':'Mapa je prazna.')+'</p>';
 }
 function renderFolderPanels(){if(!$('linkedFolderNav')||!$('linkedFolderViews'))return;
  const active=document.querySelector('.view.active')?.id?.replace(/^view-/,'')||'';
  $('linkedFolderNav').innerHTML=workspace.folders.map(folder=>`<button class="nav-btn" data-view="${esc(folderView(folder))}" title="${esc(folder.name)}" aria-label="${esc(folder.name)}"><i class="fa-solid fa-folder-open"></i><span>${esc(folder.name)}</span></button>`).join('');
  $('linkedFolderViews').innerHTML=workspace.folders.map(folder=>`<section id="view-${esc(folderView(folder))}" class="view linked-folder-view"><div class="panel"><div class="panel-head"><div><span class="eyebrow">ONEDRIVE</span><h2>${esc(folder.name)}</h2><p class="muted">${esc(purpose(folder.purpose))}</p></div><div class="row-actions"><button type="button" class="btn" data-folder-refresh><i class="fa-solid fa-arrows-rotate"></i> Osveži mapo</button><button type="button" class="btn" data-folder-settings>Nastavitve mape</button></div></div><p class="muted">Prikazana so imena datotek iz povezane mape in podmap. Izvirniki ostanejo v OneDrive.</p><div class="filters"><input type="search" data-folder-search placeholder="Poišči datoteko ali podmapo …" aria-label="Iskanje po mapi ${esc(folder.name)}" value="${esc(folderSearches.get(folder.id)||'')}"><span class="muted" data-folder-count></span></div><p data-folder-status role="status" aria-live="polite">${folder.truncated?'Seznam je omejen. Za celoten pregled poveži ožjo mapo.':''}</p><div class="folder-file-list" data-folder-files></div></div></section>`).join('');
  $('linkedFolderNav').querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>api.openView(button.dataset.view));
  for(const folder of workspace.folders){
   const panel=$('view-'+folderView(folder));folderFiles(panel,folder);panel.querySelector('[data-folder-search]').oninput=()=>folderFiles(panel,folder);
   panel.querySelector('[data-folder-settings]').onclick=()=>{api.openView('ai');$('inboundFolder').value=folder.id;files();};
   panel.querySelector('[data-folder-refresh]').onclick=()=>run(async()=>{panel.querySelector('[data-folder-status]').textContent='Osvežujem mapo …';try{await call('/folders/'+encodeURIComponent(folder.id)+'/scan',{});await window.HTInbound.load();$('view-'+folderView(folder)).querySelector('[data-folder-status]').textContent='Seznam datotek je osvežen.';}catch(e){panel.querySelector('[data-folder-status]').textContent=e.message;throw e;}});
  }
  if(active.startsWith('folder-'))api.openView(workspace.folders.some(f=>folderView(f)===active)?active:'builder');
 }
 function question(folder){
  $('inboundPurposeQuestion').innerHTML=folder?`<div class="panel"><p>${esc(folder.question||'Namen mape: '+purpose(folder.purpose))}</p><label class="field"><span>Popravi ali potrdi namen (odločitev si zapomnim)</span><select id="folderPurposeAnswer"><option value="">Izberi namen</option>${['received','issued','catalog','customers','archive'].map(p=>`<option value="${p}" ${p===folder.purpose?'selected':''}>${esc(purpose(p))}</option>`).join('')}</select></label><button id="folderPurposeSave" class="btn">Shrani namen</button></div>`:'';
  if(folder){
   const types=folder.outputTypes??(folder.purpose==='issued'?['invoice']:[]);
   $('inboundPurposeQuestion').insertAdjacentHTML('beforeend',`<div class="panel"><h3>PDF dokumenti v to mapo</h3><p class="muted">Izberi, katere dokumente aplikacija shrani kot PDF v mapo ${esc(folder.name)}. Posamezna vrsta ima eno ciljno mapo.</p><div class="folder-output-types">${Object.entries(outputLabels).map(([type,label])=>`<label><input type="checkbox" data-output-type="${type}" ${types.includes(type)?'checked':''}> ${label}</label>`).join('')}</div><button id="folderDestinationSave" class="btn btn-primary">Shrani ciljno mapo PDF</button><p class="muted">Izvorne datoteke iz OneDrive se ob analizi prenesejo samo začasno in se po obdelavi izbrišejo. Ohranijo se prepoznani podatki in povezava do izvirnika.</p></div>`);
   $('folderDestinationSave').onclick=()=>run(async()=>{const types=[...$('inboundPurposeQuestion').querySelectorAll('[data-output-type]:checked')].map(el=>el.dataset.outputType);await call('/folders/'+encodeURIComponent(folder.id)+'/destinations',{types});
    let archived=0,unprocessed=types.length?1:0;const skipIds=[],errors=[];
    while(unprocessed>0){$('inboundProgress').textContent='Shranjujem PDF-je v povezane mape … '+archived;const result=await api.fetchJSON('/finance/pdf/archive-existing',{method:'POST',body:{types,skipIds}});archived+=result.archived;errors.push(...result.errors);skipIds.push(...result.processedIds);unprocessed=result.unprocessed;}
    await window.HTInbound.load();$('inboundProgress').textContent='Ciljna mapa je shranjena. PDF-jev v OneDrive: '+archived+(errors.length?' · Za pregled: '+errors.join(' '):'');});
  }
  if(folder)$('folderPurposeSave').onclick=()=>run(async()=>{await call('/folders/'+encodeURIComponent(folder.id)+'/purpose',{purpose:$('folderPurposeAnswer').value});await window.HTInbound.load();$('inboundProgress').textContent='Namen je shranjen za to mapo in prihodnje osvežitve.';});
 }
 async function run(fn){if(busy)return;busy=true;const progress=$('inboundProgress');if(progress)progress.textContent='Obdelava …';try{await fn();}catch(e){api.toast(e.message,true);if(progress)progress.textContent=e.message;}finally{busy=false;}}
 function files(){if(!$('inboundFolder'))return;const folder=workspace.folders.find(f=>f.id===$('inboundFolder').value);question(folder);$('inboundAnalyze').disabled=!folder||['unknown','archive'].includes(folder.purpose);$('inboundAnalyze').textContent=folder?.purpose==='issued'?'Predlagaj cenik iz izdanih računov':'Preglej izbrane datoteke';$('inboundFiles').innerHTML=(folder?.files||[]).map(f=>`<label class="inbound-file"><input type="checkbox" value="${esc(f.id)}" ${supported(f)?'':'disabled'}><span>${esc(f.path||f.name)}<small>${Math.round(f.size/1024)} KB${supported(f)?'':' · samo evidenca imena'}</small></span></label>`).join('')||'<p class="muted">Izberi povezano mapo.</p>';$('inboundFolderNote').textContent=folder?.truncated?'Seznam je omejen na 300 datotek oziroma globino 5 podmap. Dodaj ožjo mapo.':'';}
 const hasValue=v=>v!=null&&v!=='';
 const amountLabel=v=>typeof v==='number'?v.toLocaleString('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:12,useGrouping:false}):String(v??'');
 function sourceLabel(r){
  return [r.sourceFile,r.sourceSheet&&r.sourceSheet!=='CSV'&&'list '+r.sourceSheet,r.sourceRow!=null&&'vrstica '+r.sourceRow].filter(Boolean).join(' · ');
 }
 function stockLabel(r){
  if(r.kind!=='MATERIAL')return '';
  const unit=' '+esc(r.uom);
  const existing=hasValue(r.currentStock)?'Zaloga ostane '+esc(r.currentStock)+unit+'.':'Zaloga se ne spremeni.';
  return '<small>'+(hasValue(r.sourceStock)?'V datoteki '+esc(r.sourceStock)+unit+'. ':'')+existing+'</small>';
 }
 function priceInput(value,source){
  const shown=amountLabel(value);
  // Preserve actual numeric XLSX cells, even when the displayed value contains three decimal places.
  const original=typeof source.proposedPrice==='number'&&shown===amountLabel(source.proposedPrice)
    ?' data-price-number="'+esc(source.proposedPrice)+'"':'';
  return 'inputmode="decimal" type="text" placeholder="Vpiši ceno" value="'+esc(shown)+'"'+original;
 }
 function reviewValue(input){
  if(input.hasAttribute('data-price-number')&&input.value===input.defaultValue)return Number(input.dataset.priceNumber);
  return input.value;
 }
 function catalogCell(r,source,k,labels){
  const label=esc(labels[k]),field='data-field="'+k+'" aria-label="'+label+'"';
  const metadata=[r.brand,r.model,r.gtin&&'GTIN '+r.gtin].filter(Boolean).join(' · ');
  let content;
  if(k==='kind'){
   const kinds={MATERIAL:'Material',STORITVE:'Storitev',DELO:'Delo',PREVOZ:'Prevoz',MERITVE:'Meritve',PROGRAMIRANJE:'Programiranje',OSTALO:'Ostalo'};
   content='<select '+field+(batch.materialsOnly?' disabled':'')+'>'+Object.entries(kinds).map(([v,l])=>'<option value="'+v+'" '+(r.kind===v?'selected':'')+'>'+l+'</option>').join('')+'</select>';
  }else if(k==='proposedPrice'){
   content='<input '+field+' '+priceInput(r[k],source)+'>'+
    '<small>Izvirnik · '+esc(hasValue(source.sourcePrice)?source.sourcePrice:source.proposedPrice??'brez cene')+'</small>'+
    (hasValue(source.currentPrice)?'<small>V ceniku · '+esc(amountLabel(source.currentPrice))+' €</small>':'')+
    (source.priceIssue?'<small class="import-price-issue">'+esc(source.priceIssue)+'</small>':'');
  }else{
   content='<input type="text" '+field+' value="'+esc(r[k])+'">'+
     (k==='name'?stockLabel(r):k==='sku'&&metadata?'<small>'+esc(metadata)+'</small>':'');
  }
  return '<td data-label="'+label+'">'+content+'</td>';
 }
 function showBatch(){if(!$('inboundPreview'))return;dirty=false;saveCurrentDraft=null;
  if(!batch){$('inboundPreview').innerHTML='';return;}
  const draft=batch.draft||{},draftIds=new Set(draft.selectedIds||[]);
  function evidence(review){
    if(!review)return '';
    return '<details><summary>Pregled izvirnika</summary><p>'+esc(review.uncertainty||'Preveri podatke pred potrditvijo.')+'</p><p>'+esc(review.excerpt)+'</p><small>'+esc(review.source||'')+'</small></details>';
  }
  const keys=batch.purpose==='customers'?['name','vatId','address','post','email','phone']:batch.purpose==='issued-documents'?['type','no','customerName','date','dueDate','net','vatAmount','amount']:batch.purpose==='received'?['supplier','vatId','no','date','serviceDate','dueDate','currency','net','vatAmount','amount']:['name','sku','uom','kind','proposedPrice'];
  const labels={sku:'Šifra (SKU)',currency:'Valuta',documentKind:'Vrsta',serviceDate:'Datum storitve',type:'Vrsta dokumenta',customerName:'Stranka',name:'Naziv',vatId:'Davčna',address:'Naslov',post:'Pošta',email:'Email',phone:'Telefon',supplier:'Dobavitelj',no:'Številka',date:'Datum',dueDate:'Zapadlost',net:'Osnova na izvirniku',vatAmount:'DDV na izvirniku',amount:'Skupaj na izvirniku',uom:'Enota',kind:'Vrsta',proposedPrice:'Cena/enoto pred popustom (€)'};
  const catalog=batch.purpose==='catalog';
  const packageLabel='Paket '+new Date(batch.createdAt).toLocaleString('sl-SI')+' · '+String(batch.id).slice(0,8);
  $('inboundPreview').classList.toggle('import-catalog',catalog);
  $('inboundPreview').innerHTML=`<h3>${batch.materialsOnly?'Material · Zalogo spremeni samo z inventurnim popravkom':esc(purpose(batch.purpose))} · ${batch.rows.length} postavk</h3><p class="muted">${esc(packageLabel)}</p>${batch.errors.map(e=>`<p class="validation">${esc(e.file)}: ${esc(e.error)}</p>`).join('')}<div class="row-actions"><button id="inboundSelect" class="btn">Označi nove postavke</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Uvozi</th>${keys.map(k=>`<th>${labels[k]}</th>`).join('')}<th>Izvor / stanje</th></tr></thead><tbody>${batch.rows.map(source=>{const r={...source,...(source.applied||source.rejected?{}:draft.edits?.[source.id]||{}),selected:draftIds.has(source.id)||(!batch.draft&&source.selected)};return `<tr data-import-row="${esc(r.id)}"><td><input type="checkbox" data-select aria-label="Izberi ${esc(r.name||r.no||r.sourceFile||'postavko')}" ${r.selected?'checked':''} ${r.applied||r.rejected||r.duplicate&&batch.purpose!=='issued-documents'?'disabled':''}></td>${keys.map(k=>catalog?catalogCell(r,source,k,labels):`<td>${k==='type'?`<select data-field="type"><option value="">Izberi vrsto</option>${Object.entries(outputLabels).map(([v,label])=>`<option value="${v}" ${r.type===v?'selected':''}>${label}</option>`).join('')}</select>`:`<input data-field="${k}" ${r.applied?'disabled':''} type="${['date','serviceDate','dueDate'].includes(k)?'date':['net','vatAmount','amount','proposedPrice'].includes(k)?'number':'text'}" ${['net','vatAmount','amount','proposedPrice'].includes(k)?(batch.purpose==='issued-documents'?'step="0.01"':'min="0" step="0.0001"'):''} value="${esc(r[k]??'')}">`}</td>`).join('')}<td data-label="Izvor / stanje">${esc(sourceLabel(r))} ${r.hasOriginal?`<button type="button" class="btn" data-import-original="${esc(r.id)}">Izvirnik</button>`:''}<small>${r.rejected?'Zavrnjeno':r.applied?({imported:catalog?'Objavljeno v ceniku':'Uvoženo brez ponovne izdaje',existing:'Že v ceniku · brez spremembe',attached:'PDF povezan z obstoječim dokumentom',skipped:'Podvojitev preskočena'}[r.importDecision]||'Obdelano'):r.duplicate?'Možna podvojitev – potreben ukrep':esc((r.priceIssue?r.note?.replace(r.priceIssue,'').trim():r.note)||'Preveri predlog')}</small>${evidence(source.legalReview)}</td></tr>`;}).join('')}</tbody></table></div><input id="inboundConfirmed" type="checkbox" hidden><button id="inboundReject" class="btn">Zavrni izbrane</button> <button id="inboundSaveDraft" class="btn">Shrani osnutek</button><button id="inboundApply" class="btn btn-primary">${batch.purpose==='catalog'?'Objavi izbrane postavke v cenik':'Uvozi izbrane postavke'}</button>`;
  if(batch.purpose==='issued-documents'&&batch.relatedBatchIds?.length){const related=document.createElement('div');related.className='panel sale-review-links';related.innerHTML='<h3>Prodajni cenik in učenje</h3><p>Predlogi iz potrjenih izdanih računov. Cene se ne spremenijo brez potrditve.</p>'+batch.relatedBatchIds.map((id,i)=>`<button class="btn" data-sale-review="${esc(id)}">Preglej postavke računa ${i+1}</button>`).join('');$('inboundPreview').prepend(related);related.querySelectorAll('button').forEach(button=>button.onclick=()=>run(async()=>{if(dirty&&saveCurrentDraft)await saveCurrentDraft();batch=await call('/batches/'+encodeURIComponent(button.dataset.saleReview));$('inboundBatch').value=batch.id;showBatch();}));}
  $('inboundPreview').querySelectorAll('[data-import-row]').forEach((tr,i)=>{
   if(tr.querySelector('[data-select]').disabled)tr.querySelectorAll('[data-field]').forEach(el=>el.disabled=true);
   const row=batch.rows[i];
   if(catalog&&row.kind==='MATERIAL'&&api.managerLink?.({from:'imports'})){
    const button=document.createElement('button');
    button.type='button';button.className='btn';button.dataset.importMaterial=row.id;
    button.textContent='Primerjaj v Manager PRO';
    button.title='Pred odhodom shrani osnutek paketa. Vrnitev odpre isto vrstico.';
    button.onclick=()=>run(async()=>{
     const items=api.catalog().filter(c=>c.kind==='MATERIAL'&&c.active!==false&&!c.archived&&!c.archivedAt&&!c.mappedTo);
     const match=items.find(c=>c.id===(row.existingId||row.knowledge?.catalogId));
     const url=api.managerLink({from:'imports',batchId:batch.id,rowId:row.id,catalogId:match?.id,materialId:match?.materialId});
     if(!url)return;
     if(dirty&&saveCurrentDraft)await saveCurrentDraft();
     history.replaceState(null,'','#imports?'+new URLSearchParams({batchId:batch.id,rowId:row.id}));
     location.assign(url);
    });
    tr.lastElementChild.append(button);
   }
  });
  const openOnly=document.createElement('button');openOnly.className='btn';openOnly.type='button';
  let hideClosed=!!batch.draft&&batch.analysis?.stage==='review';
  function toggleClosed(){
    $('inboundPreview').querySelectorAll('[data-import-row]').forEach(tr=>tr.hidden=hideClosed&&tr.querySelector('[data-select]').disabled);
    openOnly.textContent=hideClosed?'Prikaži vse':'Samo odprte';
  }
  openOnly.onclick=()=>{hideClosed=!hideClosed;toggleClosed();};
  if(batch.analysis?.stage==='review')$('inboundSelect').after(openOnly);
  toggleClosed();
  $('inboundReject').onclick=()=>run(async()=>{
   const selection=readDraft();
   if(!selection.selectedIds.length)throw new Error('Najprej izberi predloge.');
   if(!confirm('Zavrnem izbrane predloge? Izvirniki ostanejo shranjeni.'))return;
   await saveCurrentDraft();
   batch=await call('/batches/'+encodeURIComponent(batch.id)+'/reject',{selectedIds:selection.selectedIds,confirmed:true});
   await window.HTInbound.load();showBatch();$('inboundProgress').textContent='Predlogi so zavrnjeni.';
  });
  $('inboundSelect').onclick=()=>{dirty=true;$('inboundConfirmed').checked=false;$('inboundPreview').querySelectorAll('[data-select]:not([disabled])').forEach(el=>el.checked=true);};
  $('inboundPreview').oninput=e=>{if(e.target.id!=='inboundConfirmed'){dirty=true;$('inboundConfirmed').checked=false;}};
  function readDraft(){const selectedIds=[],edits={};$('inboundPreview').querySelectorAll('[data-import-row]').forEach(tr=>{const input=tr.querySelector('[data-select]');if(input.disabled)return;if(input.checked)selectedIds.push(tr.dataset.importRow);const row={...batch.draft?.edits?.[tr.dataset.importRow]};tr.querySelectorAll('[data-field]').forEach(i=>row[i.dataset.field]=reviewValue(i));edits[tr.dataset.importRow]=row;});return {selectedIds,edits};}
  saveCurrentDraft=async()=>{const result=await call('/batches/'+encodeURIComponent(batch.id)+'/draft',readDraft());batch.draft=result.draft;dirty=false;$('inboundProgress').textContent='Osnutek je shranjen.';};
  $('inboundSaveDraft').onclick=()=>run(saveCurrentDraft);
  $('inboundPreview').onclick=e=>{const btn=e.target.closest('[data-import-original]');if(!btn)return;run(async()=>{const row=batch.rows.find(r=>r.id===btn.dataset.importOriginal),blob=await api.download('/finance/v5/imports/batches/'+encodeURIComponent(batch.id)+'/original/'+encodeURIComponent(row.id));HTDocumentExport.save(blob,String(row.sourceFile||'racun.pdf').split('/').at(-1));});};
  $('inboundApply').onclick=()=>run(async()=>{
   const selection=readDraft();if(!selection.selectedIds.length)throw new Error('Označi postavke za pregled.');
   await saveCurrentDraft();
   const queue=selection.selectedIds.slice(),dialog=document.createElement('dialog');dialog.className='import-review-dialog';dialog.style.cssText='max-width:min(850px,96vw);width:100%;max-height:90vh;overflow:auto;color:inherit;border:1px solid #53627a;border-radius:12px;padding:20px';document.body.appendChild(dialog);
   let count=0,skipped=0;
   async function review(){
    if(!queue.length){dialog.close();dialog.remove();await api.reload();showBatch();$('inboundProgress').textContent='Uvoženih: '+count+' · Preskočenih: '+skipped+(batch?.relatedBatchIds?.length?' · Predlogi prodajnega cenika pripravljeni za pregled.':'');return;}
    const id=queue[0],source=batch.rows.find(r=>r.id===id),row={...source,...selection.edits[id]};
    dialog.innerHTML=`<h2>Potrdi posamezno postavko</h2><p>Preostalih: ${queue.length} · ${esc(packageLabel)}</p><p>${esc(sourceLabel(row))}</p>${catalog?stockLabel(source):''}<div class="field">${keys.map(k=>`<label class="field"><span>${labels[k]}</span><small class="muted" data-source-value>Izvirnik · ${esc(k==='proposedPrice'?(source.sourcePrice??source[k]??'brez cene'):source[k]??"—")}</small>${k==='type'?`<select data-review-key="type"><option value="">Izberi</option>${Object.entries(outputLabels).map(([v,l])=>`<option value="${v}" ${row.type===v?'selected':''}>${l}</option>`).join('')}</select>`:k==='proposedPrice'?`<input data-review-key="${k}" ${priceInput(row[k],source)}>`:`<input data-review-key="${k}" value="${esc(row[k]??'')}" type="${['date','serviceDate','dueDate'].includes(k)?'date':'text'}">`}</label>`).join('')}</div><p data-review-error role="status"></p><div class="row-actions">${source.hasOriginal?'<button class="btn" data-review-original>Izvirnik</button>':''}<button class="btn" data-review-save>Shrani osnutek in zapri</button><button class="btn" data-review-cancel>Zapri</button><button class="btn btn-primary" data-review-confirm>${queue.length>1?'Potrdi in pojdi naprej':'Potrdi'}</button></div>`;
    if(batch.materialsOnly)dialog.querySelector('[data-review-key="kind"]').readOnly=true;
    if(batch.purpose==='received'){
      const extra=document.createElement('section');
      extra.innerHTML=`<label class="field"><span>Vrsta na izvirniku · ${esc(source.sourceFormat||'ročni pregled')}</span>
       <select data-review-key="documentKind"><option value="">Preveri vrsto dokumenta</option>
       <option value="invoice" ${row.documentKind==='invoice'?'selected':''}>Račun</option>
       <option value="receipt" ${row.documentKind==='receipt'?'selected':''}>Blagajniški račun</option></select></label>
       <p>Za plačilo na izvirniku · ${esc(source.balanceDue??'ni razvidno')} ${esc(source.currency||'')}</p>
       <details><summary>Nabavne postavke za pregled (${source.purchaseLines?.length||0})</summary>
       <p>Cene ostanejo pri prejetem računu.</p>${(source.purchaseLines||[]).map(r=>`<p>${esc(r.name)} · ${esc(r.qty??'—')} ${esc(r.uom)} × ${esc(r.price??'—')} · DDV ${esc(r.vat??'—')} %</p>`).join('')}</details>`;
      dialog.querySelector('[data-review-error]').before(extra);
      const fx=document.createElement('fieldset');
      fx.innerHTML=`<legend>Zgodovinski tečaj</legend>
        <label class="field"><span>Enote tuje valute za 1 EUR</span><input data-review-key="fxRate" inputmode="decimal" value="${esc(row.fxRate??'')}"></label>
        <label class="field"><span>Datum tečaja</span><input type="date" data-review-key="fxDate" value="${esc(row.fxDate||'')}"></label>
        <label class="field"><span>Vir tečaja</span><input data-review-key="fxSource" maxlength="200" value="${esc(row.fxSource||'')}"></label>
        <output data-fx-preview></output>`;
      extra.prepend(fx);
      const refresh=()=>{
        const fields=Object.fromEntries([...dialog.querySelectorAll('[data-review-key]')].map(e=>[e.dataset.reviewKey,e.value]));
        fx.hidden=!fields.currency||fields.currency.toUpperCase()==='EUR';
        if(fx.hidden)return;
        const out=fx.querySelector('output');
        try{const booked=HTFinanceFX.convert(fields);out.textContent='Računovodska vrednost '+booked.amount.toFixed(2).replace('.',',')+' EUR · plačilo in provizijo potrdi v Banki.';}
        catch(err){out.textContent=err.message;}
      };
      dialog.oninput=refresh;refresh();
    }
    if(batch.purpose==='issued-documents'){
      const extra=document.createElement('section');extra.innerHTML=`<h3>Podatki dokumenta</h3><div class="field"><label class="field"><span>DDV način na izvirniku</span><select data-review-key="vatMode"><option value="standard">Običajen</option><option value="reverse" ${row.vatMode==='reverse'?'selected':''}>Obrnjena davčna obveznost</option></select></label><label class="field"><span>Informativni DDV (pri obrnjeni obveznosti)</span><input type="number" step="0.01" data-review-key="reverseChargeVat" value="${esc(row.reverseChargeVat??0)}"></label><label class="field"><span>Davčna številka kupca</span><input data-review-key="customerVatId" value="${esc(row.customerVatId||'')}"></label><label class="field"><span>Naslov kupca</span><input data-review-key="customerAddress" value="${esc(row.customerAddress||'')}"></label><label class="field"><span>Dejanski status dokumenta</span><select data-review-key="paymentStatus"><option value="">Izberi status</option>${['Izdano','Plačano','Stornirano'].map(v=>`<option value="${v}" ${row.paymentStatus===v?'selected':''}>${v}</option>`).join('')}</select></label><label class="field"><span>Dejanski datum plačila (če plačan)</span><input type="date" data-review-key="paidDate" value="${esc(row.paidDate||'')}"></label></div><label class="field"><span>Ukrep pri podvojitvi</span><select data-review-key="duplicateAction"><option value="">Uvozi, če ni podvojen</option><option value="skip">Preskoči podvojeni dokument</option><option value="attach">Poveži PDF z obstoječim dokumentom</option></select></label>${source.duplicateDoc?`<p class="validation">Obstoječi: ${esc(source.duplicateDoc.no)} · ${esc(source.duplicateDoc.customerName)} · ${esc(source.duplicateDoc.date)} · ${esc(source.duplicateDoc.amount)} €</p>`:''}<h3>Potrdi postavke izvirnika</h3><p class="muted">Dopolni manjkajoče cene in DDV. Zneski se morajo ujemati z izvirnikom.</p><div data-review-items></div><button class="btn" type="button" data-review-add>+ Postavka</button>`;
      dialog.querySelector('[data-review-error]').before(extra);
      const root=extra.querySelector('[data-review-items]'),itemFields={desc:'Opis',uom:'Enota',qty:'Količina',price:'Cena brez DDV',discount:'Popust %',vat:'DDV % (pri obrnjeni obveznosti informativna stopnja)'};
      const addItem=r=>{const el=document.createElement('div');el.dataset.reviewItem='';el.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:6px;border:1px solid var(--border,#53627a);padding:10px;margin:6px 0;border-radius:8px';el.innerHTML=Object.entries(itemFields).map(([k,l])=>`<label class="field"><span>${l}</span><input data-line-key="${k}" value="${esc(r[k]??'')}" type="${['desc','uom'].includes(k)?'text':'number'}" step="any"></label>`).join('')+'<button type="button" class="btn" data-remove-item>Odstrani</button>';el.querySelector('[data-remove-item]').onclick=()=>el.remove();root.append(el);};
      (row.items||[]).forEach(addItem);extra.querySelector('[data-review-add]').onclick=()=>addItem({qty:1,uom:'kos',discount:0});
      if(!root.children.length)addItem({discount:0});
    }
    const note=document.createElement('p');note.className='validation';
    note.textContent=[source.note?.includes(source.priceIssue)?'':source.priceIssue,source.note,source.analysisError,...(source.warnings||[]),...(source.reviewIssues||[]).map(i=>(labels[i.field]||i.field)+' – '+i.message)].filter(Boolean).join(' · ');
    dialog.querySelector('h2').after(note);
    dialog.querySelector('[data-review-cancel]').onclick=()=>dialog.close();
    if(source.hasOriginal)dialog.querySelector('[data-review-original]').onclick=async()=>{try{HTDocumentExport.save(await api.download('/finance/v5/imports/batches/'+encodeURIComponent(batch.id)+'/original/'+encodeURIComponent(id)),source.sourceFile);}catch(e){dialog.querySelector('[data-review-error]').textContent=e.message;}};
    const readValues=()=>{const values={};dialog.querySelectorAll('[data-review-key]').forEach(x=>values[x.dataset.reviewKey]=reviewValue(x));if(batch.purpose==='issued-documents')values.items=[...dialog.querySelectorAll('[data-review-item]')].map(el=>Object.fromEntries([...el.querySelectorAll('[data-line-key]')].map(x=>[x.dataset.lineKey,x.value])));return values;};
    dialog.querySelector('[data-review-save]').onclick=async e=>{
     const btn=e.currentTarget;btn.disabled=true;
     try{
      selection.edits[id]=readValues();
      await call('/batches/'+encodeURIComponent(batch.id)+'/draft',{selectedIds:queue,edits:selection.edits});
      dialog.close();
     }catch(error){dialog.querySelector('[data-review-error]').textContent=error.message;btn.disabled=false;}
    };
    dialog.querySelector('[data-review-confirm]').onclick=async e=>{const btn=e.currentTarget;btn.disabled=true;const values=readValues();try{const result=await call('/apply',{batchId:batch.id,selectedIds:[id],edits:{[id]:values},confirmed:true});batch=result.batch;count+=result.added;skipped+=result.skipped;queue.shift();await review();}catch(e){dialog.querySelector('[data-review-error]').textContent=e.message;btn.disabled=false;}};
   }
   dialog.addEventListener('close',()=>{dialog.remove();if(queue.length)run(async()=>{batch=await call('/batches/'+encodeURIComponent(batch.id));showBatch();});},{once:true});
   await review();dialog.showModal();
  });
 }
 const filters=['historyPurpose','historyState','historyFrom','historyTo'];
 function renderHistory(){
   if(!$('historyPurpose'))return;
   const [kind,state,from,to]=filters.map(id=>$(id).value);
   const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'});
   const visible=workspace.batches.filter(b=>{
    const d=date.format(b.createdAt);
    return (!kind||b.purpose===kind)&&(!from||d>=from)&&(!to||d<=to)&&(!state||{
      open:b.remaining>0,closed:!b.remaining&&b.count>0,draft:b.hasDraft,error:b.errors>0,rejected:b.rejected>0
    }[state]);
   });
   $('historyCount').textContent='Prikazani paketi · '+visible.length+' / '+workspace.batches.length;
   if(!$('inboundBatch'))return;$('inboundBatch').innerHTML='<option value="">Izberi paket za pregled</option>'+[...visible].reverse().map(b=>`<option value="${esc(b.id)}">${esc(b.sourceType==='historical-sale'?'Prodajni cenik iz izdanega računa':purpose(b.purpose))} · ${new Date(b.createdAt).toLocaleString('sl-SI')} · ${b.count} postavk · ${b.remaining} odprtih${b.hasDraft?" · osnutek":""} · ${b.errors||0} napak · ${esc(b.by||'')}</option>`).join('');$('inboundBatch').value=batch?.id||'';
 }
 window.HTInbound={
  async restoreRow(batchId,rowId){
   await run(async()=>{
    if(!workspace.batches.some(b=>b.id===batchId&&b.purpose==='catalog'))throw Error('Paket ni na voljo. Izberi paket iz zgodovine.');
    if(dirty&&saveCurrentDraft)await saveCurrentDraft();
    const loaded=await call('/batches/'+encodeURIComponent(batchId));
    if(loaded.id!==batchId||loaded.purpose!=='catalog'||!loaded.rows.some(r=>r.id===rowId&&r.kind==='MATERIAL'))
     throw Error('Vrstica ni več na voljo. Ponovno odpri paket.');
    batch=loaded;
    filters.forEach(id=>$(id).value='');
    renderHistory();
    showBatch();
    const tr=Array.from($('inboundPreview').querySelectorAll('[data-import-row]')).find(el=>el.dataset.importRow===rowId);
    if(!tr)return;
    tr.hidden=false;
    const focus=tr.querySelector('[data-field="name"]:enabled')||tr.querySelector('button');
    focus?.focus({preventScroll:true});
    tr.scrollIntoView({block:'center'});
    $('inboundProgress').textContent='Prikazana je postavka iz izbranega paketa. Pred objavo ponovno preveri cenik.';
   });
  },
  init(config){api=config;
   if($('historyClear')){
    const filter=()=>run(async()=>{
      if(dirty&&saveCurrentDraft)await saveCurrentDraft();
      batch=null;showBatch();await this.load();
    });
    filters.forEach(id=>$(id).onchange=filter);
    $('historyClear').onclick=()=>{filters.forEach(id=>$(id).value='');filter();};
   }
   if($('transferHistory'))$('transferHistory').ontoggle=()=>run(async()=>{
    if(!$('transferHistory').open)return;
    const {events}=await call('/history');
    const status={review:'Za pregled',attention:'Preveri napake',applied:'Uvoženo',failed:'Napaka',assembled:'ZIP sestavljen',prepared:'Pripravljeno',rejected:'Zavrnjeno',draft:'Osnutek'};
    $('transferEvents').innerHTML=events.length?`<table class="data-table"><thead><tr><th>Čas</th><th>Uporabnik</th><th>Vrsta</th><th>Stanje</th><th>Število</th></tr></thead><tbody>${events.map(e=>`<tr><td>${esc(new Date(e.at).toLocaleString('sl-SI'))}</td><td>${esc(e.by)}</td><td>${esc(({excel:'Izvoz Excel',zip:'Izvoz PDF',import:'Uvoz'})[e.kind]||purpose(e.kind))}</td><td>${esc(status[e.status]||e.status)} ${esc(e.error||'')} ${e.skipped?'· preskočeno '+esc(e.skipped):''}</td><td>${esc(e.count??'—')}</td></tr>`).join('')}</tbody></table>`:'Ni dogodkov.';
   });
   if($('exportZip')){
    const filters=()=>({from:$('exportFrom').value,to:$('exportTo').value,type:$('exportType').value});
    const exporting=async(fn)=>{if(busy)return;busy=true;try{await fn();}catch(e){$('exportStatus').textContent=e.message;api.toast(e.message,true);}finally{busy=false;}};
    $('exportZip').onclick=()=>exporting(async()=>{
     const f=filters();
     const {documents,exportId}=await api.fetchJSON('/finance/v5/exports/documents',{method:'POST',body:f});
     const report=completed=>api.fetchJSON('/finance/v5/exports/'+encodeURIComponent(exportId)+'/result',{method:'POST',body:{completed}});
     try{
      if(!documents.length)throw new Error('Ni dokumentov v izbranem obdobju.');
      const files=[];let total=0;
      for(const [i,d] of documents.entries()){
       $('exportStatus').textContent='Pripravljam PDF '+(i+1)+' / '+documents.length;
       const blob=await api.download('/finance/docs/'+encodeURIComponent(d.id)+'/pdf');
       total+=blob.size;
       if(total>24*1024*1024)throw new Error('ZIP presega 24 MB. Izberi manjše obdobje.');
       const bytes=new Uint8Array(await blob.arrayBuffer());
       if(new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw new Error('Dokument ni PDF · '+d.name);
       files.push({name:d.name,bytes});
      }
      HTDocumentExport.save(HTDocumentExport.zip(files),'Dokumenti-'+f.from+'-'+f.to+'.zip');
     }catch(error){await report(false).catch(()=>{});throw error;}
     $('exportStatus').textContent='Izvoz pripravljen · '+documents.length+' PDF';
     try{await report(true);}catch{$('exportStatus').textContent+=' · dogodka ni bilo mogoče shraniti.';}
    });
    $('exportExcel').onclick=()=>exporting(async()=>{const f=filters();$('exportStatus').textContent='Pripravljam Excel …';const blob=await api.download('/finance/v5/exports/excel',f);HTDocumentExport.save(blob,'Dokumenti-'+f.from+'-'+f.to+'.xlsx');$('exportStatus').textContent='Excel je pripravljen.';});
   }
   if($('learningPanel')){
    const choices=()=>{const q=$('learningSearch').value.toLowerCase().trim();$('learningTarget').innerHTML='<option value="">Izberi postavko</option>'+api.catalog().filter(i=>q&&String(i.name||'').toLowerCase().includes(q)).slice(0,50).map(i=>`<option value="${esc(i.id)}">${esc(i.name)} · ${esc(i.uom)} · ${esc(i.kind)}</option>`).join('');};
    const history=async()=>{const result=await api.fetchJSON('/finance/v5/learning/aliases');$('learningHistory').innerHTML=(result.rules||[]).slice().reverse().map(r=>`<p><b>${esc(r.alias)}</b> → ${esc(r.catalogName)} <small>${esc(r.source)}${r.sourceLine?' · vrstica '+esc(r.sourceLine):''} · ${esc(r.confirmedBy)} · ${new Date(r.confirmedAt).toLocaleString('sl-SI')}</small> ${r.revokedAt?'Preklicano · '+esc(r.revokedBy)+' · '+esc(new Date(r.revokedAt).toLocaleString('sl-SI')):`<button class="btn" data-revoke-rule="${esc(r.id)}">Razveljavi</button>`}</p>`).join('')||'<p class="muted">Ni potrjenih pravil.</p>';};
    $('learningPanel').ontoggle=()=>{if($('learningPanel').open){choices();history().catch(e=>api.toast(e.message,true));}};
    $('learningSearch').oninput=()=>{choices();$('learningConfirm').checked=false;};for(const id of ['learningAlias','learningTarget','learningSource'])$(id).oninput=()=>$('learningConfirm').checked=false;
    $('learningSave').onclick=()=>run(async()=>{await api.fetchJSON('/finance/v5/learning/aliases',{method:'POST',body:{alias:$('learningAlias').value,catalogId:$('learningTarget').value,source:$('learningSource').value,confirmed:$('learningConfirm').checked}});$('learningConfirm').checked=false;$('learningAlias').value='';$('learningSource').value='';await history();api.toast('Pravilo shranjeno.');});
    $('learningHistory').onclick=e=>{const btn=e.target.closest('[data-revoke-rule]');if(btn&&confirm('Razveljavim pravilo za prihodnje predloge?'))run(async()=>{await api.fetchJSON('/finance/v5/learning/aliases/'+encodeURIComponent(btn.dataset.revokeRule)+'/revoke',{method:'POST',body:{confirmed:true}});await history();});};
   }
   if($('customerImportFile'))$('customerImportFile').onchange=()=>run(async()=>{const file=$('customerImportFile').files[0];if(!file)return;const fd=new FormData();fd.append('file',file);fd.append('useAI',String($('customerImportAI')?.checked));batch=await call('/customers',fd);await this.load();showBatch();api.openView('imports');if($('inboundProgress'))$('inboundProgress').textContent='Preglej stranke pred uvozom.';});
   document.querySelectorAll('[data-workbook]').forEach(button=>button.onclick=()=>run(async()=>{
     const kind=button.dataset.workbook;
     HTDocumentExport.save(await api.download('/finance/v5/imports/workbooks/'+kind),({customers:'Stranke',catalog:'Cenik',materials:'Material'})[kind]+'.xlsx');
   }));
   if($('localImportPurpose'))$('localImportPurpose').onchange=()=>{$('localImportFile').value='';$('localImportFile').accept=({materials:'.xlsx,.xls,.csv,.zip',customers:'.xlsx,.xls,.csv,.zip',catalog:'.pdf,.xlsx,.xls,.csv,.zip',received:'.pdf,.xml,.zip','issued-documents':'.pdf,.zip'}[$('localImportPurpose').value]);};
   if($('importArchive'))$('importArchive').ontoggle=()=>{if(!$('importArchive').open)return;run(async()=>{const rows=await call('/archive');$('importArchiveList').innerHTML=rows.map(r=>`<div class="list-row"><div><b>${esc(outputLabels[r.type])} · ${esc(r.no)}</b><small>${esc(r.customerName)} · ${esc(r.date.split('-').reverse().join('.'))} · ${r.decision==='attached'?'Povezano z obstoječim':r.decision==='skipped'?'Preskočeno':'Uvoženo'} · ${Number(r.amount).toLocaleString('sl-SI',{style:'currency',currency:'EUR'})}</small></div><button class="btn" data-archive-original="${esc(r.id)}">Izvirni PDF</button></div>`).join('')||'<p class="muted">Ni uvoženih dokumentov.</p>';$('importArchiveList').onclick=e=>{const b=e.target.closest('[data-archive-original]');if(!b)return;run(async()=>{const row=rows.find(r=>r.id===b.dataset.archiveOriginal);HTDocumentExport.save(await api.download('/finance/v5/imports/archive/'+encodeURIComponent(row.id)+'/original'),row.sourceFile);});};});};
   if($('localImportStart'))$('localImportStart').onclick=()=>run(async()=>{const file=$('localImportFile').files[0];if(!file)throw new Error('Izberi datoteko.');
    if(dirty&&saveCurrentDraft)await saveCurrentDraft();
    filters.forEach(id=>$(id).value='');
    const fd=new FormData();fd.append('purpose',$('localImportPurpose').value);fd.append('file',file);batch=await call('/local',fd);await this.load();showBatch();$('localImportFile').value='';$('inboundProgress').textContent='Preglej podatke in potrdi samo pravilne postavke.';});
   if($('inboundBatch'))$('inboundBatch').onchange=()=>run(async()=>{const next=$('inboundBatch').value;if(dirty&&saveCurrentDraft)await saveCurrentDraft();batch=next?await call('/batches/'+encodeURIComponent(next)):null;showBatch();$('inboundProgress').textContent='';});
   if(!$('inboundFolder'))return;
   $('inboundFolder').onchange=files;
   $('inboundSaveFolder').onclick=()=>run(async()=>{const folder=await call('/folders',{link:$('inboundLink').value,name:$('inboundName').value,purpose:$('inboundPurpose').value});await this.load();$('inboundFolder').value=folder.id;files();$('inboundProgress').textContent='Mapa povezana. Najdenih datotek: '+folder.files.length;});
   $('inboundScan').onclick=()=>run(async()=>{const id=$('inboundFolder').value;if(!id)throw new Error('Izberi mapo.');await call('/folders/'+encodeURIComponent(id)+'/scan',{});await this.load();files();$('inboundProgress').textContent='Seznam je osvežen.';});
   $('inboundSelectFiles').onclick=()=>$('inboundFiles').querySelectorAll('input:not(:disabled)').forEach(i=>i.checked=true);
   $('inboundAnalyze').onclick=()=>run(async()=>{const folderId=$('inboundFolder').value,ids=[...$('inboundFiles').querySelectorAll('input:checked')].map(i=>i.value);if(!ids.length)throw new Error('Izberi datoteke za pregled.');for(let i=0;i<ids.length;i+=10){$('inboundProgress').textContent=`Pregledujem ${i+1}–${Math.min(i+10,ids.length)} / ${ids.length} datotek …`;batch=await call('/analyze',{folderId,fileIds:ids.slice(i,i+10),useAI:$('inboundUseAI').checked});showBatch();if(batch.errors.some(e=>/omejitev AI/.test(e.error))){await this.load();$('inboundProgress').textContent='Dosežena je kvota AI. Delni pregled je shranjen; preostanek preglej pozneje.';return;}}await this.load();$('inboundProgress').textContent='Pregled je pripravljen. Pakete izberi spodaj in potrdi uvoz.';});
   $('inboundBatch').onchange=()=>run(async()=>{const next=$('inboundBatch').value;if(dirty&&saveCurrentDraft)await saveCurrentDraft();batch=next?await call('/batches/'+encodeURIComponent(next)):null;showBatch();$('inboundProgress').textContent='';});
  },
  async load(){workspace=await call('/workspace');if($('inboundFolder')){const selected=$('inboundFolder').value;$('inboundFolder').innerHTML='<option value="">Izberi OneDrive mapo</option>'+workspace.folders.map(f=>`<option value="${esc(f.id)}">${esc(f.name)} · ${esc(purpose(f.purpose))}</option>`).join('');$('inboundFolder').value=selected;files();renderFolderPanels();}
   renderHistory();
  }
 };
})();
