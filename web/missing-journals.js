(function(){
  let pending=null,lastSuccess=0,lastEmail='';
  window.refreshMissingJournalAlert=async function(force=false){
    const panel=document.getElementById('missingJournalAlert');if(!panel)return;
    if(!accessToken||!isOwnerOrCeo()){panel.classList.add('hidden');return;}
    if(pending)return pending;
    if(!force&&lastEmail===me.email&&Date.now()-lastSuccess<60000)return;
    const email=me.email;
    pending=(async()=>{
      try{
        const data=await fetchJSON('/journal-alerts/missing-yesterday',{toastError:false});
        if(!accessToken||me?.email!==email||!isOwnerOrCeo())return;
        lastSuccess=Date.now();lastEmail=email;panel.classList.toggle('hidden',!data.count);
        document.getElementById('missingJournalTitle').textContent=`Neoddani dnevniki za ${leaveDateLabel(data.date)} (${data.count})`;
        document.getElementById('missingJournalList').innerHTML=data.missing.map(person=>`<li><strong>${escapeHtml(person.name)}</strong><span>${person.projectNames.map(escapeHtml).join(', ')||'Planirano delo'}</span></li>`).join('');
        document.getElementById('missingJournalInfo').textContent='Planirani sodelavci brez vpisanega dnevnika za prejšnji dan. Odobrene odsotnosti so izvzete.';
      }catch(error){if(isOwnerOrCeo()&&me?.email===email&&!panel.classList.contains('hidden'))document.getElementById('missingJournalInfo').textContent='Opozorila ni mogoče osvežiti: '+error.message;}
      finally{pending=null;}
    })();return pending;
  };
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshMissingJournalAlert(true);});
  setInterval(()=>{if(!document.hidden)refreshMissingJournalAlert();},60000);
})();
