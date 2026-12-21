(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v||0)+' €';
 let api,space={},catalogRows=[],recipeParts=[],running=false;
 const call=(url,body)=>api.fetchJSON('/finance/v5'+url,{method:body===undefined?'GET':'POST',body});
 const busy=fn=>async()=>{if(running)return;running=true;try{await fn();}catch(e){api.toast(e.message,true);}finally{running=false;}};
 // Confirm each selected item individually; publication is atomic after the last confirmation.
 function confirmRows(rows,render){
  if(!rows.length)return Promise.resolve(false);
  return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='v5-confirm';dialog.style.cssText='max-width:min(620px,96vw);width:100%;max-height:90vh;overflow:auto;color:inherit;border:1px solid #53627a;border-radius:12px;padding:20px';document.body.appendChild(dialog);let index=0,allConfirmed=false;
   const show=()=>{dialog.innerHTML=`<h2>Potrditev postavke ${index+1} / ${rows.length}</h2>${render(rows[index])}<p class="muted">Spremembe bodo objavljene po potrditvi vseh izbranih postavk.</p><div class="row-actions"><button class="btn" data-cancel>Prekliči</button><button class="btn btn-primary" data-confirm>${index+1<rows.length?'Potrdi in pojdi naprej':'Potrdi in objavi'}</button></div>`;dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();dialog.querySelector('[data-confirm]').onclick=e=>{if(e.currentTarget.disabled)return;e.currentTarget.disabled=true;index++;if(index===rows.length){allConfirmed=true;dialog.close();}else show();};};
   dialog.addEventListener('close',()=>{dialog.remove();resolve(allConfirmed);},{once:true});show();dialog.showModal();
  });
 }
 let loading,referencesLoading,referencesLoaded=false;
 async function references(){
  if(referencesLoaded||referencesLoading)return;
  referencesLoading=true;
  const host=$('v5CatalogRows');
  host.innerHTML='<tr><td colspan="4">Nalagam predloge …</td></tr>';
  try{
   catalogRows=await call('/catalog/references');
   referencesLoaded=true;
   renderCatalog();
  }catch(e){
   host.innerHTML='<tr><td colspan="4">Predlogov ni mogoče naložiti. Znova odpri zavihek.</td></tr>';
  }finally{referencesLoading=false;}
 }
 function refresh(){
  if(loading)return loading;
  loading=call('/workspace?view=finance').then(view=>{
   space={...view,catalog:api.catalog()};
   $('databaseBackup').classList.toggle('hidden',!api.canManageMaterials()||view.storage.backend!=='postgres'||!view.storage.connected);
   renderLists();
  }).finally(()=>{loading=null;});
  return loading;
 }
 function renderLists(){
  window.HTDocumentWorkflow?.setPzi(space.pzi||[]);
  renderRecipeCatalog();
 }
 function renderRecipeCatalog(){
  const catalog=new Map(space.catalog.map(item=>[item.id,item]));
  for(const field of ['v5RecipeMain','v5RecipePart'])api.fillCatalogSelect(field,space.catalog,'Izberi artikel',c=>c.name+' ('+c.uom+')');
  $('v5Recipes').innerHTML=space.recipes.map(r=>`<p><b>${esc(catalog.get(r.catalogId)?.name||r.catalogId)}</b>: ${r.parts.map(p=>esc(catalog.get(p.catalogId)?.name||p.catalogId)+' × '+p.perUnit).join(', ')}</p>`).join('')||'<p class="muted">Potrjene sestave dopolnijo ponudbo z dodatnim materialom in delom.</p>';
 }
 window.HTV5={
  init(config){api=config;
   $('v5Backup').onclick=busy(async()=>{
    if(!api.canManageMaterials())return;
    const backup=await call('/backup');
    const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
    HTDocumentExport.save(blob,'housetech-backup-'+new Date().toISOString().slice(0,10)+'.json');
   });
   $('v5SelectReferenceCatalog').onclick=()=>{catalogRows.forEach(r=>r.selected=r.sourceType==='reference-list'&&!r.needsReview);renderCatalog();};
   $('v5ApplyCatalog').onclick=busy(async()=>{const selected=catalogRows.filter(r=>r.selected);if(!selected.length)throw new Error('Izberi postavke cenika.');if(!await confirmRows(selected,r=>`<p><b>${esc(r.name)}</b> · ${esc(r.uom)}</p><p>Cena: ${r.proposedPrice==null?'ni določena':money(r.proposedPrice)}</p><p>${esc(r.sourceFile||'')} · ${esc(r.note||'')}</p>`))return;const result=await call('/catalog/apply',{items:catalogRows,confirmed:true});catalogRows=Array.isArray(result.referenceReview)?result.referenceReview.slice():[];renderCatalog();api.toast(catalogRows.length?('Posodobljenih postavk: '+result.published):'Vsi predlogi so objavljeni');await api.reload();});
   $('v5CatalogRows').oninput=e=>{const tr=e.target.closest('[data-catalog]');if(!tr)return;const row=catalogRows[Number(tr.dataset.catalog)];if(e.target.dataset.ck==='selected')row.selected=e.target.checked;else if(e.target.dataset.ck==='proposedPrice')row.proposedPrice=e.target.value===''?null:Number(e.target.value);};
   $('v5RecipeAdd').onclick=()=>{const catalogId=$('v5RecipePart').value,perUnit=Number($('v5RecipeQty').value);if(!catalogId||perUnit<=0)return api.toast('Izberi artikel in količino.',true);recipeParts.push({catalogId,perUnit});$('v5RecipeParts').textContent=recipeParts.map(p=>(space.catalog.find(c=>c.id===p.catalogId)?.name||'')+' × '+p.perUnit).join(' · ');};
   $('v5SaveRecipe').onclick=busy(async()=>{await call('/recipes',{catalogId:$('v5RecipeMain').value,parts:recipeParts,confirmed:$('v5RecipeConfirmed').checked});recipeParts=[];$('v5RecipeParts').textContent='';await refresh();api.toast('Sestava potrjena.');});
  },
  syncCatalog(items){
   if(!Array.isArray(items)||!space.recipes)return;
   space.catalog=items;
   renderRecipeCatalog();
  },
  load:refresh,references,
  reset(){
   space={};catalogRows=[];recipeParts=[];referencesLoaded=false;
  }
 };
 function renderCatalog(){const body=catalogRows.length?catalogRows.map((r,n)=>`<tr data-catalog="${n}"><td><input type="checkbox" data-ck="selected" ${r.selected?'checked':''}></td><td>${esc(r.name)}<small>${esc(r.kind)} · ${esc(r.uom)}</small></td><td><input type="number" min="0" step="0.0001" data-ck="proposedPrice" value="${r.proposedPrice??''}"></td><td>${esc(r.sourceFile)} / ${esc(r.sourceSheet||'PDF')}<small>${esc(r.note)}</small></td></tr>`).join(''):'<tr><td colspan="4">Vsi predlogi so objavljeni.</td></tr>';$('v5CatalogRows').innerHTML=body;}
})();
