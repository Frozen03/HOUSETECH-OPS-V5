(function(root){
 const TIPS={
  reverse76a:'76.a člen ZDDV-1 je obrnjena davčna obveznost. Velja za gradbene in inštalacijske storitve (SKD F) med dvema rednima slovenskima zavezancema za DDV. Na računu je DDV 0 %, prejemnik pa DDV obračuna sam. Ne velja za atipičnega zavezanca s statusom P in ne za golo dobavo blaga brez montaže.',
  housing95:'Nižja stopnja 9,5 % velja za stanovanjsko gradnjo ali obnovo, namenjeno stalnemu bivanju: stanovanje do 120 m² ali hiša do 250 m². Račun mora biti izdan neposredno investitorju, ne podizvajalcu. Pri obnovi, ki to mejo preseže, delež materiala ne sme preseči 50 % vrednosti brez DDV.',
  supplyConstruction:'Gradbena in elektroinštalacijska dela, vključno z materialom, ki se vgradi. Med dvema rednima SI zavezancema preveri 76.a člen: na računu je DDV 0 %, obračuna ga prejemnik. Sicer velja 22 %, ali 9,5 %, če so potrjeni stanovanjski pogoji.',
  supplyGoods:'Samostojna prodaja materiala in opreme brez montaže. Obračuna se 22 % DDV. Ne sproži 76.a člena in ne stanovanjske stopnje 9,5 %.',
  supplyService:'Druge storitve, ki niso gradbena ali inštalacijska dela. Praviloma se obračuna 22 % DDV. 76.a člen se ne uporabi.',
  taxCategory:'Material brez montaže je blago in ima 22 %. Druga storitev ima praviloma 22 % in ne uporabi 76.a člena. Gradbena ali inštalacijska dobava med dvema rednima SI zavezancema preveri 76.a člen, sicer 22 %. Stanovanjska izvedba ima 9,5 %, ko so potrjeni pogoji površine, investitorja in pri obnovi deleža materiala.',
  itemVat:'22 % je splošna stopnja za blago, opremo in storitve. 9,5 % je nižja stopnja za potrjeno stanovanjsko gradnjo ali obnovo. 5 % velja za knjige in tisk ter ni uporabna za elektroinštalacije. 0 % je dovoljen samo z izbrano pravno podlago, na primer po 76.a členu.',
  vatMode:'Po postavkah vsaka vrstica dobi svojo vrsto dobave. Standardni DDV obračuna davek na računu, praviloma 22 %. Reverse charge je 76.a člen: DDV na računu je 0 %, obračuna ga prejemnik. 0 % in oprostitev zahtevata izbrano pravno podlago.',
  issuerStatus:'Redni SI zavezanec sme obračunati DDV in pri gradbenih delih drugemu rednemu SI zavezancu uporabiti 76.a člen. Dokler status ni potrjen, gradbene postavke ostanejo v pregledu.',
  recipientStatus:'Redni SI zavezanec je redno identificiran za DDV v Sloveniji; pri gradbenih delih med dvema takima zavezancema se lahko uporabi 76.a člen. Atipični zavezanec (status P ali O) v 76.a člen ne spada. Potrošnik oziroma nezavezanec dobi DDV na računu. Nepreverjen status ustavi gradbene in inštalacijske postavke, dokler register ni preverjen. Tujina je za izdajo blokirana, dokler ni posebej potrjen kraj obdavčitve.',
  taxManual:'Potrdiš, da si pri postavkah, kjer program ne more sam odločiti, ročno preveril stopnjo in pravno podlago. Brez te potrditve taka postavka ni pripravljena za izdajo.',
  advances:'Izbrani plačani avansi se odštejejo od končnega računa. Program jih ne izbere sam. Avans se izda ob prejemu plačila in prevzame davčno obravnavo podlage.',
  advancePaid:'Datum, ko je plačilo dejansko prejeto. Obveznost obračuna DDV pri avansu nastane ta dan, od prejetega zneska. Datum ne sme biti pozneje kot datum izdaje.',
  businessType:'Splošno pusti običajen DDV. Gradbena ali elektro dela pri dveh rednih SI zavezancih predlagajo 76.a člen. Dobava blaga ostane pri 22 % in ne vklopi 76.a člena.',
  defaultVat:'Privzeta stopnja za nove postavke. 22 % je splošna stopnja. 9,5 % uporabi samo pri potrjeni stanovanjski gradnji ali obnovi. 0 % samo z izbrano pravno podlago.',
  worklistMaterial:'Na popis doda drobni montažni material kot ločeno postavko. Ceno in DDV preveri pred izdajo.',
  worklistTravel:'Na popis doda prevoz in prihod. Količino, ceno in DDV preveri pred izdajo.',
  settleAi:'Potrdiš, da si pregledal predlog razčlenitve del. Brez te potrditve predlog ni dokončen vnos.',
  catalogConfirm:'Potrdiš, da si preveril izbrane postavke in cene, preden se objavijo v cenik.',
  recipeConfirm:'Potrdiš sestavo materiala in dela. Program uporablja samo potrjene sestave.',
  materialConfirm:'Potrdiš, da si preveril izbrane artikle, enote, zalogo in cene. Združitev se izvede šele po tej potrditvi.',
  confirmSuggestions:'Hkrati potrdi vse odprte predloge na računu. Pred potrditvijo preveri cene in DDV.',
  importAi:'Stolpci v datoteki se prepoznajo samodejno. Stranke se zapišejo šele, ko pregled potrdiš.',
  country:'Za slovenski DDV in 76.a člen mora biti država SI. Druga država zahteva poseben pregled kraja obdavčitve in je za izdajo blokirana.',
  paymentTerm:'Rok plačila se izračuna iz datuma dokumenta in števila dni. Ročni datum na dokumentu ostane, dokler ne spremeniš števila dni. Datum ne sme biti pred datumom izdaje.',
  advancePercent:'Odstotek avansa je večji od 0 in največ 100. Znesek v evrih lahko vpišeš tudi neposredno. Ne sme preseči preostale vrednosti ponudbe ali predračuna.'
 };
 const TARGETS=[
  ['#builderReverse','reverse76a'],
  ['#builderHousing','housing95'],
  ['input[name="builderSupplyType"][value="construction"]','supplyConstruction'],
  ['input[name="builderSupplyType"][value="goods"]','supplyGoods'],
  ['input[name="builderSupplyType"][value="service"]','supplyService'],
  ['#itemTaxCategory','taxCategory'],
  ['#itemVat','itemVat'],
  ['#vatMode','vatMode'],
  ['#builderIssuer','issuerStatus'],
  ['#setIssuerStatus','issuerStatus'],
  ['#builderRecipient','recipientStatus'],
  ['#mVatStatus','recipientStatus'],
  ['#builderTaxManual','taxManual'],
  ['#builderApplyAdvances','advances'],
  ['#builderAdvances','advances'],
  ['#advancePaidDate','advancePaid'],
  ['#builderAdvancePaidDate','advancePaid'],
  ['#setVatBusinessType','businessType'],
  ['#setDefaultVat','defaultVat'],
  ['#setWorklistMaterial','worklistMaterial'],
  ['#setWorklistTravel','worklistTravel'],
  ['#settleAIConfirmed','settleAi'],
  ['#v5CatalogConfirmed','catalogConfirm'],
  ['#v5RecipeConfirmed','recipeConfirm'],
  ['#v5MaterialConfirmed','materialConfirm'],
  ['#confirmAllSuggestions','confirmSuggestions'],
  ['#customerImportAI','importAi'],
  ['#builderCountry','country'],
  ['#paymentDays','paymentTerm'],
  ['#setPaymentDays','paymentTerm'],
  ['#dueDate','paymentTerm'],
  ['#builderAdvancePercent','advancePercent'],
  ['#advancePercent','advancePercent'],
  ['#setAdvancePercent','advancePercent']
 ];
 function handleBadgeEvent(event, checkbox){
  if(event){
   if(typeof event.preventDefault==='function') event.preventDefault();
   if(typeof event.stopPropagation==='function') event.stopPropagation();
  }
  return !checkbox || checkbox.checked===false || checkbox.checked===true ? (checkbox?checkbox.checked:false) : false;
 }
 function placeBox(anchor, size, viewport){
  const margin=8, gap=6;
  let left=anchor.left, top=anchor.bottom+gap;
  if(left+size.width>viewport.width-margin) left=viewport.width-size.width-margin;
  if(left<margin) left=margin;
  if(top+size.height>viewport.height-margin) top=anchor.top-size.height-gap;
  if(top<margin) top=margin;
  return {left, top};
 }
 const api={TIPS, TARGETS, handleBadgeEvent, placeBox};
 let pinned=null, hideTimer=0;
 function tipNode(){
  let el=document.getElementById('financeTip');
  if(el) return el;
  el=document.createElement('div');
  el.id='financeTip';
  el.className='tip-popover';
  el.setAttribute('role','tooltip');
  el.setAttribute('popover','manual');
  el.hidden=true;
  document.body.appendChild(el);
  return el;
 }
 function place(anchor){
  const el=tipNode();
  const rect=anchor.getBoundingClientRect();
  const box=placeBox(rect, {width:el.offsetWidth||320, height:el.offsetHeight||80}, {width:window.innerWidth, height:window.innerHeight});
  el.style.left=box.left+'px';
  el.style.top=box.top+'px';
 }
 function openTip(anchor, text, pin){
  const el=tipNode();
  el.textContent=text;
  el.hidden=false;
  if(typeof el.showPopover==='function'){try{if(!el.matches(':popover-open')) el.showPopover();}catch(e){}}
  anchor.setAttribute('aria-describedby','financeTip');
  place(anchor);
  if(pin) pinned=anchor;
 }
 function closeTip(force){
  if(pinned && !force) return;
  const el=document.getElementById('financeTip');
  if(!el) return;
  if(typeof el.hidePopover==='function'){try{if(el.matches(':popover-open')) el.hidePopover();}catch(e){}}
  el.hidden=true;
  pinned=null;
 }
 function hostFor(control){
  const line=control.closest('.check-line');
  if(line) return line;
  const label=control.closest('label');
  if(label){
   const caption=[...label.children].find(child=>child.tagName==='SPAN' && !child.querySelector('input,select,textarea,button'));
   if(caption) return caption;
   return label;
  }
  const span=document.createElement('span');
  span.className='tip-host';
  control.replaceWith(span);
  span.appendChild(control);
  return span;
 }
 function enhance(control, key){
  if(!control || control.dataset.tipReady==='1') return;
  const text=TIPS[key];
  if(!text) return;
  const host=hostFor(control);
  control.dataset.tipReady='1';
  host.classList.add('tip-host');
  const badge=document.createElement('button');
  badge.type='button';
  badge.className='tip-badge';
  badge.textContent='i';
  badge.setAttribute('aria-label','Pojasnilo');
  badge.setAttribute('aria-expanded','false');
  badge.setAttribute('aria-describedby','financeTip');
  const anchor=()=>badge;
  const show=pin=>openTip(anchor(), text, pin);
  const armHide=()=>{clearTimeout(hideTimer); hideTimer=setTimeout(()=>{if(pinned!==host) closeTip(false);}, 280);};
  badge.addEventListener('mousedown', event=>handleBadgeEvent(event));
  badge.addEventListener('pointerdown', event=>{if(event && typeof event.stopPropagation==='function') event.stopPropagation();});
  badge.addEventListener('click', event=>{
   handleBadgeEvent(event);
   const open=pinned===host && document.getElementById('financeTip') && !document.getElementById('financeTip').hidden;
   if(open){closeTip(true); badge.setAttribute('aria-expanded','false');}
   else{show(true); badge.setAttribute('aria-expanded','true');}
  });
  host.addEventListener('mouseenter', ()=>show(false));
  host.addEventListener('mouseleave', armHide);
  control.addEventListener('mouseenter', ()=>show(false));
  control.addEventListener('mouseleave', armHide);
  host.addEventListener('focusin', ()=>show(false));
  host.addEventListener('focusout', event=>{
   if(event.relatedTarget && host.contains(event.relatedTarget)) return;
   armHide();
  });
  control.addEventListener('focus', ()=>show(false));
  control.addEventListener('blur', armHide);
  host.appendChild(badge);
 }
 function mount(scope){
  const rootEl=scope && scope.querySelectorAll ? scope : document;
  TARGETS.forEach(([selector, key])=>rootEl.querySelectorAll(selector).forEach(control=>enhance(control, key)));
 }
 api.mount=mount;
 api.enhance=enhance;
 root.HTFinanceTips=api;
 if(typeof module==='object' && module.exports) module.exports=api;
 if(typeof document!=='undefined' && document.addEventListener){
  const start=()=>mount(document);
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  document.addEventListener('click', event=>{
   if(!pinned) return;
   if(event.target && event.target.closest && event.target.closest('.tip-host, #financeTip')) return;
   closeTip(true);
  });
  window.addEventListener('resize', ()=>{const el=document.getElementById('financeTip'); if(el && !el.hidden && pinned) place(pinned.querySelector('.tip-badge')||pinned);});
  window.addEventListener('keydown', event=>{if(event.key==='Escape') closeTip(true);});
 }
})(typeof window!=='undefined'?window:globalThis);
