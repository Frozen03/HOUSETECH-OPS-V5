(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const definitions={
  offer:['Ponudba','Pripravi predlagana dela, material in cene za stranko. Samodejna priprava uporabi spisek načrtovanih del ali PZI.'],
  proforma:['Predračun','Pripravi postavke in znesek pred plačilom. Uporabi spisek načrtovanih del, PZI, ročni vnos ali priloge.'],
  invoice:['Račun','Izberi izvedena dela in porabljeni material iz projekta ali vnesi postavke. Pred izdajo preveri prejemnika in datum storitve.'],
  advance:['Avansni račun','Izberi podlago in vnesi znesek avansa ali pripravi postavke ročno oziroma iz prilog.'],
  credit:['Dobropis','Izberi originalni račun in pripravi postavke za dobropis. Ročno ali z AI lahko dopolniš obseg in razlog popravka.'],
  internal:['Obračun','Izberi način in obdobje. Za delo iz dnevnikov izberi »Pripravi postavke«. Za ročni vnos in izbiro prejemnika izberi »Po meri«.']
 };
 let api,lastType='',generation=0,running=false,planRunning=false,currentDoc={},advancePaidContext='',advanceAmountManual=false;
 function ljubljanaToday(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
 function sourceDoc(){return api.documents().find(d=>d.id===$('builderSourceSelect').value);}
 function advancePrevious(source){return api.documents().filter(d=>d.id!==currentDoc.id&&d.type==='advance'&&d.referenceDocId===source.id&&!/^(osnutek|storn|preklic)/i.test(d.status||''));}
 function defaultAdvancePercent(){const value=Number(api.settings?.().defaultAdvancePercent);return Number.isFinite(value)&&value>0&&value<=100?String(value):'30';}
 function offerLink(source){
  const docs=api.documents();
  const linked=source.type==='offer'?source:docs.find(d=>d.id===(source.sourceOfferId||source.referenceDocId)&&d.type==='offer');
  const id=(linked&&linked.type==='offer'?linked.id:source.sourceOfferId)||source.id;
  const no=(linked&&linked.type==='offer'?linked.no:source.sourceOfferNo)||source.no||'';
  return {referenceDocId:source.id,sourceDocumentNo:source.no||'',sourceOfferId:id,sourceOfferNo:no,sourceKey:'offer:'+id};
 }
 function updateAdvance(){const source=sourceDoc();$('builderAdvanceAmountLabel').textContent='Znesek avansa '+($('builderAdvanceMode').value==='gross'?'z DDV':'brez DDV')+' (€)';const percentRaw=String($('builderAdvancePercent')?.value||'').trim();if(percentRaw){try{HTFinanceCalc.validAdvancePercent(percentRaw);}catch(e){$('builderAdvanceTax').textContent=e.message;return;}if(source&&!advanceAmountManual){try{const totals=HTFinanceCalc.documentTotals(source.items||[]);const base=$('builderAdvanceMode').value==='net'?totals.net:totals.gross;$('builderAdvanceAmount').value=HTFinanceCalc.advanceShare(base,percentRaw).toFixed(2);}catch(e){$('builderAdvanceTax').textContent=e.message;return;}}}const rows=(source?.items||[]).filter(i=>i.type!=='section');const rates=[...new Set(rows.map(i=>i.tax?.mode==='reverse'||i.reverseCharge?'76.a ('+(i.tax?.underlyingRate??i.underlyingRate)+' %)':i.vat==null?'nepotrjeno':i.vat+' %'))];let msg=source?'DDV iz podlage: '+rates.join(', ')+' (samodejno)':'Izberi predračun ali ponudbo.';if(source){
  const gross=HTFinanceCalc.documentTotals(source.items||[]).gross;
  const paid=advancePrevious(source).reduce((sum,a)=>sum+Math.round(100*(a.totals?.gross??HTFinanceCalc.documentTotals(a.items||[]).gross)),0);
  msg+=' · Že plačano '+(paid/100).toFixed(2)+' € · Na voljo '+(gross-paid/100).toFixed(2)+' €';
 }if(source&&Number($('builderAdvanceAmount').value)>0){try{const items=HTFinanceCalc.advanceItems(source,Number($('builderAdvanceAmount').value),$('builderAdvanceMode').value,advancePrevious(source));const t=HTFinanceCalc.issuedDocumentTotals(items);msg+=' · Osnova '+t.net.toFixed(2)+' € · DDV '+t.vat.toFixed(2)+' € · Skupaj '+t.gross.toFixed(2)+' €';}catch(e){msg+=' · '+e.message;}}$('builderAdvanceTax').textContent=msg;}

 const mode=()=>document.querySelector('[name="documentMode"]:checked')?.value||'manual';
 function options(id,rows,first){const select=$(id),previous=select.value;select.innerHTML=`<option value="">${esc(first)}</option>`+rows.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');select.value=previous;}
 function signature(){return JSON.stringify({type:$('docType').value,notes:$('builderAINotes').value,project:$('builderAIProject').value,person:$('builderAIPerson').value,files:[...$('builderFiles').files].map(f=>[f.name,f.size,f.lastModified])});}
 function render(doc){
  if(!api)return;
  if(currentDoc.id!==doc.id||currentDoc.type!==doc.type)clearPlanReview();
  currentDoc=doc;
  const type=doc.type||'',definition=definitions[type];
  if(type!==lastType){generation++;lastType=type;$('builderAIQuestions').textContent='';$('builderAIProgress').textContent='';}
  $('builderStep2')?.classList.toggle('hidden',!definition);if(!definition||!$('builderStep2'))return;
  const selected=doc.preparationMode==='auto'?'auto':'manual';
  document.querySelectorAll('[name="documentMode"]').forEach(r=>r.checked=r.value===selected);
  $('builderPreparationQuestions').textContent=(doc.preparationQuestions||[]).join(' ');$('preparationTitle').textContent=definition[0];$('preparationHelp').textContent=definition[1];
  const sourceBased=['credit','advance','invoice'].includes(type),planned=['offer','proforma'].includes(type);
  $('documentPreparation').classList.toggle('hidden',type!=='internal'&&(selected!=='auto'||(sourceBased&&type!=='invoice')||planned));
  $('importJobsBtn')?.classList.toggle('hidden',type!=='invoice');
  $('billFromSettlement')?.classList.toggle('hidden',type!=='invoice');
  const extras=$('plannedExtras');
  extras.replaceChildren();extras.hidden=!planned||!doc.optionalItems?.length;
  if(!extras.hidden){
   for(const [index,item] of doc.optionalItems.entries()){
    const btn=document.createElement('button');btn.className='btn';btn.type='button';
    btn.dataset.optionalIndex=index;btn.textContent='+ Dodaj po pregledu · '+item.description;
    btn.onclick=async()=>{
     btn.disabled=true;
     try{
      const data=await api.fetchJSON('/finance/v5/document-plan',{method:'POST',body:{type,date:$('docDate').value,text:item.description}});
      if(!btn.isConnected||type!==$('docType').value)return;
      const rows=data.items.filter(i=>i.type!=='section');
      if(!rows.length)throw Error('Dopolni opis ročno.');
      api.includeExtra(index,item,rows);
     }catch(e){api.toast(e.message,true);}finally{btn.disabled=false;}
    };
    extras.append(btn);
   }
  }
  $('builderPlanPreparation').classList.toggle('hidden',selected!=='auto'||!planned);
  $('documentAutoDescription').textContent=planned?'Uporabim spisek načrtovanih del ali PZI.':type==='internal'?'Uporabim projekte ali ljudi.':sourceBased?'Uporabim obstoječi dokument.':'Uporabim izvedena dela iz projekta.';
  $('builderSourceDocument').classList.toggle('hidden',selected!=='auto'||!sourceBased);
  $('builderAI').classList.toggle('hidden',selected!=='ai');
  $('builderEditor').classList.toggle('hidden',type==='internal'||(selected!=='manual'&&!api.hasItems()));
  $('builderReferenceField').classList.toggle('hidden',type!=='credit');
  $('builderDueField').classList.toggle('hidden',['credit','internal','advance'].includes(type));
  $('builderPaidField').hidden=type!=='advance';$('builderPaidField').classList.toggle('hidden',type!=='advance');document.querySelector('.builder-days')?.classList.toggle('hidden',type==='advance');
  $('builderDueLabel').textContent=type==='offer'?'Veljavnost ponudbe':'Rok plačila';
  $('builderAdvances')?.closest('details')?.classList.toggle('hidden',type!=='invoice');
  const internal=type==='internal',preparation=$('documentPreparation'),mount=$(internal?'internalSettlementMount':'journalSettlementMount');
  if(mount&&preparation.parentNode!==mount)mount.append(preparation);
  $('settleSourcePanel').classList.toggle('panel',!internal);
  $('settleSourceHeading').classList.toggle('hidden',internal);
  $('builderAutomaticTitle').textContent=internal?'Obračun':'Postavke iz projektnih dnevnikov';
  document.querySelector('.document-modes').classList.toggle('hidden',type==='internal');
  window.HTSettlements?.configure?.(type);
  $('builderSourceTitle').textContent=type==='invoice'?'Račun iz obstoječega dokumenta':type==='credit'?'Priprava iz originalnega računa':'Podlaga za avansni račun';
  $('builderAdvanceField').classList.toggle('hidden',type!=='advance');
  $('builderSourceNote').textContent=type==='invoice'?'Za shranjeni obračun izberi »Iz obračuna«. Za izvedbo iz dnevnikov izberi projekt spodaj.':type==='credit'?'Prenesejo se postavke originalnega računa. Pred shranjevanjem popravi količine in opiši razlog dobropisa.':'Znesek avansa vnesi iz dejanske podlage; izbira dokumenta sama ne potrdi plačila.';
  options('builderSourceSelect',api.documents().filter(d=>type==='invoice'?['proforma','advance'].includes(d.type)&&! /^(osnutek|storn|preklic)/i.test(d.status||''):type==='credit'?d.type==='invoice'&&['Izdano','Poslano','Plačano','Zapadlo'].includes(d.status):['offer','proforma'].includes(d.type)).map(d=>({id:d.id,name:(d.no||'Osnutek')+' · '+(d.customer?.name||'')+' · '+(d.date||'')})),type==='invoice'?'Izberi predračun ali avansni račun':type==='credit'?'Izberi originalni račun':'Izberi ponudbo ali predračun');
  if(type==='advance'){
   if(doc.referenceDocId)$('builderSourceSelect').value=doc.referenceDocId;
   const paidInput=$('builderAdvancePaidDate');
   const persisted=!!(doc.id&&api.documents().some(d=>d.id===doc.id));
   const advanceContext=(persisted?'saved:':'draft:')+(doc.id||'');
   const percentInput=$('builderAdvancePercent');
   if(advanceContext!==advancePaidContext){
    if(paidInput){if(persisted) paidInput.value=doc.paidDate||''; else if(doc.paidDate) paidInput.value=doc.paidDate;}
    advanceAmountManual=persisted&&doc.advanceAmount!=null&&doc.advanceAmount!=='';
    if($('builderAdvanceAmount')) $('builderAdvanceAmount').value=doc.advanceAmount!=null&&doc.advanceAmount!==''?String(doc.advanceAmount):'';
    if(percentInput)percentInput.value=doc.advancePercent!=null&&doc.advancePercent!==''?String(doc.advancePercent):(persisted?'':String(sourceDoc()?.advancePercent||defaultAdvancePercent()));
   }
   advancePaidContext=advanceContext;
   updateAdvance();
  }else advancePaidContext='';
  options('builderAIProject',api.projects(),'Brez projekta');
  options('builderAIPerson',api.people().map(p=>({id:p.email,name:p.name})),'Brez izbrane osebe');$('builderAIPersonField').classList.toggle('hidden',type!=='internal');
  options('builderPersonSelect',api.people().map(p=>({id:p.email,name:p.name})),'Brez izbrane osebe');$('builderPersonSelect').value=doc.personEmail||'';$('builderPersonField').classList.toggle('hidden',type!=='internal');
  if(window.HTFinanceLegal&&['invoice','proforma','advance','credit'].includes(type)) window.HTFinanceLegal.schedule();
 }
 function resetEntry(){
  advancePaidContext='';
  advanceAmountManual=false;
  clearPlanReview();
  for(const id of ['builderPlanNote','builderPlanText','builderPlanPzi','builderPhotoText','builderPlanPhoto'])if($(id))$(id).value='';
  $('builderPlanSource').value='text';
  $('builderPlanSource').onchange?.();
  $('pziCreatePanel')?.replaceChildren();
  $('pziCreatePanel')?.classList.add('hidden');
  ['builderAdvanceAmount','builderAdvancePercent','builderAdvancePaidDate','builderSourceSelect'].forEach(id=>{if($(id))$(id).value='';});
  if($('builderAdvanceTax')) $('builderAdvanceTax').textContent='';
 }
 let pziList=[];
 let pendingPlan=null,planRevision=0;
 function clearPlanReview(){
  planRevision++;pendingPlan=null;
  $('builderPlanConflicts')?.classList.add('hidden');
  $('builderPlanChoices')?.replaceChildren();
  $('builderPlanBuild')?.classList.remove('hidden');
  if($('builderPlanProgress'))$('builderPlanProgress').textContent='';
 }
 function planRequest(){
  const source=$('builderPlanSource').value,pzi=source==='pzi';
  const text=$(pzi?'builderPlanNote':source==='photo'?'builderPhotoText':'builderPlanText').value.trim();
  const projectId=$('projectSelect').value,customerId=$('customerSelect').value;
  const objectId=$('docType').value==='proforma'&&$('agreementEnabled')?.checked?$('agreementObject').value:'';
  return {type:$('docType').value,date:$('docDate').value,...(pzi?{pziId:$('builderPlanPzi').value}:{}),
    ...(text?{text}:{}),...(projectId?{projectId}:{}),...(customerId?{customerId}:{}),...(objectId?{objectId}:{})};
 }
 function showPlanReview(input,conflicts){
  if(!api.director?.())throw Error('Razliko med popisom in zapiskom mora potrditi direktor.');
  const host=$('builderPlanChoices');
  host.replaceChildren();
  const choices={};
  pendingPlan={input,choices};
  $('builderPlanResolve').disabled=true;
  conflicts.forEach((row,index)=>{
   const group=document.createElement('fieldset'),legend=document.createElement('legend');
   legend.textContent=row.description||'Postavka '+(index+1);
   group.append(legend);
   function option(value,title,detail){
    const label=document.createElement('label'),radio=document.createElement('input');
    radio.type='radio';radio.name='plan-choice-'+index;radio.value=value;
    const text=document.createElement('span'),note=document.createElement('small');
    text.textContent=title;note.textContent=detail||'';text.append(note);
    label.append(radio,text);group.append(label);
    radio.onchange=()=>{
     choices[row.key]=value;
     $('builderPlanResolve').disabled=conflicts.some(c=>!Object.hasOwn(choices,c.key));
    };
   }
   const qty=(n,uom)=>[n??'Manjka količina',uom||row.uom].filter(Boolean).join(' ');
   option('pzi','PZI · '+qty(row.pziQty,row.pziUom),row.pziText);
   if(row.multiple){
    const hint=document.createElement('p');
    hint.textContent='Zapisek · '+qty(row.noteQty,row.noteUom)+' · '+row.noteText+'. Ujema se več vrstic popisa, zato samodejna zamenjava ni mogoča.';
    group.append(hint);
   }else option('note','Zapisek · '+qty(row.noteQty,row.noteUom),row.noteText);
   option('both','Ohrani obe postavki','Količini bosta v predračunu zapisani ločeno.');
   host.append(group);
  });
  $('builderPlanConflicts').classList.remove('hidden');
  $('builderPlanBuild').classList.add('hidden');
  $('builderPlanProgress').textContent='Postavke še niso prenesene v predračun.';
  host.querySelector('input')?.focus();
 }
 async function buildPlan(review=null){
  if(planRunning)return;
  const source=$('builderPlanSource').value,input=planRequest(),revision=planRevision;
  if(review && JSON.stringify(review.input)!==JSON.stringify(input)){
   clearPlanReview();return api.toast('Podlaga se je spremenila. Ponovno pripravi postavke.',true);
  }
  if(source==='pzi'){
   if(!input.pziId)return api.toast('Izberi PZI.',true);
   const pzi=pziList.find(p=>p.id===input.pziId);
   if(pzi?.projectId&&input.projectId&&pzi.projectId!==input.projectId)return api.toast('Izberi popis za izbrani projekt.',true);
   if(pzi?.projectId&&input.customerId&&![...$('projectSelect').options].some(o=>o.value===pzi.projectId))return api.toast('Projekt popisa ni povezan z izbrano stranko.',true);
  }else if(!input.text)return api.toast(source==='photo'?'Najprej preberi fotografijo in preveri besedilo.':'Vnesi spisek del.',true);
  const progress=$('builderPlanProgress');
  planRunning=true;$('builderPlanBuild').disabled=true;$('builderPlanResolve').disabled=true;
  progress.textContent='Pripravljam načrtovane postavke …';
  try{
   const body=review?{...input,choices:{...review.choices}}:input;
   const result=await api.fetchJSON('/finance/v5/document-plan',{method:'POST',body});
   if(revision!==planRevision||mode()!=='auto'||source!==$('builderPlanSource').value||JSON.stringify(input)!==JSON.stringify(planRequest()))return;
   if(result.conflicts?.length)return showPlanReview(input,result.conflicts);
   if(!result.items?.length)throw Error('Popis nima uporabnih postavk. Preveri besedilo in količine.');
   const items=result.items.map(i=>i.type==='section'?{...i,desc:i.description,name:i.description}:
    {...i,name:i.description,desc:i.description,description:i.detail||'',refKind:i.kind==='MATERIAL'?'material':'service',
      refId:i.refId||i.catalogId||'',discount:0,vat:null});
   if(api.apply({sourceJobIds:[],sourcePziId:input.pziId,optionalItems:result.optionalItems||[],preparationQuestions:result.questions||[],items,
    ...(result.projectId?{projectId:result.projectId}:{})})===false){progress.textContent='Ohranjene so obstoječe postavke.';return;}
   clearPlanReview();
   progress.textContent=(result.questions||[]).join(' ')||'Načrtovane postavke so pripravljene za pregled.';
   const advice=result.legalAdvisory;
   if(advice)progress.textContent+=' '+[advice.uncertainty,advice.excerpt,advice.source].filter(Boolean).join(' ');
  }catch(e){if(revision===planRevision){progress.textContent=e.message;api.toast(e.message,true);}}
  finally{
   planRunning=false;$('builderPlanBuild').disabled=false;
   if(review && pendingPlan===review)$('builderPlanResolve').disabled=false;
  }
 }
 window.HTDocumentWorkflow={
  render,mode,resetEntry,
  setPzi(rows){pziList=rows||[];options('builderPlanPzi',pziList.map(p=>({id:p.id,name:p.name||'PZI'})),'Izberi PZI / popis');},
  init(config){api=config;
   $('builderSourceSelect').addEventListener('input',()=>{
     if($('docType').value!=='advance')return;
     advanceAmountManual=false;
     $('builderAdvanceAmount').value='';
     $('builderAdvancePercent').value=sourceDoc()?.advancePercent||defaultAdvancePercent();
     updateAdvance();
   });
   $('builderAdvanceMode').addEventListener('input',updateAdvance);
   $('builderAdvanceAmount').addEventListener('input',()=>{advanceAmountManual=true;$('builderAdvancePercent').value='';updateAdvance();});
   $('builderAdvancePercent')?.addEventListener('input',()=>{advanceAmountManual=false;updateAdvance();});
   $('builderPlanSource').onchange=()=>{
    clearPlanReview();
    const source=$('builderPlanSource').value;
    $('builderPlanTextField').classList.toggle('hidden',source!=='text');
    $('builderPlanPziField').classList.toggle('hidden',source!=='pzi');
    $('builderPlanNoteField').classList.toggle('hidden',source!=='pzi'||!api.director?.());
    $('builderPlanPhotoField').classList.toggle('hidden',source!=='photo');
    $('pziCreateControls').classList.toggle('hidden',source!=='pzi');
   };
   $('pziAddBtn').onclick=()=>{
    const panel=$('pziCreatePanel');panel.classList.toggle('hidden');if(panel.classList.contains('hidden'))return;
    panel.innerHTML='<h3>Nov načrtovani popis</h3><div class="form-grid"><label class="field"><span>Naziv</span><input id="pziNewName"></label><label class="field"><span>Datum različice PZI</span><input id="pziVersionDate" type="date"><small>Če datum ni znan, bo treba cene pregledati ročno.</small></label><label class="field"><span>Projekt</span><select id="pziNewProject"></select></label><label class="field"><span>PDF z besedilom / TXT (do 5 MB)</span><input id="pziNewFile" type="file" accept=".pdf,.txt"></label></div><label class="field"><span>Načrtovani popis (preveri besedilo in količine)</span><textarea rows="7" id="pziNewText" placeholder="10 kos montaža vtičnic"></textarea></label><button type="button" class="btn" id="pziAnalyze">Pripravi postavke za pregled</button><div id="pziRows"></div><p id="pziStatus" role="status"></p><button type="button" id="pziSave" class="btn btn-primary hidden">Potrdi in shrani PZI</button>';
    const project=$('pziNewProject');project.add(new Option('Izberi projekt',''));api.projects().forEach(p=>project.add(new Option(p.name,p.id)));
    project.value=$('projectSelect').value;
    let rows=[];const status=t=>$('pziStatus').textContent=t;
    $('pziNewFile').onchange=async()=>{const file=$('pziNewFile').files[0];if(!file)return;if(file.size>5*1024*1024)return status('Največ 5 MB.');const rev=generation,fd=new FormData();fd.append('file',file);status('Lokalno berem popis …');try{const result=await api.fetchJSON('/finance/v5/pzi/read',{method:'POST',body:fd});if(rev!==generation||!$('pziNewText'))return;$('pziNewText').value=result.text||'';$('pziNewText').dispatchEvent(new Event('input'));if(!$('pziNewName').value)$('pziNewName').value=file.name.replace(/\.[^.]+$/,'');status('Vir · '+file.name+' · Preveri besedilo. Tehnične risbe zahtevajo ročni pregled.');}catch(e){status(e.message);}};
    $('pziNewText').oninput=()=>{$('pziSave').classList.add('hidden');rows=[];$('pziRows').replaceChildren();};
    $('pziAnalyze').onclick=async()=>{const b=$('pziAnalyze');b.disabled=true;const rev=generation,value=$('pziNewText').value;try{const result=await api.fetchJSON('/finance/v5/document-plan',{method:'POST',body:{type:'proforma',text:value}});if(rev!==generation||value!==$('pziNewText').value)return;let section='';rows=[];for(const r of result.items){if(r.type==='section')section=r.name||r.description||'';else rows.push({...r,section:r.section||section});}const host=$('pziRows');host.innerHTML='<div class="table-wrap"><table class="data-table"><thead><tr><th>Opis</th><th>Količina</th><th>Enota</th><th>Cena brez DDV</th><th></th></tr></thead><tbody></tbody></table></div>';const tbody=host.querySelector('tbody');rows.forEach((row,index)=>{const tr=document.createElement('tr');tr.innerHTML='<td><label>Sklop<input data-field="section" aria-label="Sklop"></label><input data-field="description" aria-label="Opis"><label><input type="checkbox" data-field="includesInstallation"> Cena vključuje dobavo in montažo</label></td><td><input data-field="qty" type="number" step="0.001" min="0"></td><td><input data-field="uom"></td><td><input data-field="price" type="number" step="0.01" min="0"></td><td><button type="button" class="icon-btn" aria-label="Odstrani">×</button></td>';const note=document.createElement('small');note.textContent='Vir · '+(row.sourceText||row.description||'');tr.firstElementChild.append(note);tr.querySelectorAll('input').forEach(el=>{if(el.type==='checkbox'){el.checked=row.includesInstallation===true;el.onchange=()=>row.includesInstallation=el.checked;return;}el.value=row[el.dataset.field]??'';el.oninput=()=>row[el.dataset.field]=el.type==='number'?(el.value===''?null:Number(el.value)):el.value;});tr.querySelector('button').onclick=()=>{row.skip=true;tr.remove();};tbody.append(tr);});$('pziSave').classList.toggle('hidden',!rows.length);status((result.questions||[]).join(' ')||'Preveri vsako načrtovano postavko.');}catch(e){status(e.message);}finally{b.disabled=false;}};
    $('pziSave').onclick=async()=>{const b=$('pziSave'),name=$('pziNewName').value.trim(),projectId=project.value,items=rows.filter(r=>!r.skip);if(!name||!projectId||!items.length||items.some(r=>!String(r.description||'').trim()||!(r.qty>0)))return status('Izberi projekt, naziv in potrdi vse količine.');b.disabled=true;try{const row=await api.fetchJSON('/finance/v5/pzi',{method:'POST',body:{name,projectId,date:$('pziVersionDate').value,items,confirmed:true}});window.HTDocumentWorkflow.setPzi([...pziList,row]);$('builderPlanPzi').value=row.id;panel.classList.add('hidden');api.toast('PZI shranjen. Izberi Pripravi postavke iz popisa.');}catch(e){status(e.message);}finally{b.disabled=false;}};
   };
   $('builderPlanPhoto').onchange=()=>{$('builderPhotoText').value='';$('builderPhotoStatus').textContent='';};
   $('builderPhotoRead').onclick=async()=>{
    const file=$('builderPlanPhoto').files[0],revision=generation;
    if(!file||file.size>10*1024*1024)return api.toast('Izberi fotografijo do 10 MB.',true);
    const fd=new FormData();fd.append('photo',file);
    $('builderPhotoRead').disabled=true;$('builderPhotoStatus').textContent='Lokalno prepoznavam besedilo …';
    try{const result=await api.fetchJSON('/finance/v5/document-photo',{method:'POST',body:fd});
     if(revision!==generation||$('builderPlanSource').value!=='photo'||$('builderPlanPhoto').files[0]!==file)return;
     $('builderPhotoText').value=result.text||'';$('builderPhotoStatus').textContent='Preveri prepoznane opise in količine, nato pripravi postavke.';
    }catch(e){$('builderPhotoStatus').textContent=e.message;api.toast(e.message,true);}finally{$('builderPhotoRead').disabled=false;}
   };
   $('builderPlanBuild').onclick=()=>buildPlan();
   $('builderPlanResolve').onclick=()=>{if(pendingPlan)return buildPlan(pendingPlan);};
   $('builderPlanCancel').onclick=()=>{clearPlanReview();$('builderPlanBuild').focus();};
   for(const id of ['builderPlanNote','builderPlanPzi','builderPlanText','builderPhotoText','projectSelect','customerSelect',
     'agreementEnabled','agreementObject','agreementKind','agreementPrevious','docDate'])$(id)?.addEventListener('input',clearPlanReview);
   document.querySelectorAll('[name="documentMode"]').forEach(r=>r.onchange=()=>{api.setMode(mode());});
   $('builderUseSource').onclick=()=>{try{
    const type=$('docType').value,source=api.documents().find(d=>d.id===$('builderSourceSelect').value);
    if(!source)throw new Error('Izberi izvorni dokument.');
    if(type==='invoice'){api.chain(source.id);return;}
    let items,advanceFields={};
    if(type==='credit')items=(source.items||[]).filter(i=>!i.advanceDeduction).map(i=>({...i,id:crypto.randomUUID()}));
    else if(type==='advance'){
     const advanceAmountMode=$('builderAdvanceMode').value,paidDate=$('builderAdvancePaidDate').value,percentRaw=String($('builderAdvancePercent')?.value||'').trim();
     if(!paidDate||paidDate>ljubljanaToday())throw new Error('Vnesi dejanski datum prejetega plačila (ne v prihodnosti).');
     let advancePercent='';
     if(percentRaw){advancePercent=HTFinanceCalc.validAdvancePercent(percentRaw);if(!(Number($('builderAdvanceAmount').value)>0)){const totals=HTFinanceCalc.documentTotals(source.items||[]);const base=advanceAmountMode==='net'?totals.net:totals.gross;$('builderAdvanceAmount').value=HTFinanceCalc.advanceShare(base,advancePercent).toFixed(2);}}
     const amount=Number($('builderAdvanceAmount').value);
     items=HTFinanceCalc.advanceItems(source,amount,advanceAmountMode,advancePrevious(source));
     advanceFields={advanceAmount:amount,advanceAmountMode,advancePercent,paidDate,serviceDate:'',dueDate:'',vatMode:source.vatMode||'standard',taxProfile:source.taxProfile||{},propertyAddress:source.propertyAddress||'',vatConfirmed:true};
    }else throw new Error('Ponovno izberi vrsto dokumenta.');
     api.apply({items,customer:source.customer,projectId:source.projectId,referenceDocId:source.id,...advanceFields,notes:type==='credit'?'Razlog dobropisa: ':'',...(type==='advance'?offerLink(source):{sourceKey:undefined})});
   }catch(e){api.toast(e.message,true);}};
   $('builderAnalyzeFiles').onclick=async()=>{api.toast('Priprava iz datotek z AI ni na voljo.',true);return;
    if(running)return;
    const type=$('docType').value,files=[...$('builderFiles').files],notes=$('builderAINotes').value;
    if(!files.length&&!notes.trim())return api.toast('Dodaj PDF, sliko ali navodila.',true);
    if(files.length>5||files.some(f=>f.size>25*1024*1024)||files.reduce((s,f)=>s+f.size,0)>50*1024*1024)return api.toast('Največ 5 datotek, 25 MB na datoteko in 50 MB skupaj.',true);
    const revision=generation,snapshot=signature(),fd=new FormData();fd.append('type',type);fd.append('notes',notes);fd.append('projectId',$('builderAIProject').value);if(type==='internal')fd.append('person',$('builderAIPerson').value);files.forEach(f=>fd.append('files',f));
    running=true;$('builderAnalyzeFiles').disabled=true;$('builderAIProgress').textContent='Prepoznavam priloge in pripravljam postavke …';$('builderAIQuestions').textContent='';
    try{
     const result=await api.fetchJSON('/finance/v5/document-prepare',{method:'POST',body:fd});
     if(revision!==generation||snapshot!==signature()||mode()!=='ai'){$('builderAIProgress').textContent='Izbira se je med pripravo spremenila. Ponovi pripravo za trenutni dokument.';return;}
     $('builderAIQuestions').textContent=(result.questions||[]).join('\n');
     if(result.items.length)api.apply({preparationQuestions:result.questions||[],items:result.items.map(i=>({...i,desc:i.description,refKind:i.kind==='MATERIAL'?'material':'service',discount:0,vat:null})),projectId:$('builderAIProject').value,personEmail:type==='internal'?$('builderAIPerson').value:''});
     $('builderAIProgress').textContent='Predlog je pripravljen. Preveri postavke, dopolni manjkajoče podatke in odgovore na vprašanja.';
    }catch(e){$('builderAIProgress').textContent=e.message;api.toast(e.message,true);}finally{running=false;$('builderAnalyzeFiles').disabled=false;}
   };
  }
 };
})();
