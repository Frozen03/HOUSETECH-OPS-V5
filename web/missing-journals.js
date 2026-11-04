(function(){
  let pending=null,lastSuccess=0,lastIdentity='',demo=false,lastData=null,requestVersion=0,dismissId=null,savingDismissal=false;
  const restoring=new Set();
  const el=id=>document.getElementById(id);
  const identity=()=>me?.email+'|'+(me?.roles||[]).join(',');
  function render(data){
    lastData=data;const panel=el('missingJournalAlert');panel.classList.toggle('hidden',!data.count);panel.open=true;
    el('missingJournalDemo').classList.toggle('hidden',!data.demo);
    el('missingJournalTitle').textContent=data.scope==='organization'?`Neoddani dnevniki sodelavcev (${data.count})`:`Manjkajoči dnevniki (${data.count})`;
    el('missingJournalInfo').textContent=data.scope==='organization'
      ? 'Planirani sodelavci brez dnevnika za delovne dni, stare vsaj dva dni. Odobrene odsotnosti so izvzete.'
      : `Za spodnje planirane delovne dni še nimaš vpisanega dnevnika. Opozorilo po ${data.delayDays===1?'enem dnevu':'dveh dneh'}. Gumb predizpolni datum in projekt.`;
    el('missingJournalList').innerHTML=data.alerts.map((person,index)=>`<li><strong>${data.scope==='organization'?escapeHtml(person.name)+' · ':''}${escapeHtml(leaveDateLabel(person.date))}</strong><span>${person.projectNames.map(escapeHtml).join(', ')||'Planirano delo'}</span>${data.scope==='personal'?(person.projectIds||[]).map((id,p)=>`<button type="button" class="btn btn-primary journal-reminder-fill" data-reminder-index="${index}" data-reminder-project="${escapeHtml(id)}">${person.projectIds.length>1?'Vpiši za '+escapeHtml(person.projectNames[p]||'projekt'):'Vpiši dnevnik'}</button>`).join(''):''}${person.employeeDismissal?`<p class="journal-reminder-dismiss-note">Sodelavec je prezrl: ${escapeHtml(person.employeeDismissal.reason)}</p>`:''}<button type="button" class="btn btn-outline journal-reminder-dismiss" data-dismiss-reminder="${escapeHtml(person.id||'')}">Prezri</button></li>`).join('');
    el('missingJournalAction').textContent=data.scope==='organization'?'Odpri dnevnike':'Vpiši dnevnik';
    el('missingJournalAction').classList.toggle('hidden',data.scope==='personal'&&data.alerts.every(person=>person.projectIds?.length));
    const dismissed=data.dismissedAlerts||[];el('dismissedJournalAlerts').classList.toggle('hidden',!dismissed.length);
    el('dismissedJournalTitle').textContent=`Prezrta opozorila (${dismissed.length})`;
    el('dismissedJournalList').innerHTML=dismissed.map(person=>`<li><strong>${data.scope==='organization'?escapeHtml(person.name)+' · ':''}${escapeHtml(leaveDateLabel(person.date))}</strong><p>${escapeHtml(person.dismissal.reason)}</p><button type="button" class="btn btn-outline" data-restore-reminder="${escapeHtml(person.id)}">Ponovno prikaži</button></li>`).join('');
    if(data.lastRunAt)el('missingJournalInfo').textContent+=' Preverjeno: '+new Date(data.lastRunAt).toLocaleString('sl-SI',{timeZone:'Europe/Ljubljana',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'})+'.';
  }
  window.refreshMissingJournalAlert=async function(force=false){
    const panel=el('missingJournalAlert');if(!panel)return;
    if(!accessToken||!me){demo=false;panel.classList.add('hidden');return;}
    if(demo&&me.canPreviewJournalAlerts)return;
    demo=false;if(pending)return pending;
    if(!force&&lastIdentity===identity()&&Date.now()-lastSuccess<60000)return;
    const actor=identity(),version=++requestVersion;
    pending=(async()=>{
      try{const data=await fetchJSON('/journal-alerts',{toastError:false});if(!accessToken||identity()!==actor||version!==requestVersion)return;lastSuccess=Date.now();lastIdentity=actor;render(data);}
      catch(error){if(accessToken&&identity()===actor&&!panel.classList.contains('hidden'))el('missingJournalInfo').textContent='Opozorila ni mogoče osvežiti: '+error.message;}
      finally{pending=null;}
    })();return pending;
  };
  window.previewJournalAlerts=async function(scope){
    if(!me?.canPreviewJournalAlerts)return;
    try{const data=await fetchJSON('/journal-alerts/preview?scope='+encodeURIComponent(scope));if(!me?.canPreviewJournalAlerts||data.demo!==true)return;demo=true;render(data);el('journalAlertPreviewClose').classList.remove('hidden');}
    catch(error){toast(error.message,true);}
  };
  window.closeJournalAlertPreview=async function(){demo=false;lastSuccess=0;el('journalAlertPreviewClose').classList.add('hidden');el('missingJournalAlert').classList.add('hidden');await refreshMissingJournalAlert(true);};
  window.openJournalReminder=function(index=0,projectId){
    if(demo)return toast('To je testni predogled z izmišljenimi podatki.');
    if(lastData?.scope==='organization')return selectTab('journals');
    const alert=lastData?.alerts[index];if(!alert)return;
    const target=projectId||alert.projectIds?.[0];
    if(!target||!alert.projectIds.includes(target))return toast('V opozorilu manjka veljaven projekt. Obrni se na skrbnika.',true);
    return prefillJournalReminder(alert.date,target);
  };
  window.dismissJournalReminder=function(id){
    if(demo)return toast('To je testni predogled; opozorila se ne shranjujejo.');
    if(!lastData?.alerts.some(a=>a.id===id)||savingDismissal)return;
    dismissId=id;el('journalDismissReason').value='';el('journalDismissError').hidden=true;el('journalDismissDialog').showModal();el('journalDismissReason').focus();
  };
  window.closeJournalDismiss=function(){if(!savingDismissal)el('journalDismissDialog').close();};
  window.restoreJournalReminder=async function(id){
    if(demo)return toast('To je testni predogled.');if(restoring.has(id))return;restoring.add(id);requestVersion++;
    try{const data=await fetchJSON('/journal-alerts/restore',{method:'POST',body:{id}});render(data);lastSuccess=Date.now();lastIdentity=identity();}catch(error){toast(error.message,true);}finally{restoring.delete(id);}
  };
  document.addEventListener('click',event=>{
    const ignore=event.target.closest?.('[data-dismiss-reminder]');if(ignore)return dismissJournalReminder(ignore.dataset.dismissReminder);
    const restore=event.target.closest?.('[data-restore-reminder]');if(restore)return restoreJournalReminder(restore.dataset.restoreReminder);
    const button=event.target.closest?.('[data-reminder-index]');if(button)openJournalReminder(Number(button.dataset.reminderIndex),button.dataset.reminderProject);
  });
  document.addEventListener('DOMContentLoaded',()=>{
    el('journalDismissDialog').addEventListener('cancel',event=>{if(savingDismissal)event.preventDefault();});
    el('journalDismissForm').addEventListener('submit',async event=>{
      event.preventDefault();if(savingDismissal||!dismissId)return;
      const reason=el('journalDismissReason').value.trim();if(reason.length<3){el('journalDismissError').textContent='Vpiši kratek razlog prezrtja.';el('journalDismissError').hidden=false;return;}
      savingDismissal=true;requestVersion++;el('journalDismissDialog').querySelectorAll('button,textarea').forEach(node=>node.disabled=true);
      try{const data=await fetchJSON('/journal-alerts/dismiss',{method:'POST',body:{id:dismissId,reason},toastError:false});render(data);lastSuccess=Date.now();lastIdentity=identity();el('journalDismissDialog').close();toast('Opozorilo je skrito zate. Plan in dnevniki ostanejo nespremenjeni.');}
      catch(error){el('journalDismissError').textContent=error.message;el('journalDismissError').hidden=false;}
      finally{savingDismissal=false;el('journalDismissDialog').querySelectorAll('button,textarea').forEach(node=>node.disabled=false);}
    });
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshMissingJournalAlert(true);});
  setInterval(()=>{if(!document.hidden)refreshMissingJournalAlert();},60000);
})();
