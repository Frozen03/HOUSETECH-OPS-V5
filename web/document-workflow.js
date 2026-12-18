(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const definitions={
  offer:['Ponudba','Pripravi predlagana dela, material in cene za stranko. Samodejna priprava uporabi spisek načrtovanih del ali PZI.'],
  proforma:['Predračun','Pripravi postavke in znesek pred plačilom. Uporabi spisek načrtovanih del, PZI, ročni vnos ali priloge.'],
  invoice:['Račun','Izberi izvedena dela in porabljeni material iz projekta ali vnesi postavke. Pred izdajo preveri prejemnika in datum storitve.'],
  advance:['Avansni račun','Izberi podlago in vnesi znesek avansa ali pripravi postavke ročno oziroma iz prilog.'],
  credit:['Dobropis','Izberi originalni račun in pripravi postavke za dobropis. Ročno ali z AI lahko dopolniš obseg in razlog popravka.'],
  internal:['Obračun','Pripravi obračun projekta ali ljudi za izbrano obdobje. Na voljo sta tudi ročni vnos in priprava iz prilog.']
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
 function updateAdvance(){const source=sourceDoc();$('builderAdvanceAmountLabel').textContent='Znesek avansa '+($('builderAdvanceMode').value==='gross'?'z DDV':'brez DDV')+' (€)';const percentRaw=String($('builderAdvancePercent')?.value||'').trim();if(percentRaw){try{HTFinanceCalc.validAdvancePercent(percentRaw);}catch(e){$('builderAdvanceTax').textContent=e.message;return;}if(source&&!advanceAmountManual){try{const totals=HTFinanceCalc.documentTotals(source.items||[]);const base=$('builderAdvanceMode').value==='net'?totals.net:totals.gross;$('builderAdvanceAmount').value=HTFinanceCalc.advanceShare(base,percentRaw).toFixed(2);}catch(e){$('builderAdvanceTax').textContent=e.message;return;}}}const rows=(source?.items||[]).filter(i=>i.type!=='section');const rates=[...new Set(rows.map(i=>i.tax?.mode==='reverse'||i.reverseCharge?'76.a ('+(i.tax?.underlyingRate??i.underlyingRate)+' %)':i.vat==null?'nepotrjeno':i.vat+' %'))];let msg=source?'DDV iz podlage: '+rates.join(', ')+' (samodejno)':'Izberi predračun ali ponudbo.';if(source&&Number($('builderAdvanceAmount').value)>0){try{const items=HTFinanceCalc.advanceItems(source,Number($('builderAdvanceAmount').value),$('builderAdvanceMode').value,advancePrevious(source));const t=HTFinanceCalc.issuedDocumentTotals(items);msg+=' · Osnova '+t.net.toFixed(2)+' € · DDV '+t.vat.toFixed(2)+' € · Skupaj '+t.gross.toFixed(2)+' €';}catch(e){msg+=' · '+e.message;}}$('builderAdvanceTax').textContent=msg;}

 const mode=()=>document.querySelector('[name="documentMode"]:checked')?.value||'manual';
 function options(id,rows,first){const select=$(id),previous=select.value;select.innerHTML=`<option value="">${esc(first)}</option>`+rows.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');select.value=previous;}
 function signature(){return JSON.stringify({type:$('docType').value,notes:$('builderAINotes').value,project:$('builderAIProject').value,person:$('builderAIPerson').value,files:[...$('builderFiles').files].map(f=>[f.name,f.size,f.lastModified])});}
 function render(doc){
  if(!api)return;
  currentDoc=doc;
  const type=doc.type||'',definition=definitions[type];
  if(type!==lastType){generation++;lastType=type;$('builderAIQuestions').textContent='';$('builderAIProgress').textContent='';}
  $('builderStep2')?.classList.toggle('hidden',!definition);if(!definition||!$('builderStep2'))return;
  const selected=doc.preparationMode==='auto'?'auto':'manual';
  document.querySelectorAll('[name="documentMode"]').forEach(r=>r.checked=r.value===selected);
  $('builderPreparationQuestions').textContent=(doc.preparationQuestions||[]).join(' ');$('preparationTitle').textContent=definition[0];$('preparationHelp').textContent=definition[1];
  const sourceBased=['credit','advance','invoice'].includes(type),planned=['offer','proforma'].includes(type);
  $('documentPreparation').classList.toggle('hidden',type!=='internal'&&(selected!=='auto'||(sourceBased&&type!=='invoice')||planned));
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
  $('builderAutomaticTitle').textContent=type==='internal'?'Obračun iz projektov ali ljudi':'Postavke iz projektnih dnevnikov';
  $('builderSettlementHistory').classList.toggle('hidden',type!=='internal');
  ['settleSave','settleExcel','settlePdf'].forEach(id=>$(id).classList.toggle('hidden',type!=='internal'));
  window.HTSettlements?.configure?.(type);
  $('builderSourceTitle').textContent=type==='invoice'?'Račun iz obstoječega dokumenta':type==='credit'?'Priprava iz originalnega računa':'Podlaga za avansni račun';
  $('builderAdvanceField').classList.toggle('hidden',type!=='advance');
  $('builderSourceNote').textContent=type==='invoice'?'Izberi predračun, plačani avans ali obračun. Lahko uporabiš tudi projektne dnevnike spodaj.':type==='credit'?'Prenesejo se postavke originalnega računa. Pred shranjevanjem popravi količine in opiši razlog dobropisa.':'Znesek avansa vnesi iz dejanske podlage; izbira dokumenta sama ne potrdi plačila.';
  options('builderSourceSelect',api.documents().filter(d=>type==='invoice'?['proforma','advance','internal'].includes(d.type)&&! /^(osnutek|storn|preklic)/i.test(d.status||''):type==='credit'?d.type==='invoice'&&['Izdano','Poslano','Plačano','Zapadlo'].includes(d.status):['offer','proforma'].includes(d.type)).map(d=>({id:d.id,name:(d.no||'Osnutek')+' · '+(d.customer?.name||'')+' · '+(d.date||'')})),type==='invoice'?'Izberi predračun, avansni račun ali obračun':type==='credit'?'Izberi originalni račun':'Izberi ponudbo ali predračun');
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
    if(percentInput) percentInput.value=doc.advancePercent!=null&&doc.advancePercent!==''?String(doc.advancePercent):(persisted?'':defaultAdvancePercent());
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
  ['builderAdvanceAmount','builderAdvancePercent','builderAdvancePaidDate','builderSourceSelect'].forEach(id=>{if($(id))$(id).value='';});
  if($('builderAdvanceTax')) $('builderAdvanceTax').textContent='';
 }
 window.HTDocumentWorkflow={
  render,mode,resetEntry,
  setPzi(rows){options('builderPlanPzi',rows.map(p=>({id:p.id,name:p.name||'PZI'})),'Izberi PZI / popis');},
  init(config){api=config;
   ['builderSourceSelect','builderAdvanceMode'].forEach(id=>$(id).addEventListener('input',updateAdvance));
   $('builderAdvanceAmount').addEventListener('input',()=>{advanceAmountManual=true;updateAdvance();});
   $('builderAdvancePercent')?.addEventListener('input',()=>{advanceAmountManual=false;updateAdvance();});
   $('builderPlanSource').onchange=()=>{const source=$('builderPlanSource').value;$('builderPlanTextField').classList.toggle('hidden',source!=='text');$('builderPlanPziField').classList.toggle('hidden',source!=='pzi');$('builderPlanPhotoField').classList.toggle('hidden',source!=='photo');};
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
   $('builderPlanBuild').onclick=async()=>{
    if(planRunning)return;const type=$('docType').value,revision=generation,source=$('builderPlanSource').value,pzi=source==='pzi',textField=source==='photo'?'builderPhotoText':'builderPlanText',text=$(textField).value,pziId=$('builderPlanPzi').value;
    if(pzi&&!pziId)return api.toast('Izberi PZI.',true);
    if(!pzi&&!text.trim())return api.toast(source==='photo'?'Najprej preberi fotografijo in preveri besedilo.':'Vnesi spisek del.',true);
    planRunning=true;$('builderPlanBuild').disabled=true;$('builderPlanProgress').textContent='Pripravljam načrtovane postavke …';
    try{const result=await api.fetchJSON('/finance/v5/document-plan',{method:'POST',body:{type,...pzi?{pziId}:{text}}});
     if(revision!==generation||mode()!=='auto'||source!==$('builderPlanSource').value||(pzi?pziId!==$('builderPlanPzi').value:text!==$(textField).value))return;
     api.apply({preparationQuestions:result.questions||[],items:result.items.map(i=>i.type==='section'?{...i,desc:i.description,name:i.description}:{...i,desc:i.description,refKind:i.kind==='MATERIAL'?'material':'service',refId:i.refId||i.catalogId||'',discount:0,vat:null}),...result.projectId?{projectId:result.projectId}:{}});$('builderPlanProgress').textContent=(result.questions||[]).join(' ')||'Načrtovane postavke so pripravljene za pregled.';
    }catch(e){$('builderPlanProgress').textContent=e.message;api.toast(e.message,true);}finally{planRunning=false;$('builderPlanBuild').disabled=false;}
   };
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
