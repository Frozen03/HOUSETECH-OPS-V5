(function(){
  let review=null,saving=false,waiters=[];
  const el=id=>document.getElementById(id),escape=value=>escapeHtml(String(value??''));
  function render(){
    el('journalReviewSummary').textContent=`Predlog: ${review.recordsBefore} → ${review.recordsAfter} dnevnikov; ${review.hoursBefore} → ${review.hoursAfter} ur. Povzetek velja ob uporabi vseh predlaganih popravkov.`;
    el('journalReviewActions').innerHTML=review.actions.map(action=>`<article class="journal-review-item"><h3>${action.kind==='merge'?'Združitev dnevnikov':action.kind==='date'?'Dopolnitev datuma':'Popravek oblike zapisa'}</h3><p>${escape(action.description)}</p>${action.employee?`<p><strong>${escape(action.employee)}</strong> · ${escape(projectName(action.projectId)||action.projectId)} · ${escape(action.date)}</p>`:''}${action.kind==='merge'?`<p>${action.sourceIds.length} vnosov → 1 dnevnik · ${escape(action.hoursBefore)} → ${escape(action.hoursAfter)} h</p>`:''}${action.entries?.length?`<details class="journal-review-preview"><summary>Vsebina združitve</summary>${action.entries.map(entry=>`<section><strong>${escape(entry.objectName)}</strong><p>${escape(entry.timeFrom)}–${escape(entry.timeTo)}</p><p>${escape(entry.activity)}</p>${entry.materials.length?`<p>Material: ${entry.materials.map(m=>escape(m.name)+' · '+escape(m.qty)+' '+escape(m.uom)).join(', ')}</p>`:''}</section>`).join('')}</details>`:''}${action.sourceIds?.length?`<small>ID: ${action.sourceIds.map(escape).join(', ')}</small>`:''}</article>`).join('')||'<p>Ni predlaganih samodejnih popravkov.</p>';
    el('journalReviewWarnings').innerHTML=review.warnings.map(w=>`<article class="journal-review-item"><h3>Ročni pregled</h3><p>${escape(w.reason)}</p><p>${escape(w.employee)} ${escape(projectName(w.projectId)||w.projectId)} ${escape(w.date)}</p>${w.ids?.length?`<small>ID: ${w.ids.map(escape).join(', ')}</small>`:''}</article>`).join('');
    el('journalReviewWarningsTitle').hidden=!review.warnings.length;
    el('journalReviewAcknowledge').checked=false;
    el('journalReviewApply').hidden=!review.actions.length;
    el('journalReviewError').hidden=true;
  }
  async function load(){review=await fetchJSON('/journal-review');if(review)render();return review;}
  window.showDeployJournalReview=async function(){
    if(!me?.journalReviewPending||!isOwnerOrCeo())return;
    try{
      if(!await load()){el('journalReviewBanner').classList.add('hidden');return;}
      const dialog=el('journalReviewDialog');if(!dialog.open)dialog.showModal();
      return await new Promise(resolve=>waiters.push(resolve));
    }catch(error){toast('Pregled dnevnikov ni na voljo: '+error.message,true);}
  };
  window.closeDeployJournalReview=function(){if(!saving)el('journalReviewDialog').close();};
  async function confirmReview(apply){
    if(saving||!review)return;
    if((review.warnings.length||!apply)&&!el('journalReviewAcknowledge').checked){el('journalReviewError').textContent='Potrdi, da si predloge in nejasne primere ročno pregledal.';el('journalReviewError').hidden=false;return;}
    if(!confirm(apply?'Uporabim prikazane popravke dnevnikov? Pred spremembo se ustvari varnostna kopija.':'Potrdim pregled in ohranim vse dnevnike nespremenjene?'))return;
    saving=true;el('journalReviewDialog').querySelectorAll('button').forEach(button=>button.disabled=true);
    try{
      await fetchJSON('/journal-review/confirm',{method:'POST',body:{id:review.id,fingerprint:review.fingerprint,apply,acknowledgeWarnings:el('journalReviewAcknowledge').checked}});
      me.journalReviewPending=false;localStorage.setItem('me',JSON.stringify(me));el('journalReviewBanner').classList.add('hidden');el('journalReviewDialog').close();
      toast(apply?'Potrjeni popravki dnevnikov so shranjeni.':'Pregled je potrjen. Dnevniki ostajajo nespremenjeni.');
      if(!document.getElementById('tab-journals').classList.contains('hidden'))renderJournals();
      refreshAuthKpis();
    }catch(error){
      try{await load();}catch{}
      el('journalReviewError').textContent=error.message;el('journalReviewError').hidden=false;
    }finally{saving=false;el('journalReviewDialog').querySelectorAll('button').forEach(button=>button.disabled=false);}
  }
  document.addEventListener('DOMContentLoaded',()=>{
    el('journalReviewDialog').addEventListener('cancel',event=>{if(saving)event.preventDefault();});
    el('journalReviewDialog').addEventListener('close',()=>{waiters.splice(0).forEach(resolve=>resolve());});
    el('journalReviewApply').addEventListener('click',()=>confirmReview(true));
    el('journalReviewKeep').addEventListener('click',()=>confirmReview(false));
  });
})();
