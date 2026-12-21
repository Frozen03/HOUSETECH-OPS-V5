(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v||0)+' €';
 let api,space={},catalogRows=[],materialReview=null,plan=null,recipeParts=[],running=false;
 const call=(url,body)=>api.fetchJSON('/finance/v5'+url,{method:body===undefined?'GET':'POST',body});
 function lockMaterialActions(value){
  for(const id of ['v5MaterialRows','v5MaterialCompare','v5SelectionBar'])if($(id))$(id).inert=value;
  for(const id of ['v5MaterialUndo','v5ApplyMaterials','v5GroupMaterials','v5ReviewMaterials']){
   const button=$(id);if(button)button.disabled=value;
  }
 }
 const busy=fn=>async()=>{if(running)return;running=true;lockMaterialActions(true);if($('v5Busy'))$('v5Busy').textContent='Obdelava poteka …';try{await fn();}catch(e){api.toast(e.message,true);}finally{running=false;lockMaterialActions(false);if($('v5Busy'))$('v5Busy').textContent='';}};
 // Confirm each selected item individually; publication is atomic after the last confirmation.
 function confirmRows(rows,render){
  if(!rows.length)return Promise.resolve(false);
  return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='v5-confirm';dialog.style.cssText='max-width:min(620px,96vw);width:100%;max-height:90vh;overflow:auto;color:inherit;border:1px solid #53627a;border-radius:12px;padding:20px';document.body.appendChild(dialog);let index=0,allConfirmed=false;
   const show=()=>{dialog.innerHTML=`<h2>Potrditev postavke ${index+1} / ${rows.length}</h2>${render(rows[index])}<p class="muted">Spremembe bodo objavljene po potrditvi vseh izbranih postavk.</p><div class="row-actions"><button class="btn" data-cancel>Prekliči</button><button class="btn btn-primary" data-confirm>${index+1<rows.length?'Potrdi in pojdi naprej':'Potrdi in objavi'}</button></div>`;dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();dialog.querySelector('[data-confirm]').onclick=e=>{if(e.currentTarget.disabled)return;e.currentTarget.disabled=true;index++;if(index===rows.length){allConfirmed=true;dialog.close();}else show();};};
   dialog.addEventListener('close',()=>{dialog.remove();resolve(allConfirmed);},{once:true});show();dialog.showModal();
  });
 }
 async function refresh(){space=await call('/workspace');renderLists();}
 function renderLists(){
  window.HTDocumentWorkflow?.setPzi(space.pzi||[]);
  materialReview=space.materialReview||null;renderMaterialReview();
  if($('v5MaterialUndo'))$('v5MaterialUndo').hidden=!space.materialUndo;
  catalogRows=Array.isArray(space.referenceReview)?space.referenceReview.slice():[];renderCatalog();
  const recipeMain=$('v5RecipeMain').value,recipePart=$('v5RecipePart').value;
  $('v5RecipeMain').innerHTML='<option value="">Izberi artikel</option>'+space.catalog.map(c=>`<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.uom)})</option>`).join('');
  $('v5RecipePart').innerHTML=$('v5RecipeMain').innerHTML;
  $('v5RecipeMain').value=recipeMain;$('v5RecipePart').value=recipePart;
  $('v5Recipes').innerHTML=space.recipes.map(r=>`<p><b>${esc(space.catalog.find(c=>c.id===r.catalogId)?.name||r.catalogId)}</b>: ${r.parts.map(p=>esc(space.catalog.find(c=>c.id===p.catalogId)?.name||p.catalogId)+' × '+p.perUnit).join(', ')}</p>`).join('')||'<p class="muted">Potrjene sestave dopolnijo ponudbo z dodatnim materialom in delom.</p>';
  if($('v5Workers'))$('v5Workers').innerHTML=space.people.filter(w=>w.roles.some(r=>['CEO','vodja','zaposlen','zaposleni','student','študent','sp','s.p.'].includes(r))).map(w=>{const r=space.resources.workers?.[w.email]||{};return `<tr data-worker="${esc(w.email)}"><td>${esc(w.name)}<small>${esc(w.roles.join(', '))}</small></td><td><input data-worker-k="skills" value="${esc((r.skills||[]).join(', '))}" placeholder="elektro, kamere, KNX"></td><td>${space.approvedLeaves.filter(l=>l.email===w.email&&(l.to||l.from)>=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())).map(l=>esc(l.from)+' – '+esc(l.to||l.from)).join('<br>')||'—'}</td></tr>`;}).join('');
  const locations=space.resources.locations||{};
  if($('v5Locations'))$('v5Locations').innerHTML=space.projects.map(p=>({id:p.id,name:p.name,address:p.address})).map(p=>{const r=locations[p.id]||{};return `<tr data-location="${esc(p.id)}"><td>${esc(p.name)}</td><td><input data-address value="${esc(r.address||p.address||'')}" placeholder="Ulica, hišna številka, kraj"></td><td><span data-location-label>${esc(r.label|| (r.lat!=null?'Potrjena lokacija':'Izberi predlog lokacije'))}</span><select data-address-results hidden></select></td></tr>`;}).join('');
  if($('v5Locations'))$('v5Locations').querySelectorAll('[data-location]').forEach(tr=>{tr.locationValue=locations[tr.dataset.location]||{};tr.querySelector('[data-address]').oninput=()=>{tr.locationValue={address:tr.querySelector('[data-address]').value};tr.querySelector('[data-location-label]').textContent='Potrdi novo lokacijo';};});
  if($('v5Tasks'))$('v5Tasks').innerHTML=space.todos.map(t=>`<tr data-task="${esc(t.id)}"><td>${esc(t.text)} · ${esc(HTPriority.effective(t))}<small>${esc(space.projects.find(p=>p.id===t.projectId)?.name||t.projectId)} / ${esc(space.projects.find(p=>p.id===t.projectId)?.objects?.find(o=>o.id===t.objectId)?.name||'Celoten projekt')}</small></td><td><input data-hours type="number" min="0.25" step="0.25" placeholder="AI ali 8" value="${t.hours||''}"></td><td><input data-skill placeholder="Potrebna veščina"></td><td><input data-easy type="checkbox"> lahko in kratko</td></tr>`).join('')||'<tr><td>Ni odprtih opravil.</td></tr>';
 }
 window.HTV5={
  init(config){api=config;
   $('v5MaterialUndo').onclick=materialAction(async()=>{
     const id=space.materialUndo?.id;
     if(!id||!confirm('Povrnem artikle, cene, zalogo in povezave pred zadnjo uskladitvijo?'))return;
     await call('/materials/undo',{undoId:id,confirmed:true});
     await api.reload();api.toast('Zadnja uskladitev je povrnjena.');
   });
   $('v5ReviewMaterials').onclick=materialAction(async()=>{materialReview=await call('/materials/review',{useAI:false});renderMaterialReview();api.toast('Pregled materiala pripravljen. Izberi predloge za objavo.');});
   $('v5MaterialSearch').oninput=()=>renderMaterialReview();
   $('v5MaterialFilter').onchange=()=>renderMaterialReview();
   $('v5MaterialBackup').onclick=busy(async()=>{const backup=await call('/backup');const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='housetech-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
   $('v5MaterialRows').oninput=editMaterial;
   $('v5MaterialRows').onchange=editMaterial;
   $('v5ShowSelected').onclick=showSelected;
   $('v5RemoveHidden').onclick=()=>{
    for(const row of selection().hidden)row.selected=false;
    renderSelection();
   };
   $('v5GroupMaterials').onclick=materialAction(groupMaterials);
   $('v5Amendments').onclick=e=>{
    const button=e.target.closest('[data-amend-source]');
    if(button)materialAction(()=>amendMaterial(button))();
   };
   $('v5ApplyMaterials').onclick=materialAction(applyMaterials);
   $('v5SelectReferenceCatalog').onclick=()=>{catalogRows.forEach(r=>r.selected=r.sourceType==='reference-list'&&!r.needsReview);renderCatalog();};
   $('v5ApplyCatalog').onclick=busy(async()=>{const selected=catalogRows.filter(r=>r.selected);if(!selected.length)throw new Error('Izberi postavke cenika.');if(!await confirmRows(selected,r=>`<p><b>${esc(r.name)}</b> · ${esc(r.uom)}</p><p>Cena: ${r.proposedPrice==null?'ni določena':money(r.proposedPrice)}</p><p>${esc(r.sourceFile||'')} · ${esc(r.note||'')}</p>`))return;const result=await call('/catalog/apply',{items:catalogRows,confirmed:true});catalogRows=Array.isArray(result.referenceReview)?result.referenceReview.slice():[];renderCatalog();api.toast(catalogRows.length?('Posodobljenih postavk: '+result.published):'Vsi predlogi so objavljeni');await api.reload();});
   $('v5CatalogRows').oninput=e=>{const tr=e.target.closest('[data-catalog]');if(!tr)return;const row=catalogRows[Number(tr.dataset.catalog)];if(e.target.dataset.ck==='selected')row.selected=e.target.checked;else if(e.target.dataset.ck==='proposedPrice')row.proposedPrice=e.target.value===''?null:Number(e.target.value);};
   $('v5RecipeAdd').onclick=()=>{const catalogId=$('v5RecipePart').value,perUnit=Number($('v5RecipeQty').value);if(!catalogId||perUnit<=0)return api.toast('Izberi artikel in količino.',true);recipeParts.push({catalogId,perUnit});$('v5RecipeParts').textContent=recipeParts.map(p=>(space.catalog.find(c=>c.id===p.catalogId)?.name||'')+' × '+p.perUnit).join(' · ');};
   $('v5SaveRecipe').onclick=busy(async()=>{await call('/recipes',{catalogId:$('v5RecipeMain').value,parts:recipeParts,confirmed:$('v5RecipeConfirmed').checked});recipeParts=[];$('v5RecipeParts').textContent='';await refresh();api.toast('Sestava potrjena.');});
   if($('v5ConnectOneDrive'))$('v5ConnectOneDrive').onclick=busy(async()=>{const r=await call('/onedrive/connect',{});window.location.assign(r.url);});
   if($('v5ArchivePdfs'))$('v5ArchivePdfs').onclick=busy(async()=>{const r=await api.fetchJSON('/finance/pdf/archive-existing',{method:'POST',body:{}});$('v5ArchivePdfState').textContent='Arhiviranih: '+r.archived+' · Preostalih: '+r.remaining+(r.errors.length?' · '+r.errors.join('; '):'');});
   if($('v5ArchiveExisting'))$('v5ArchiveExisting').onclick=busy(async()=>{const result=await call('/archive-existing',{confirmed:$('v5ArchiveConfirmed').checked});api.toast('Arhiviranih datotek: '+result.archived);});
   if($('v5SaveResources'))$('v5SaveResources').onclick=busy(async()=>{const workers={},locations={};document.querySelectorAll('[data-worker]').forEach(tr=>{const r={};tr.querySelectorAll('[data-worker-k]').forEach(i=>r[i.dataset.workerK]=i.value.split(',').map(s=>s.trim()).filter(Boolean));workers[tr.dataset.worker]=r;});document.querySelectorAll('[data-location]').forEach(tr=>{locations[tr.dataset.location]={...tr.locationValue,address:tr.querySelector('[data-address]').value.trim()};});await api.fetchJSON('/finance/v5/resources',{method:'PUT',body:{workers,locations}});await refresh();api.toast('Viri shranjeni.');});
   if($('v5Plan'))$('v5Plan').onclick=busy(async()=>{const taskDetails={};document.querySelectorAll('[data-task]').forEach(tr=>taskDetails[tr.dataset.task]={...(tr.querySelector('[data-hours]').value?{hours:Number(tr.querySelector('[data-hours]').value)}:{}),requiredSkill:tr.querySelector('[data-skill]').value,easyQuick:tr.querySelector('[data-easy]').checked});plan=await call('/plan',{useAI:$('v5PlanAI').checked,days:$('v5PlanDays').value.split(',').map(s=>s.trim()).filter(Boolean),maxDistanceKm:Number($('v5Distance').value),taskDetails});$('v5PlanResult').innerHTML='<p>'+esc(plan.usedAI?'AI predlog z avtomatskim preverjanjem ekip in terminov':'Predlog po pravilih aplikacije')+' · '+esc(plan.days[0])+' – '+esc(plan.days.at(-1))+'</p>'+plan.assignments.map(a=>`<div class="list-row"><div><b>${esc(a.date)} ${esc(a.timeFrom)}–${esc(a.timeTo)} · ${esc(a.text)}</b><small>${esc(space.projects.find(p=>p.id===a.projectId)?.name||a.projectId)} / ${esc(space.projects.find(p=>p.id===a.projectId)?.objects?.find(o=>o.id===a.objectId)?.name||'Celoten projekt')}</small><small>${esc(a.people.map(email=>space.people.find(w=>w.email===email)?.name||email).join(' + '))} · ${a.hours} h</small></div></div>`).join('')+'<h4>Nerazporejeno</h4>'+plan.unassigned.map(u=>`<p>${esc(u.task.text)}: ${esc(u.reason)}</p>`).join('')+`<p class="muted">${esc(plan.distanceBasis)}</p>`;$('v5ConfirmPlan').disabled=!plan.assignments.length;});
   if($('v5ConfirmPlan'))$('v5ConfirmPlan').onclick=busy(async()=>{await call('/plan/'+plan.id+'/confirm',{confirmed:true});api.toast('Plan prenesen v operativni koledar.');$('v5ConfirmPlan').disabled=true;await refresh();});
  },
  async load(){const status=await call('/status');if($('v5Status'))$('v5Status').textContent=`HOUSETECH Ops ${status.version} · Baza: ${status.storage.backend} · OneDrive: ${status.onedrive.configured?'nastavljen':'ni nastavljen'} · ${status.ai.label}: ${status.ai.configured?'nastavljen':'ni nastavljen'} · Govor: ${status.ai.speechConfigured?'nastavljen':'ni nastavljen'}`;await refresh();},


 };
 function selection(){
  const visible=new Set(Array.from($('v5MaterialRows').querySelectorAll('[data-material-proposal]'),input=>input.dataset.materialProposal));
  const selected=(materialReview?.proposals||[]).filter(r=>r.selected);
  return {selected,hidden:selected.filter(r=>!visible.has(r.id))};
 }
 function checkedSelection(){
  const {selected,hidden}=selection();
  if(hidden.length)throw Error('Del izbora je skrit. Pred nadaljevanjem pokaži vse izbrane predloge ali odstrani skrite iz izbora.');
  return selected;
 }
 function showSelected(){
  $('v5MaterialSearch').value='';
  $('v5MaterialFilter').value='selected';
  renderMaterialReview();
 }
 function sourceName(v){
  return v.source==='catalog'?'Cenik':v.source==='target'?'Skupni naziv':'Material';
 }
 function articleCard(records,i){
  const v=records[0],linked=records.slice(1);
  const identity=records.find(r=>r.details)?.details||[v.brand,v.model,v.sku,v.gtin,v.volume].filter(Boolean).join(' · ');
  return `<article>
    <h4>${i+1}. ${esc(v.name)}</h4>
    ${identity?`<p>${esc(identity)}</p>`:''}
    <p>${sourceName(v)} · ${esc(v.uom)} · ${esc(priceText(v.price))}${v.qty==null?'':' · zaloga '+esc(stockText(v.qty,v.uom))}</p>
    ${linked.map(c=>`<p>Cenik · ${esc(c.uom)} · ${esc(priceText(c.price))}${c.name!==v.name?' · '+esc(c.name):''}</p>`).join('')}
    <details><summary>Podrobnosti virov</summary>${records.map(c=>`<div>${sourceName(c)} · ${esc(c.name)}<small>${esc(c.details||'')}</small><small>ID · ${esc(c.id)}</small></div>`).join('')}</details>
   </article>`;
 }
 function renderSelection(){
  const {selected,hidden}=selection();
  const bar=$('v5MaterialSelection');
  bar.textContent='Izbrani predlogi · '+selected.length+'  /  Skriti · '+hidden.length;
  bar.classList.toggle('has-hidden',hidden.length>0);
  $('v5ShowSelected').hidden=!hidden.length;
  $('v5RemoveHidden').hidden=!hidden.length;
  const compare=$('v5MaterialCompare');
  const groupName=$('v5GroupName');
  const proposalIds=selected.map(r=>r.id).join('|');
  if(compare.dataset.ids!==proposalIds){
   groupName.value=selected[0]?.name||'';
   compare.dataset.ids=proposalIds;
  }
  $('v5MaterialFeedback').replaceChildren();
  $('v5GroupEditor').hidden=selected.length<2;
  const records=selected.flatMap(r=>r.variants.map(v=>({...v,source:v.source||(r.materialIds.includes(v.id)?'material':'catalog')})));
  const byMaterial=new Map(records.filter(v=>v.source==='material').map(v=>[v.id,[v]]));
  const articles=[...byMaterial.values()];
  for(const v of records.filter(v=>v.source==='catalog')){
   if(byMaterial.has(v.materialId))byMaterial.get(v.materialId).push(v);
   else articles.push([v]);
  }
  const missing=selected.flatMap(r=>r.comparison?.missingDetails||[]);
  compare.hidden=articles.length<2&&!missing.length&&!selected.some(r=>r.comparison?.priceChoiceRequired);
  $('v5MaterialSources').innerHTML=articles.map(articleCard).join('');
  const notes=[];
  if(records.some(v=>/\bbrez\s+izm\b/i.test(v.name)))notes.push('Preveri, ali »BREZ IZM« pomeni brez izmenjevalnika. Različica brez izolacije ostane ločena.');
  if(new Set(records.map(v=>v.price??null)).size>1)notes.push('Cene se razlikujejo. Pred potrditvijo izberi izvorno ceno ali vnesi svojo.');
  if(hidden.length)notes.push('Najprej razkrij ali odstrani skrite izbire.');
  $('v5CompareNote').textContent=notes.join(' ');
  $('v5Amendments').innerHTML=missing.length?`<p><b>Manjkajoči podatki</b> · Preveri izvirnik in dopolni le preverjene podatke. Sprememba ostane v predlogu do potrditve.</p>`+
   missing.map(item=>`<div class="row-actions">
    <label class="field"><span>${sourceName(item)} · ${esc(item.name)} · ${esc(item.label)}</span>
    <input type="text" maxlength="200" data-source-value autocomplete="off"></label>
    <button class="btn" type="button" data-amend-source="${esc(item.source)}" data-source-id="${esc(item.id)}" data-source-field="${esc(item.field)}">Dopolni in primerjaj</button>
   </div>`).join(''):'';
 }
 function replaceMaterialReview(next){
  const previous=new Map(materialReview.proposals.map(r=>[r.id,r]));
  // Only edits for the same proposal survive a fresh server comparison.
  for(const row of next.proposals){
   const old=previous.get(row.id);
   if(!old)continue;
   for(const key of ['selected','name','price','priceInput','manualPrice','priceChoice','targetKey','countedQty','countedQtyInput'])
    if(Object.hasOwn(old,key))row[key]=old[key];
  }
  materialReview=next;
 }
 async function amendMaterial(button){
  const value=button.parentElement.querySelector('[data-source-value]').value.trim();
  if(!value)throw Error('Vnesi preverjeni podatek iz izvirnika.');
  const {amendSource:source,sourceId:id,sourceField:field}=button.dataset;
  replaceMaterialReview(await call('/materials/amend',{reviewId:materialReview.id,source,id,field,value}));
  renderMaterialReview();
  api.toast('Podatek je dodan v predlog. Preveri primerjavo pred potrditvijo.');
 }
 async function groupMaterials(){
  const selected=checkedSelection();
  if(selected.length<2)throw Error('Označi vsaj dve postavki, ki dejansko predstavljata isti artikel.');
  const name=$('v5GroupName').value.trim();
  if(!name)throw Error('Vnesi skupni naziv artikla.');
  replaceMaterialReview(await call('/materials/group',{reviewId:materialReview.id,selectedIds:selected.map(r=>r.id),name}));
  showSelected();
  api.toast('Združitev je pripravljena, še ni objavljena.');
 }
 function materialError(feedback,message,issues){
  feedback.textContent=message;
  if(issues?.length){
   const list=document.createElement('ul');
   for(const issue of issues){
    const value=v=>sourceName(v)+' · '+v.name+' ('+(v.value??'manjka')+')';
    const item=document.createElement('li');
    item.textContent=issue.left&&issue.right?issue.label+' · '+value(issue.left)+' / '+value(issue.right):issue.message;
    list.append(item);
   }
   feedback.append(list);
  }
  const back=document.createElement('button');
  back.type='button';back.className='btn';back.textContent='Nazaj na popravke';
  back.onclick=()=>{
   feedback.replaceChildren();
   const target=$('v5MaterialRows').querySelector('[aria-invalid=true]')||
    (!$('v5GroupEditor').hidden?$('v5GroupName'):$('v5MaterialRows').querySelector('[data-field=name]'));
   target?.focus();
  };
  feedback.append(back);
  feedback.focus();
 }
 function priceChoices(r){
  if(!r.comparison?.priceChoiceRequired)return '';
  return `<label class="field"><span>Izberi ceno ali jo vnesi spodaj</span>
   <select data-material-edit="${esc(r.id)}" data-field="priceChoice">
    <option value="">Izberi vir cene</option>
    ${r.variants.map((v,i)=>`<option value="${i}" ${r.priceChoice===String(i)?'selected':''}>${i+1}. ${esc(priceText(v.price))} · ${sourceName(v)} · ${esc(v.name)}</option>`).join('')}
   </select></label>`;
 }
 function materialAction(fn){
  return busy(async()=>{
   const feedback=$('v5MaterialFeedback');
   if(feedback)feedback.textContent='';
   try{await fn();}catch(e){
    let message=e.message;
    if(/ponovi pregled|ponovi analizo|pripravi in potrdi/i.test(message))
     message='Pregled ni več aktualen. Znova izberi »Analiziraj material in cenik« ter preveri zalogo in cene.';
    if(e.status===403)message='Za to spremembo nimaš pravic.';
    if(feedback)materialError(feedback,message,e.data?.issues);
    throw Error(message);
   }
  });
 }
 function materialNumber(raw){
  const value=raw.trim();
  if(!value)return null;
  const n=Number(value.replace(',','.'));
  return /^(?:\d+(?:[,.]\d+)?|[,.]\d+)$/.test(value)&&Number.isFinite(n)?n:NaN;
 }
 function stockText(n,uom){
  return n==null?'neznana zaloga':Number(n).toLocaleString('sl-SI',{maximumFractionDigits:10})+' '+uom;
 }
 function priceText(n){
  return n==null?'brez cene':Number(n).toLocaleString('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:8})+' €';
 }
 function stockChange(r){
  if(r.stockIssue)return r.stockIssue;
  if(Number.isNaN(r.countedQty))return 'Vnesi število 0 ali več ali pusti prazno.';
  const delta=(r.countedQty??r.qty)-r.qty;
  return 'Končno stanje '+stockText(r.countedQty??r.qty,r.uom)+' · '+(delta?'popravek '+(delta>0?'+':'')+stockText(delta,r.uom):'brez premika');
 }
 function targetLabel(r,t){
  const v=r.variants.find(x=>x.id===t.materialId);
  return [String(r.targets.indexOf(t)+1)+'. '+t.name,v?.sku,v?.qty==null?'':stockText(v.qty,r.uom),priceText(t.price)].filter(Boolean).join(' · ');
 }
 function previewMaterial(tr,r){
  const invalid=Number.isNaN(r.price);
  tr.querySelector('[data-field=price]').setAttribute('aria-invalid',String(invalid));
  tr.querySelector('[data-field=countedQty]').setAttribute('aria-invalid',String(Number.isNaN(r.countedQty)||!!r.stockIssue));
  tr.querySelector('[data-stock-change]').textContent=stockChange(r);
  tr.querySelector('[data-price-preview]').textContent=invalid?'Vnesi veljavno ceno 0 ali več.':(r.manualPrice?'Ročni vnos · ':r.priceChoice?'Izbrana cena · ':r.comparison?.priceChoiceRequired?'Predlog · ':'Uporabi · ')+priceText(r.price);
 }
 function editMaterial(e){
  const input=e.target,field=input.dataset.field;
  const row=materialReview?.proposals.find(r=>r.id===(input.dataset.materialProposal||input.dataset.materialEdit));
  if(!row)return;
  $('v5MaterialConfirmed').checked=false;
  if(input.dataset.materialProposal){row.selected=input.checked;renderSelection();return;}
  const tr=input.closest('tr');
  if(field==='target'){
   row.targetKey=input.value;
   if(!row.manualPrice&&!row.priceChoice){
    const target=row.targets.find(x=>x.key===row.targetKey);
    row.price=target?.price??null;
    tr.querySelector('[data-field=price]').value=row.price??'';
   }
  }
  if(field==='priceChoice'){
   row.priceChoice=input.value;
   row.manualPrice=false;
   row.price=input.value?row.variants[Number(input.value)].price:null;
   delete row.priceInput;
   tr.querySelector('[data-field=price]').value=row.price??'';
  }
  if(field==='name')row.name=input.value.trim();
  if(field==='price'||field==='countedQty'){
   if(field==='price'){
    row.manualPrice=true;
    row.priceChoice='';
    const choice=tr.querySelector('[data-field=priceChoice]');
    if(choice)choice.value='';
   }
   row[field+'Input']=input.value;
   row[field]=materialNumber(input.value);
  }
  previewMaterial(tr,row);
 }
 function materialRow(r){
  const id=esc(r.id);
  return `<tr>
    <td><label class="choose-proposal"><input type="checkbox" data-material-proposal="${id}" ${r.selected?'checked':''} aria-label="Izberi ${esc(r.name)}"><span>Izberi</span></label></td>
    <td>${r.variants.map((v,i)=>`<div class="source-stock"><b>${i+1}. ${esc(v.name)}</b><small>${esc([r.materialIds.includes(v.id)?'Material':'Cenik',v.details||[v.model,v.sku].filter(Boolean).join(' · '),v.qty==null?v.uom:stockText(v.qty,v.uom),priceText(v.price)].filter(Boolean).join(' · '))}</small></div>`).join('')}</td>
    <td>${r.targets?.length>1?`<label class="field"><span>Ciljni artikel</span><select data-material-edit="${id}" data-field="target"><option value="">Izberi cilj</option>${r.targets.map(v=>`<option value="${esc(v.key)}" ${r.targetKey===v.key?'selected':''}>${esc(targetLabel(r,v))}</option>`).join('')}</select></label>`:''}
    <label class="field"><span>Urejen naziv</span><input aria-label="Urejen naziv" data-material-edit="${id}" data-field="name" value="${esc(r.name)}"></label>
    <small>${esc([r.category,r.uom,r.reason].filter(Boolean).join(' · '))}</small>
    ${r.comparison?.missing?.length?'<p class="validation">Označi predlog in dopolni manjkajoče podatke pri izvoru.</p>':''}
    ${r.comparison?.prices?.length>1?'<p class="validation">Različne cene · preveri izbrano ceno.</p>':''}</td>
    <td><strong class="${r.qty<0?'negative-stock':''}">${r.qty<0?'Negativna zaloga':'Evidentirano'} · ${esc(stockText(r.qty,r.uom))}</strong>
    <label class="field"><span>Prešteta zaloga</span><input type="text" inputmode="decimal" data-material-edit="${id}" data-field="countedQty" aria-label="Dejansko prešteta zaloga" placeholder="Ohrani stanje" value="${esc(r.countedQtyInput??r.countedQty??'')}"></label>
    <small data-stock-change aria-live="polite"></small><small>Prazno ohrani zalogo. Vnos 0 jo nastavi na nič.</small></td>
    <td>${priceChoices(r)}<label class="field"><span>Cena brez DDV</span><input aria-label="Cena brez DDV" type="text" inputmode="decimal" data-material-edit="${id}" data-field="price" value="${esc(r.priceInput??r.price??'')}"></label>
    <small data-price-preview aria-live="polite"></small><small>Ob menjavi cilja se ročni vnos ohrani.</small></td>
  </tr>`;
 }
 async function applyMaterials(){
  const selected=checkedSelection();
  if(!selected.length)throw Error('Izberi vsaj en predlog.');
  for(const r of selected){
   if(r.stockIssue)throw Error(r.stockIssue);
   if(Number.isNaN(r.countedQty))throw Error(r.name+' · Prešteta zaloga mora biti 0 ali več. Za ohranitev zaloge pusti polje prazno.');
   if(Number.isNaN(r.price))throw Error(r.name+' · Vnesi veljavno ceno 0 ali več.');
   if(r.comparison?.priceChoiceRequired&&!r.manualPrice&&!r.priceChoice)throw Error(r.name+' · Izberi izvor cene ali vnesi ceno ročno.');
   if(!r.name)throw Error('Vnesi naziv artikla.');
   if(r.comparison?.missing?.length)throw Error('Dopolni manjkajoče podatke o identiteti pred združitvijo.');
   if(r.targets?.length>1&&!r.targetKey)throw Error('Najprej izberi ciljni artikel.');
  }
  const edits=selected.map(r=>({id:r.id,name:r.name,price:r.price,priceConfirmed:Boolean(r.manualPrice||r.priceChoice),targetKey:r.targetKey,countedQty:r.countedQty??null}));
  const reviewId=materialReview.id;
  if(!await confirmRows(selected,r=>{
   const target=r.targets?.find(x=>x.key===r.targetKey)||r.targets?.[0];
   return `<p><b>${esc(r.name)}</b> · ${esc(r.uom)}</p><p>Ciljni artikel · ${esc(target?targetLabel(r,target):r.name)}</p><p>${esc(r.reason)}</p>
    <ul>${r.variants.map(v=>`<li>${esc([r.materialIds.includes(v.id)?'Material':'Cenik',v.name,v.model,v.sku,v.qty==null?v.uom:stockText(v.qty,v.uom),priceText(v.price)].filter(Boolean).join(' · '))}</li>`).join('')}</ul>
    <p>Evidentirano ${esc(stockText(r.qty,r.uom))} · ${r.countedQty==null?'brez popisa':'prešteto '+esc(stockText(r.countedQty,r.uom))}</p>
    <p><b>${esc(stockChange(r))}</b></p><p>Cena brez DDV · <b>${esc(priceText(r.price))}</b></p>`;
  }))return;
  const result=await call('/materials/apply',{reviewId,selectedIds:selected.map(r=>r.id),edits,confirmed:true});
  api.toast('Usklajenih predlogov: '+result.published);
  await api.reload();
 }
 function renderMaterialReview(){
  $('v5MaterialConfirmed').checked=false;
  const rows=materialReview?.proposals||[],search=$('v5MaterialSearch').value.toLowerCase().trim(),filter=$('v5MaterialFilter').value;
  const duplicates=rows.filter(r=>r.materialIds.length>1||r.catalogIds.length>1);
  const pairs=materialReview?.possibleMatches||[];
  $('v5MaterialStats').textContent=materialReview?'Materiali: '+(materialReview.counts?.materials??'—')+' · Cenik: '+(materialReview.counts?.catalog??'—')+' · Skupine duplikatov: '+duplicates.length+' · Dodatna možna ujemanja: '+pairs.length+' · Zaščiteni dnevniki: '+(materialReview.counts?.journals??'—'):'Najprej zaženi analizo.';
  const shown=rows.filter(r=>(filter==='all'||filter==='selected'&&r.selected||filter==='duplicates'&&(r.materialIds.length>1||r.catalogIds.length>1))&&(!search||[r.name,r.category,...r.variants.flatMap(v=>[v.name,v.details,v.sku,v.brand,v.model,v.gtin,...(v.aliasNames||[])])].join(' ').toLowerCase().includes(search)));
  $('v5MaterialRows').innerHTML=shown.map(materialRow).join('')||'<tr><td colspan="5">Ni predlogov za izbrani filter.</td></tr>';
  shown.forEach((row,i)=>previewMaterial($('v5MaterialRows').rows[i],row));
  renderSelection();
  if(filter==='duplicates'&&pairs.length)$('v5MaterialRows').insertAdjacentHTML('beforeend',pairs.filter(p=>!search||(p.left.name+' '+p.right.name).toLowerCase().includes(search)).map(p=>`<tr><td>Pregled</td><td>${esc(p.left.name)}<br>${esc(p.right.name)}</td><td colspan="3">${esc(p.reason)} Za ročno združitev označi pripadajoči postavki v prikazu Vsi predlogi. Tehnične neskladnosti blokirajo združitev.</td></tr>`).join(''));
 }
 function renderCatalog(){const body=catalogRows.length?catalogRows.map((r,n)=>`<tr data-catalog="${n}"><td><input type="checkbox" data-ck="selected" ${r.selected?'checked':''}></td><td>${esc(r.name)}<small>${esc(r.kind)} · ${esc(r.uom)}</small></td><td><input type="number" min="0" step="0.0001" data-ck="proposedPrice" value="${r.proposedPrice??''}"></td><td>${esc(r.sourceFile)} / ${esc(r.sourceSheet||'PDF')}<small>${esc(r.note)}</small></td></tr>`).join(''):'<tr><td colspan="4">Vsi predlogi so objavljeni.</td></tr>';$('v5CatalogRows').innerHTML=body;}
})();
