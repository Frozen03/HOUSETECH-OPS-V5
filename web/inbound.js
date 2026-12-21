(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let api,workspace={folders:[],batches:[]},batch=null,busy=false,review,transfer,requestId=0,workspaceVersion=0;
 const call=(path,body)=>api.fetchJSON('/finance/v5/imports'+path,{method:body===undefined?'GET':'POST',body});
 const purpose=p=>({received:'Prejeti računi','issued-documents':'Izdani dokumenti',issued:'Izdani računi',catalog:'Cenik in materiali',customers:'Stranke',archive:'Drugi dokumenti',unknown:'Potreben odgovor'}[p]||p);
 const outputLabels={invoice:'Računi',offer:'Ponudbe',proforma:'Predračuni',advance:'Avansni računi',credit:'Dobropisi',internal:'Obračuni'};
 const supported=f=>/\.(pdf|xlsx|xls|csv)$/i.test(f.name);
 const folderSearches=new Map();
 const folderView=folder=>'folder-'+encodeURIComponent(folder.id);
 const pendingFolders=new Map();
 let pendingBatch;
 function loadFiles(folder){
  if(pendingFolders.has(folder))return pendingFolders.get(folder);
  const task=call('/folders/'+encodeURIComponent(folder.id)+'/files').then(data=>{
   if(!workspace.folders.includes(folder))return false;
   folder.files=data.files;
   folder.truncated=data.truncated;
   return true;
  }).finally(()=>pendingFolders.delete(folder));
  pendingFolders.set(folder,task);
  return task;
 }
 async function activate(view){
  const folder=workspace.folders.find(f=>folderView(f)===view);
  if(!folder)return;
  const panel=$('view-'+view);
  if(!panel||panel.dataset.rendered)return;
  const note=panel.querySelector('[data-folder-status]');
  try{
   if(!folder.files){
    note.textContent='Nalagam datoteke …';
    if(!await loadFiles(folder))return;
   }
   if(!panel.isConnected||!panel.classList.contains('active'))return;
   note.textContent=folder.truncated?'Seznam je omejen. Za celoten pregled poveži ožjo mapo.':'';
   folderFiles(panel,folder);
   panel.dataset.rendered='true';
  }catch(e){if(panel.isConnected)note.textContent='Nalaganje ni uspelo. Znova odpri mapo ali izberi Osveži mapo.';}
 }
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
   const panel=$('view-'+folderView(folder));
   panel.querySelector('[data-folder-search]').oninput=()=>{if(folder.files)folderFiles(panel,folder);};
   panel.querySelector('[data-folder-settings]').onclick=()=>{api.openView('imports');transfer.tab('import').then(()=>{$('transferFolders').open=true;$('inboundFolder').value=folder.id;files();}).catch(transfer.failed);};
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
 function files(){if(!$('inboundFolder'))return;const folder=workspace.folders.find(f=>f.id===$('inboundFolder').value);if(folder&&!folder.files){
   $('inboundFiles').textContent='Nalagam datoteke …';
   $('inboundPurposeQuestion').replaceChildren();
   $('inboundAnalyze').disabled=true;
   loadFiles(folder).then(current=>{
    if(current&&$('inboundFolder').value===folder.id)files();
   }).catch(()=>{
    if(workspace.folders.includes(folder)&&$('inboundFolder').value===folder.id)
     $('inboundFiles').textContent='Nalaganje ni uspelo. Znova izberi mapo.';
   });
   return;
  }
  question(api.folderAdmin()?folder:null);$('inboundAnalyze').disabled=!folder||['unknown','archive'].includes(folder.purpose);$('inboundAnalyze').textContent=folder?.purpose==='issued'?'Predlagaj cenik iz izdanih računov':'Preglej izbrane datoteke';$('inboundFiles').innerHTML=(folder?.files||[]).map(f=>`<label class="inbound-file"><input type="checkbox" value="${esc(f.id)}" ${supported(f)?'':'disabled'}><span>${esc(f.path||f.name)}<small>${Math.round(f.size/1024)} KB${supported(f)?'':' · samo evidenca imena'}</small></span></label>`).join('')||'<p class="muted">Izberi povezano mapo.</p>';$('inboundFolderNote').textContent=folder?.truncated?'Seznam je omejen na 300 datotek oziroma globino 5 podmap. Dodaj ožjo mapo.':'';}

 function refreshPicker(){
  transfer.batches(workspace.batches,batch?.id);
 }
 async function updated(next,{committed}){
  if(batch?.id!==next.id)return;
  batch=next;
  if(committed){
   await api.reload();
  }else{
   const summary=workspace.batches.find(b=>b.id===next.id);
   if(summary)summary.hasDraft=!!next.draft;
   refreshPicker();
  }
 }
 function cancelPending(){
  requestId++;
  pendingBatch?.abort();
  $('inboundPreview').inert=false;
  refreshPicker();
 }
 async function leaveBatch(){
  await review.flush();
  cancelPending();
 }
 async function openBatch(id,rowId){
  const n=++requestId;
  pendingBatch?.abort();
  try{
   await review.flush();
   if(n!==requestId)return;
   if(!id){
    batch=null;review.show(null);refreshPicker();transfer.status('');return;
   }
   $('inboundPreview').inert=true;
   transfer.status('Nalagam paket …');
   pendingBatch=new AbortController();
   const next=await api.fetchJSON('/finance/v5/imports/batches/'+encodeURIComponent(id),{signal:pendingBatch.signal});
   if(n!==requestId)return;
   if(next.id!==id||rowId&&!next.rows.some(r=>r.id===rowId))throw Error('Izbrana vrstica ni več na voljo. Odpri paket iz zgodovine.');
   batch=next;
   await transfer.tab('review',true);
   if(n!==requestId)return;
   review.show(batch,{rowId});
   refreshPicker();
   if(rowId)transfer.status('Pred potrditvijo znova preveri podatke v ceniku.');
  }catch(e){
   if(n===requestId){refreshPicker();throw e;}
  }finally{if(n===requestId){pendingBatch=null;$('inboundPreview').inert=false;}}
 }
 async function present(next){
  ++requestId;
  batch=next;
  await transfer.tab('review',true);
  review.show(batch);
  refreshPicker();
  // A staged package remains available even if a subsequent list refresh fails.
  try{await window.HTInbound.load();}
  catch{api.toast('Paket je pripravljen. Seznama ni bilo mogoče osvežiti.',true);}
 }
 async function upload(purpose,file){
  await leaveBatch();
  const fd=new FormData();
  fd.append('purpose',purpose);
  fd.append('file',file);
  const next=await call('/local',fd);
  await present(next);
 }
 window.HTInbound={
  activate,
  reset(){
   ++workspaceVersion;
   ++requestId;
   pendingBatch?.abort();
   batch=null;
   workspace={folders:[],batches:[]};
   folderSearches.clear();
   pendingFolders.clear();
   review?.show(null);
   transfer?.reset();
   for(const id of ['inboundFolder','inboundFiles','inboundPurposeQuestion','linkedFolderNav','linkedFolderViews','importArchiveList','learningHistory']){
    const node=$(id);
    if(node){node.replaceChildren();node.onclick=null;}
   }
  },
  get dirty(){return !!review?.dirty;},
  cancelPending,
  async flush(){await leaveBatch();},
  async restoreRow(id,rowId){
   try{await openBatch(id,rowId);}
   catch(e){transfer.failed(e);}
  },
  init(config){
   api=config;
   review=window.HTImportReview.create({api,call,openBatch,updated});
   transfer=window.HTTransfer.create({api,call,openBatch,leaveBatch,upload});
   $('inboundBatch').onchange=e=>openBatch(e.target.value).catch(transfer.failed);
   $('refreshImports').onclick=()=>run(async()=>{
    await leaveBatch();
    await this.load();
    if(batch)await openBatch(batch.id);
    transfer.status('Seznam paketov je osvežen.');
   });
   if($('learningPanel')){
    const choices=()=>{const q=$('learningSearch').value.toLowerCase().trim();$('learningTarget').innerHTML='<option value="">Izberi postavko</option>'+api.catalog().filter(i=>q&&String(i.name||'').toLowerCase().includes(q)).slice(0,50).map(i=>`<option value="${esc(i.id)}">${esc(i.name)} · ${esc(i.uom)} · ${esc(i.kind)}</option>`).join('');};
    const history=async()=>{const result=await api.fetchJSON('/finance/v5/learning/aliases');$('learningHistory').innerHTML=(result.rules||[]).slice().reverse().map(r=>`<p><b>${esc(r.alias)}</b> → ${esc(r.catalogName)} <small>${esc(r.source)}${r.sourceLine?' · vrstica '+esc(r.sourceLine):''} · ${esc(r.confirmedBy)} · ${new Date(r.confirmedAt).toLocaleString('sl-SI')}</small> ${r.revokedAt?'Preklicano · '+esc(r.revokedBy)+' · '+esc(new Date(r.revokedAt).toLocaleString('sl-SI')):`<button class="btn" data-revoke-rule="${esc(r.id)}">Razveljavi</button>`}</p>`).join('')||'<p class="muted">Ni potrjenih pravil.</p>';};
    $('learningPanel').ontoggle=()=>{if($('learningPanel').open){choices();history().catch(e=>api.toast(e.message,true));}};
    $('learningSearch').oninput=()=>{choices();$('learningConfirm').checked=false;};for(const id of ['learningAlias','learningTarget','learningSource'])$(id).oninput=()=>$('learningConfirm').checked=false;
    $('learningSave').onclick=()=>run(async()=>{await api.fetchJSON('/finance/v5/learning/aliases',{method:'POST',body:{alias:$('learningAlias').value,catalogId:$('learningTarget').value,source:$('learningSource').value,confirmed:$('learningConfirm').checked}});$('learningConfirm').checked=false;$('learningAlias').value='';$('learningSource').value='';await history();api.toast('Pravilo shranjeno.');});
    $('learningHistory').onclick=e=>{const btn=e.target.closest('[data-revoke-rule]');if(btn&&confirm('Razveljavim pravilo za prihodnje predloge?'))run(async()=>{await api.fetchJSON('/finance/v5/learning/aliases/'+encodeURIComponent(btn.dataset.revokeRule)+'/revoke',{method:'POST',body:{confirmed:true}});await history();});};
   }
   if($('importArchive'))$('importArchive').ontoggle=()=>{if(!$('importArchive').open)return;run(async()=>{const rows=await call('/archive');$('importArchiveList').innerHTML=rows.map(r=>`<div class="list-row"><div><b>${esc(outputLabels[r.type])} · ${esc(r.no)}</b><small>${esc(r.customerName)} · ${esc(r.date.split('-').reverse().join('.'))} · ${r.decision==='attached'?'Povezano z obstoječim':r.decision==='skipped'?'Preskočeno':'Uvoženo'} · ${Number(r.amount).toLocaleString('sl-SI',{style:'currency',currency:'EUR'})}</small></div><button class="btn" data-archive-original="${esc(r.id)}">Izvirni PDF</button></div>`).join('')||'<p class="muted">Ni uvoženih dokumentov.</p>';$('importArchiveList').onclick=e=>{const b=e.target.closest('[data-archive-original]');if(!b)return;run(async()=>{const row=rows.find(r=>r.id===b.dataset.archiveOriginal);HTDocumentExport.save(await api.download('/finance/v5/imports/archive/'+encodeURIComponent(row.id)+'/original'),row.sourceFile);});};});};
   if(!$('inboundFolder'))return;
   $('inboundFolder').onchange=files;
   $('inboundSaveFolder').onclick=()=>run(async()=>{const folder=await call('/folders',{link:$('inboundLink').value,name:$('inboundName').value,purpose:$('inboundPurpose').value});await this.load();$('inboundFolder').value=folder.id;files();$('inboundProgress').textContent='Mapa povezana. Najdenih datotek: '+folder.files.length;});
   $('inboundScan').onclick=()=>run(async()=>{const id=$('inboundFolder').value;if(!id)throw new Error('Izberi mapo.');await call('/folders/'+encodeURIComponent(id)+'/scan',{});await this.load();files();$('inboundProgress').textContent='Seznam je osvežen.';});
   $('inboundSelectFiles').onclick=()=>$('inboundFiles').querySelectorAll('input:not(:disabled)').forEach(i=>i.checked=true);
   $('inboundAnalyze').onclick=()=>run(async()=>{
    const folderId=$('inboundFolder').value;
    const ids=[...$('inboundFiles').querySelectorAll('input:checked')].map(i=>i.value);
    if(!ids.length)throw Error('Izberi datoteke za pregled.');
    await leaveBatch();
    let next;
    for(let i=0;i<ids.length;i+=10){
     transfer.status('Pregledujem datoteke '+(i+1)+'–'+Math.min(i+10,ids.length)+' od '+ids.length+' …');
     next=await call('/analyze',{folderId,fileIds:ids.slice(i,i+10),useAI:false});
    }
    await present(next);
    transfer.status('Paket je pripravljen. Preveri izbrane vrstice.');
   });
  },
  async load(){
   const version=++workspaceVersion;
   const loaded=await call('/workspace?view=navigation');
   if(version!==workspaceVersion)return;
   workspace=loaded;
   const selected=$('inboundFolder').value;
   $('transferFolders').hidden=!workspace.folders.length;
   $('addLinkedFolder').hidden=!api.folderAdmin();
   $('inboundFolder').innerHTML='<option value="">Izberi povezano mapo</option>'+workspace.folders.map(f=>'<option value="'+esc(f.id)+'">'+esc(f.name)+' · '+esc(purpose(f.purpose))+'</option>').join('');
   $('inboundFolder').value=selected;
   files();
   renderFolderPanels();
   refreshPicker();
  }
 };
})();
