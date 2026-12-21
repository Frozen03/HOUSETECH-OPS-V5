'use strict';
(function(){
 let session;
 window.materialMaintenance={
  async load(config){session?.close();session=managerMaterial(config);await session.start();},
  close(){session?.close();session=null;}
 };
function managerMaterial({root,fetchJSON,toast,params,user}){
 const host=document.createElement('div');
 host.className='material-workspace';
 host.textContent='Nalagam material in cenik …';
 root.replaceChildren(host);
 const $=id=>host.querySelector('#'+id);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const api={toast:(...args)=>{if(!closed)toast(...args);}};
 const mobile=()=>window.matchMedia('(max-width: 900px)').matches;
 const tabs={overview:'v5OverviewTab',review:'v5ReviewTab',history:'v5HistoryTab'};
 const contexts={overview:{filter:'all',search:'',active:null},review:{filter:'all',search:'',active:null}};
 let closed=false,running=false,space={},materialReview=null,mode='overview',listScroll=0,windowScroll=0;
 const pageSize=80,searchText=new WeakMap();
 const current=()=>contexts[mode]||contexts.overview;
 const rows=()=>mode==='review'?(materialReview?.proposals||[]):space.items||[];
 const activeRow=()=>rows().find(r=>r.id===current().active);
 const call=async(url,body)=>{
  if(closed)throw Error('Pregled je zaprt.');
  const result=await fetchJSON('/finance/v5'+url,{method:body===undefined?'GET':'POST',body});
  if(closed)throw Error('Pregled je zaprt.');
  return result;
 };
 const updates=typeof BroadcastChannel==='function'?new BroadcastChannel('housetech-materials'):null;
 if(updates)updates.onmessage=e=>{
  if(closed||e.data!=='refresh'||!$('v5Result'))return;
  $('v5Result').textContent='Material ali cenik se je spremenil v drugem zavihku. Pred nadaljevanjem osveži seznam in ponovno preveri svoje vnose.';
  $('v5ReloadMaterials').hidden=false;
 };
 function broadcast(){
  updates?.postMessage('refresh');
 }
 function close(){
  closed=true;
  updates?.close();
  host.querySelector('dialog[open]')?.close();
  host.remove();
 }
 function busy(fn){
  return async()=>{
   if(closed||running)return;
   running=true;
   $('v5Controls').inert=true;
   for(const button of host.querySelectorAll('.material-header button'))button.disabled=true;
   $('v5Busy').textContent='Obdelava poteka …';
   try{await fn();}catch(e){if(!closed)api.toast(e.message,true);}
   finally{
    running=false;
    $('v5Controls').inert=false;
    for(const button of host.querySelectorAll('.material-header button'))button.disabled=false;
    $('v5Busy').textContent='';
   }
  };
 }
 function layout(){
  host.innerHTML=`
   <div class="panel material-header">
   <nav class="material-tabs" aria-label="Urejanje materiala">
    <button id="v5OverviewTab" type="button">Pregled</button>
    <button id="v5ReviewTab" type="button">Združevanje</button>
    <button id="v5HistoryTab" type="button">Dnevnik sprememb</button>
   </nav>
   <div id="v5Busy" role="status"></div>
   <p id="v5Result" role="status"></p>
   <div id="v5MaterialFeedback" role="alert" tabindex="-1"></div>
   <button type="button" class="btn" id="v5ReloadMaterials" hidden>Osveži seznam</button>
    <div class="material-tools">
     <button id="v5ReviewMaterials" type="button" class="btn btn-primary"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i> Analiziraj material in cenik</button>
     <button id="v5MaterialBackup" type="button" class="btn" aria-describedby="v5BackupHelp"><i class="fa-solid fa-download" aria-hidden="true"></i> Varnostna kopija</button>
     <small id="v5MaterialStats"></small>
    </div>
    <details class="material-backup"><summary>Kaj vsebuje kopija?</summary><p id="v5BackupHelp">Prenos vsebuje podatke o materialu in ceniku za pregled. Ob potrditvi se na strežniku posebej shrani kopija za varno povrnitev zadnje uskladitve v Dnevniku sprememb.</p></details>
   </div>
   <div id="v5Controls">
    <article id="v5MaterialHistory" class="panel" hidden>
      <h2>Dnevnik sprememb</h2>
      <p>Če so se zaloga, cene, dokumenti ali povezave po uskladitvi spremenili, se povrnitev ustavi.</p>
      <button id="v5MaterialUndo" type="button" class="btn" hidden>Povrni zadnjo uskladitev</button>
      <div id="v5HistoryRows"></div>
    </article>
    <div id="v5MaterialRows">
     <article id="v5MaterialList" class="panel">
      <h2 id="v5ListHeading"></h2>
      <p id="v5ListHint" class="muted"></p>
      <div class="material-filter">
       <label class="field"><span>Iskanje</span><input id="v5MaterialSearch" type="search" placeholder="Naziv, model ali šifra"></label>
       <label class="field"><span>Prikaži</span><select id="v5MaterialFilter">
        <option value="all">Vse</option><option value="duplicates">Dvojniki</option><option value="negative">Negativna zaloga</option>
        <option value="conflict">Neujemanja</option><option value="missing">Manjkajoči podatki</option><option value="selected">Izbrani predlogi</option>
       </select></label>
      </div>
      <div id="v5MaterialCards"></div>
      <button type="button" class="btn" id="v5PreviousMaterials" hidden>Prejšnja stran</button>
      <button type="button" class="btn" id="v5MoreMaterials" hidden>Naslednja stran</button>
      <div id="v5SelectionBar">
       <small id="v5VisibleCount"></small><strong id="v5MaterialSelection" role="status"></strong>
       <button type="button" class="btn" id="v5ShowSelected" hidden>Pokaži izbor</button>
       <button type="button" class="btn" id="v5RemoveHidden" hidden>Odstrani skrite iz izbora</button>
      </div>
      <button type="button" class="btn btn-primary" id="v5OpenDetail">Odpri podrobnosti</button>
     </article>
     <article id="v5MaterialEditor" class="panel">
      <button id="v5BackToList" type="button" class="btn">← Nazaj na seznam</button>
      <div id="v5MaterialCompare" hidden>
       <h2>Primerjava izbranih artiklov</h2>
       <div id="v5MaterialSources"></div>
       <p id="v5CompareNote"></p>
       <div id="v5Amendments"></div>
       <div class="row-actions" id="v5GroupEditor">
        <label class="field"><span>Skupni naziv</span><input id="v5GroupName" maxlength="300"></label>
        <button type="button" class="btn btn-primary" id="v5GroupMaterials">Pripravi združitev</button>
       </div>
      </div>
      <div id="v5MaterialDetail"></div>
      <button type="button" class="btn btn-primary" id="v5ApplyMaterials">Preglej spremembe</button>
     </article>
    </div>
   </div>`;
 }
 function sourceValue(row,key){
  const aliases={sku:['sku','articleNumber','partNumber'],model:['model','modelNumber','modelId','modelCode'],brand:['brand','manufacturer','znamka','proizvajalec']};
  return row[key]??row.variants.flatMap(v=>(aliases[key]||[key]).map(k=>v[k])).find(Boolean)??'';
 }
 function prepareRows(list){
  const counts=new Map();
  for(const row of list){
   const key=row.name.toLowerCase().trim()+'|'+row.uom;
   counts.set(key,(counts.get(key)||0)+1);
  }
  const matches=new Map();
  if(list!==space.items)for(const pair of materialReview?.possibleMatches||[]){
   for(const [member,other] of [[pair.left,pair.right],[pair.right,pair.left]]){
    const warnings=matches.get(member.id)||[];
    warnings.push(other.name+' · '+pair.reason);
    matches.set(member.id,warnings);
   }
  }
  for(const row of list){
   const key=row.name.toLowerCase().trim()+'|'+row.uom;
   row.matches=[...new Set(row.variants.flatMap(v=>matches.get(v.id)||[]))];
   row.duplicate=row.matches.length>0||counts.get(key)>1||row.materialIds.length>1||row.catalogIds.length>1;
   row.original={name:row.name,category:row.category,price:row.price,sku:sourceValue(row,'sku'),model:sourceValue(row,'model'),brand:sourceValue(row,'brand')};
  }
 }
 async function refresh(){
  space=await call('/materials/state');
  materialReview=space.materialReview?.single?null:space.materialReview||null;
  prepareRows(space.items||[]);
  prepareRows(materialReview?.proposals||[]);
 }
 function dateText(at){
  return at?new Date(at).toLocaleString('sl-SI',{dateStyle:'short',timeStyle:'short'}):'';
 }
 function renderHistory(){
  $('v5MaterialUndo').hidden=!space.materialUndo;
  $('v5HistoryRows').innerHTML=[...(space.materialAudit||[])].reverse().map(event=>`
   <article><h3>${event.action==='restore'?'Povrnitev':'Uskladitev'} · ${esc(dateText(event.at))}</h3>
    <small>${esc(event.by)}</small>
    ${(event.changes||[]).map(c=>`<p><b>${esc(c.oldName&&c.oldName!==c.name?c.oldName+' → '+c.name:c.name)}</b> · zaloga ${esc(c.oldQty)} → ${esc(c.qty)} · ${esc(priceText(c.oldPrice))} → ${esc(priceText(c.price))}</p>`).join('')}
    ${(event.adjustments||[]).map(a=>`<p>${esc(a.name)} · popis ${esc(stockText(a.qtyBefore,a.uom))} → ${esc(stockText(a.qtyAfter,a.uom))}</p>`).join('')}
   </article>`).join('')||'<p>Uskladitev še ni bilo.</p>';
 }
 function setMode(next){
  if(mode!=='history'&&$('v5MaterialSearch'))Object.assign(current(),{search:$('v5MaterialSearch').value,filter:$('v5MaterialFilter').value});
  mode=next;
  host.dataset.step='list';
  host.dataset.mode=mode;
  $('v5MaterialFeedback').replaceChildren();
  $('v5MaterialHistory').hidden=mode!=='history';
  $('v5MaterialRows').hidden=mode==='history';
  $('v5ReviewMaterials').hidden=mode==='history';
  for(const [key,id] of Object.entries(tabs))$(id).setAttribute('aria-current',key===mode?'page':'false');
  $('v5MaterialStats').textContent=(space.items||[]).length+' artiklov'+(materialReview?.at?' · Zadnja analiza '+dateText(materialReview.at):'');
  if(mode==='history'){renderHistory();return;}
  $('v5MaterialSearch').value=current().search;
  $('v5MaterialFilter').value=current().filter;
  $('v5MaterialFilter').querySelector('[value=selected]').disabled=mode!=='review';
  $('v5ListHeading').textContent=mode==='review'?'Predlogi za pregled':'Material in cenik';
  $('v5ListHint').textContent=mode==='overview'?'Odpri artikel za urejanje. Za združevanje zaženi analizo.':
    materialReview?'Označi predloge za spremembo. Za združitev primerjaj vsaj dva.':'Za pripravo predlogov izberi »Analiziraj material in cenik«.';
  renderMaterialReview();
 }
 function matchesFilter(r,filter){
  if(filter==='negative')return r.qty<0;
  if(filter==='selected')return r.selected;
  if(filter==='duplicates')return r.duplicate;
  if(filter==='conflict')return r.issues?.length||r.comparison?.priceChoiceRequired||r.stockIssue;
  if(filter==='missing')return r.comparison?.missing?.length||r.price==null||r.stockIssue;
  return true;
 }
 function listCard(r){
  const id=esc(r.id);
  const label=r.issues?.length||r.stockIssue?'Neujemanje':r.qty<0?'Negativna zaloga':r.comparison?.missing?.length?'Manjka podatek':r.comparison?.priceChoiceRequired?'Preveri ceno':r.duplicate?'Dvojnik':'';
  return `<div class="material-card ${current().active===r.id?'focused':''}">
    ${mode==='review'?`<input type="checkbox" data-material-proposal="${id}" ${r.selected?'checked':''} aria-label="Izberi ${esc(r.name)}">`:''}
    <button type="button" data-open-material="${id}">
     <span><b>${esc(r.name)}</b><small>${esc([sourceValue(r,'sku'),stockText(r.qty,r.uom),priceText(r.price)].filter(Boolean).join(' · '))}</small></span>
     ${label?`<span class="material-label ${r.qty<0||r.issues?.length?'caution':''}">${label}</span>`:''}
    </button>
   </div>`;
 }
 function searchMatches(row,search){
  if(!searchText.has(row)){
   const values=row.variants.flatMap(v=>[v.name,v.details,v.sku,v.brand,v.model,v.gtin,...(v.aliasNames||[])]);
   searchText.set(row,values.join(' ').toLowerCase());
  }
  return ([row.name,row.category].join(' ').toLowerCase()+' '+searchText.get(row)).includes(search);
 }
 function renderMaterialReview(direction=0){
  const search=$('v5MaterialSearch').value.toLowerCase().trim(),filter=$('v5MaterialFilter').value;
  const filtered=rows().filter(r=>matchesFilter(r,filter)&&(!search||searchMatches(r,search)));
  const chosen=filtered.findIndex(r=>r.id===current().active);
  // Keep the explicit selection visible in full. Hidden rows must never be submitted.
  const page=Math.max(0,Math.floor(Math.max(0,chosen)/pageSize)+direction);
  const start=filter==='selected'?0:page*pageSize;
  const shown=filter==='selected'?filtered:filtered.slice(start,start+pageSize);
  if(!shown.some(r=>r.id===current().active))current().active=shown[0]?.id;
  $('v5MaterialCards').innerHTML=shown.map(listCard).join('')||'<p>Za izbrani filter ni rezultatov.</p>';
  if(direction)$('v5MaterialCards').scrollTop=0;
  const range=shown.length?(start+1)+'–'+(start+shown.length):'0';
  $('v5VisibleCount').textContent='Prikazano '+range+' od '+filtered.length;
  $('v5PreviousMaterials').hidden=start===0;
  $('v5MoreMaterials').hidden=start+shown.length>=filtered.length;
  renderSelection();
  renderDetail();
 }
 function focusRow(id,open){
  current().active=id;
  for(const button of $('v5MaterialCards').querySelectorAll('[data-open-material]'))
   button.parentElement.classList.toggle('focused',button.dataset.openMaterial===id);
  renderDetail();
  if(open&&mobile())openDetail();
 }
 function openDetail(){
  listScroll=$('v5MaterialCards').scrollTop;
  windowScroll=window.scrollY;
  host.dataset.step='detail';
  $('v5BackToList').focus();
 }
 function backToList(){
  host.dataset.step='list';
  $('v5MaterialCards').scrollTop=listScroll;
  $('v5OpenDetail').focus({preventScroll:true});
  window.scrollTo(0,windowScroll);
 }
 function single(r){
  return r.materialIds.length<=1&&r.catalogIds.length<=1&&(r.comparison?.articles??1)===1;
 }
 function detailFields(r){
  const id=esc(r.id);
  const fields={name:'Končni naziv',category:'Kategorija',sku:'Šifra',brand:'Znamka',model:'Model'};
  return Object.entries(fields).filter(([key])=>key==='name'||single(r)).map(([key,label])=>`<label class="field ${key==='name'?'full':''}"><span>${label}</span>
    <input type="text" data-material-edit="${id}" data-field="${key}" maxlength="${key==='name'?300:100}" value="${esc(sourceValue(r,key))}"></label>`).join('');
 }
 function renderDetail(){
  const r=activeRow(),detail=$('v5MaterialDetail');
  $('v5OpenDetail').disabled=!r&&!selection().selected.length;
  $('v5ApplyMaterials').disabled=!r||!!r.issues?.length;
  if(!r){detail.innerHTML='<p>Izberi artikel s seznama.</p>';return;}
  const id=esc(r.id);
  const sources=r.variants.map((v,i)=>`<details class="material-source">
    <summary><b>${i+1}. ${sourceName(v)}</b> · ${esc(v.name)}<small>${esc([v.details,v.qty==null?v.uom:stockText(v.qty,v.uom),'Prodajna cena '+priceText(v.price),v.purchasePrice==null?'':'Nabavna cena '+priceText(v.purchasePrice)].filter(Boolean).join(' · '))}</small></summary>
    <small>ID · ${esc(v.id)}</small>${v.aliasNames?.length?`<small>Prejšnja imena · ${esc(v.aliasNames.join(', '))}</small>`:''}</details>`).join('');
  if(r.issues?.length){
   detail.innerHTML=`<h2>${esc(r.name)}</h2>${sources}<p class="material-warning">${esc(r.issues.map(i=>i.message).join(' '))} Preveri izvorni artikel in povezani cenik. Po popravku ponovno zaženi analizo.</p>`;
   return;
  }
  detail.innerHTML=`<h2>${esc(r.name)}</h2>
   ${mode==='review'&&!r.selected?'<p class="muted">Predlog si ogleduješ. Za potrditev ga označi na seznamu.</p>':''}
   ${r.selected&&!$('v5MaterialCompare').hidden?'':sources}
   ${r.matches?.length?'<details class="material-source"><summary>Možna ujemanja</summary>'+r.matches.map(text=>'<p>'+esc(text)+'</p>').join('')+'</details>':''}
   <div class="material-fields">
    ${r.targets?.length>1?`<label class="field full"><span>Ciljni artikel</span><select data-material-edit="${id}" data-field="target"><option value="">Izberi cilj</option>${r.targets.map(v=>`<option value="${esc(v.key)}" ${r.targetKey===v.key?'selected':''}>${esc(targetLabel(r,v))}</option>`).join('')}</select></label>`:''}
    ${detailFields(r)}
    <div class="full"><strong class="${r.qty<0?'material-warning':''}">${r.qty<0?'Negativna zaloga':'Evidentirano'} · ${esc(stockText(r.qty,r.uom))}</strong></div>
    <label class="field"><span>Prešteta zaloga (${esc(r.uom)})</span><input type="text" inputmode="decimal" data-material-edit="${id}" data-field="countedQty" aria-label="Dejansko prešteta zaloga" placeholder="Ohrani stanje" value="${esc(r.countedQtyInput??r.countedQty??'')}"></label>
    <label class="field"><span>Prodajna cena brez DDV</span><input aria-label="Cena brez DDV" type="text" inputmode="decimal" data-material-edit="${id}" data-field="price" value="${esc(r.priceInput??r.price??'')}"></label>
    ${priceChoices(r)}
    <small data-price-preview aria-live="polite"></small>
    <small class="full">Prazno ohrani zalogo. Vnos 0 jo nastavi na nič. Ob menjavi cilja se ročna cena ohrani.</small>
    <strong class="full" data-stock-change aria-live="polite"></strong>
   </div>`;
  previewMaterial(detail,r);
 }

 // Confirm each selected item individually; publication is atomic after the last confirmation.
 function confirmRows(rows,render){
  if(!rows.length)return Promise.resolve(false);
  return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='v5-confirm';host.appendChild(dialog);let index=0,allConfirmed=false;
   const show=()=>{dialog.innerHTML=`<h2>Potrditev postavke ${index+1} / ${rows.length}</h2>${render(rows[index])}<p class="muted">Spremembe bodo objavljene po potrditvi vseh izbranih postavk.</p><div class="row-actions"><button class="btn" data-cancel>Prekliči</button><button class="btn btn-primary" data-confirm>${index+1<rows.length?'Potrdi in pojdi naprej':'Potrdi in objavi'}</button></div>`;dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();dialog.querySelector('[data-confirm]').onclick=e=>{if(e.currentTarget.disabled)return;e.currentTarget.disabled=true;index++;if(index===rows.length){allConfirmed=true;dialog.close();}else show();};};
   dialog.addEventListener('close',()=>{dialog.remove();resolve(allConfirmed);},{once:true});show();dialog.showModal();
  });
 }
 function selection(){
  const visible=new Set(Array.from($('v5MaterialRows').querySelectorAll('[data-material-proposal]'),input=>input.dataset.materialProposal));
  const selected=mode==='review'?(materialReview?.proposals||[]).filter(r=>r.selected):[];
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
  bar.hidden=mode!=='review';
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
  prepareRows(next.proposals);
  const previous=new Map(materialReview.proposals.map(r=>[r.id,r]));
  // Only edits for the same proposal survive a fresh server comparison.
  for(const row of next.proposals){
   const old=previous.get(row.id);
   if(!old)continue;
   for(const key of ['selected','name','price','category','sku','model','brand','priceInput','manualPrice','priceChoice','targetKey','countedQty','countedQtyInput'])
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
  return `<label class="field"><span>Izberi ceno ali vnesi svojo</span>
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
    if(/ponovi pregled|ponovi analizo|pripravi in potrdi|osveži seznam|zastarel/i.test(message)){
     $('v5ReloadMaterials').hidden=false;
     message='Pregled ni več aktualen. Osveži seznam ali znova izberi »Analiziraj material in cenik« ter preveri zalogo in cene.';
    }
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
  const row=rows().find(r=>r.id===(input.dataset.materialProposal||input.dataset.materialEdit));
  if(!row)return;

  if(input.dataset.materialProposal){row.selected=input.checked;renderSelection();focusRow(row.id,false);return;}
  const tr=$('v5MaterialDetail');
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
  if(['name','category','sku','brand','model'].includes(field))row[field]=input.value.trim();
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
 async function applyMaterials(){
  const selected=mode==='review'?checkedSelection():[activeRow()].filter(Boolean);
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
  await publish(selected);
 }

 function itemEdit(r){
  const edit={id:r.id,name:r.name,price:r.price,priceConfirmed:Boolean(r.manualPrice||r.priceChoice),targetKey:r.targetKey,countedQty:r.countedQty??null};
  if(single(r))for(const key of ['category','sku','model','brand']){
   if(r[key]!=null&&r[key]!==r.original?.[key])edit[key]=r[key];
  }
  return edit;
 }
 function impactText(impact){
  return `<h3>Vpliv na povezane zapise</h3>
   <p>Odprti osnutki · ${esc(impact.drafts)} · Povezave · ${esc(impact.links)} · Premiki · ${esc(impact.movements)}</p>
   <p>Izdani dokumenti (${esc(impact.issued)}) in dnevniki (${esc(impact.jobs)}) ostanejo nespremenjeni.</p>`;
 }
 function previewRow(r,impact){
  const target=r.targets?.find(x=>x.key===r.targetKey)||r.targets?.[0];
  const labels={name:'Naziv',category:'Kategorija',sku:'Šifra',brand:'Znamka',model:'Model'};
  const changes=Object.entries(labels).filter(([key])=>r.original&&r.original[key]!==sourceValue(r,key)).map(([key,label])=>`<li>${label} · ${esc(r.original[key]||'—')} → ${esc(sourceValue(r,key)||'—')}</li>`).join('');
  return `<p><b>${esc(r.name)}</b> · ${esc(r.uom)}</p>
    <p>Ciljni artikel · ${esc(target?targetLabel(r,target):r.name)}</p>
    <ul>${r.variants.map(v=>`<li>${esc([sourceName(v),v.name,v.details,v.qty==null?v.uom:stockText(v.qty,v.uom),priceText(v.price)].filter(Boolean).join(' · '))}</li>`).join('')}</ul>
    ${changes?`<ul>${changes}</ul>`:''}
    <p>Evidentirano ${esc(stockText(r.qty,r.uom))} · ${r.countedQty==null?'brez popisa':'prešteto '+esc(stockText(r.countedQty,r.uom))}</p>
    <p><b>${esc(stockChange(r))}</b></p>
    <p>Cena brez DDV · ${esc(priceText(r.original?.price))} → <b>${esc(priceText(r.price))}</b></p>
    ${impactText(impact)}`;
 }
 async function publish(selected){
  const edits=selected.map(itemEdit);
  let review=materialReview;
  if(mode==='overview'){
   const r=selected[0];
   const query=r.materialIds.length?{materialId:r.materialIds[0]}:{catalogId:r.catalogIds[0]};
   query.revision=space.revision;
   review=await call('/materials/review',query);
   if(review.proposals.length!==1)throw Error('Ponovi pregled.');
   materialReview=null;
   edits[0].id=review.proposals[0].id;
  }
  const request={reviewId:review.id,selectedIds:edits.map(e=>e.id),edits};
  const {impact,previewId}=await call('/materials/preview',request);
  if(!previewId||!impact)throw Error('Predogled ni na voljo. Ponovi pregled.');
  if(!await confirmRows(selected,r=>previewRow(r,impact)))return;
  const result=await call('/materials/apply',{...request,previewId,confirmed:true});
  broadcast();
  await refresh();
  setMode('overview');
  $('v5Result').textContent='Usklajenih predlogov · '+result.published+'. Podrobnosti in povrnitev so v Dnevniku sprememb.';
 }
 function bind(){
  for(const [name,id] of Object.entries(tabs))$(id).onclick=()=>{if(!running)setMode(name);};
  $('v5ReloadMaterials').onclick=materialAction(async()=>{
   await refresh();
   $('v5ReloadMaterials').hidden=true;
   $('v5Result').textContent='';
   setMode('overview');
  });
  $('v5ReviewMaterials').onclick=materialAction(async()=>{
   materialReview=await call('/materials/review',{useAI:false});
   prepareRows(materialReview.proposals);
   contexts.review={search:'',filter:'all',active:null};
   $('v5Result').textContent='';
   setMode('review');
  });
  $('v5MaterialUndo').onclick=materialAction(async()=>{
   const id=space.materialUndo?.id;
   if(!id||!confirm('Povrnem artikle, cene, zalogo in povezave pred zadnjo uskladitvijo?'))return;
   await call('/materials/undo',{undoId:id,confirmed:true});
   broadcast();
   await refresh();
   setMode('history');
   $('v5Result').textContent='Zadnja uskladitev je povrnjena.';
  });
  $('v5MaterialBackup').onclick=materialAction(async()=>{
   const backup=await call('/materials/backup');
   const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
   const a=document.createElement('a');
   a.href=url;
   a.download='housetech-material-'+new Date().toISOString().slice(0,10)+'.json';
   a.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  $('v5MaterialSearch').oninput=()=>renderMaterialReview();
  $('v5MaterialFilter').onchange=()=>renderMaterialReview();
  $('v5PreviousMaterials').onclick=()=>renderMaterialReview(-1);
  $('v5MoreMaterials').onclick=()=>renderMaterialReview(1);
  $('v5MaterialCards').onclick=e=>{
   const button=e.target.closest('[data-open-material]');
   if(button)focusRow(button.dataset.openMaterial,true);
  };
  $('v5OpenDetail').onclick=openDetail;
  $('v5BackToList').onclick=backToList;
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
 }
 async function start(){
  await refresh();
  layout();bind();
  const material=params?.get('materialId'),catalog=params?.get('catalogId');
  const resolved=space.items.find(item=>material&&item.materialIds.includes(material)||catalog&&item.catalogIds.includes(catalog));
  if(resolved)contexts.overview.active=resolved.id;
  setMode('overview');
  if((material||catalog)&&!resolved)$('v5Result').textContent='Iskanega artikla ni v aktivnem seznamu. Poišči ga po šifri ali starem imenu.';
  if(resolved){
   const card=$('v5MaterialCards').querySelector('.focused');
   if(card)$('v5MaterialCards').scrollTop=card.offsetTop-$('v5MaterialCards').offsetTop;
   if(mobile())openDetail();
  }
 }
 return {start,close};
}
})();
