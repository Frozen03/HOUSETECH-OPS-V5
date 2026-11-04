(function(){
  let rows=[],editing=null,saving=false;
  const el=id=>document.getElementById(id);
  const memberCount=n=>n+' '+(n===1?'član':n===2?'člana':n===3||n===4?'člani':'članov');
  window.adminShowPage=function(page){
    el('tab-admin').classList.toggle('admin-show-teams',page==='teams');
    for(const [id,active]of [['adminUsersTab',page==='users'],['adminTeamsTab',page==='teams']]){
      el(id).classList.toggle('btn-primary',active);el(id).classList.toggle('btn-outline',!active);el(id).setAttribute('aria-pressed',String(active));
    }
  };
  window.loadAdminTeams=async function(){
    if(!isOwnerOrCeo())return;
    const list=el('adminTeamList');list.textContent='Nalagam ekipe …';
    try{
      rows=await fetchJSON('/teams');
      list.innerHTML=rows.map(t=>`<article class="admin-team-card">
        <header><h3><i class="fas fa-people-group" aria-hidden="true"></i> ${escapeHtml(t.name)}</h3><span>${memberCount(t.members.length)}</span></header>
        <p><strong>Vodja:</strong> ${escapeHtml(usersDir[t.leaderEmail]?.name||t.leaderEmail)}</p>
        <p class="admin-team-members">${t.members.map(email=>escapeHtml(usersDir[email]?.name||email)).join(', ')}</p>
        <div class="admin-team-projects">${t.projectIds.map(id=>`<span>${escapeHtml(projects.find(p=>p.id===id)?.name||'Odstranjen projekt')}</span>`).join('')||'<span>Brez dodeljenih projektov</span>'}</div>
        <div class="admin-team-actions"><button type="button" class="btn btn-outline" onclick="openTeamEditor('${t.id}')"><i class="fas fa-pen" aria-hidden="true"></i> Uredi</button><button type="button" class="btn btn-danger" onclick="deleteAdminTeam('${t.id}')"><i class="fas fa-trash" aria-hidden="true"></i> Izbriši</button></div>
      </article>`).join('')||'<p class="admin-team-note">Ni ekip. Dodaj prvo ekipo in ji dodeli projekte.</p>';
    }catch(e){list.textContent='Ekip ni mogoče naložiti: '+e.message;throw e;}
  };
  window.openTeamEditor=function(id=null){
    if(!isOwnerOrCeo()||saving)return;
    const row=rows.find(t=>t.id===id);if(id&&!row)return;
    editing=id;el('teamEditName').value=row?.name||'';el('teamEditTitle').textContent=id?'Uredi ekipo':'Dodaj ekipo';el('teamEditError').hidden=true;
    const busy=new Set(rows.filter(t=>t.id!==id).flatMap(t=>t.members));
    const eligible=Object.entries(usersDir).filter(([,u])=>!u.disabled&&(u.roles||[]).some(r=>['CEO','vodja','zaposlen','zaposleni','student','študent','sp','s.p.'].includes(r))).sort((a,b)=>(a[1].name||a[0]).localeCompare(b[1].name||b[0]));
    el('teamEditLeader').innerHTML='<option value="">Izberi vodjo</option>'+eligible.filter(([email,u])=>u.roles.includes('vodja')&&!busy.has(email)).map(([email,u])=>`<option value="${escapeHtml(email)}">${escapeHtml(u.name||email)}</option>`).join('');
    el('teamEditLeader').value=row?.leaderEmail||'';
    el('teamEditMembers').innerHTML=eligible.map(([email,u])=>`<label><input type="checkbox" value="${escapeHtml(email)}" ${row?.members.includes(email)?'checked':''} ${busy.has(email)?'disabled':''}><span>${escapeHtml(u.name||email)}<small>${escapeHtml(email)}${busy.has(email)?' · že v drugi ekipi':''}</small></span></label>`).join('')||'<p>Najprej dodaj uporabnike z delovnimi vlogami.</p>';
    el('teamEditProjects').innerHTML=projects.map(p=>`<label><input type="checkbox" value="${escapeHtml(p.id)}" ${row?.projectIds.includes(p.id)?'checked':''}><span>${escapeHtml(p.name)}</span></label>`).join('')||'<p>Najprej dodaj projekte.</p>';
    el('teamEditDialog').showModal();el('teamEditName').focus();
  };
  window.closeTeamEditor=function(){if(!saving)el('teamEditDialog').close();};
  window.deleteAdminTeam=async function(id){
    if(!isOwnerOrCeo()||!confirm('Izbrišem ekipo? Dnevniki in shranjeni plani ostanejo. Vodja izgubi dostop do te ekipe.'))return;
    try{await fetchJSON('/teams/'+encodeURIComponent(id),{method:'DELETE'});await loadAdminTeams();toast('Ekipa je izbrisana.');}catch(e){toast(e.message,true);}
  };
  document.addEventListener('DOMContentLoaded',()=>{
    el('teamEditDialog').addEventListener('cancel',e=>{if(saving)e.preventDefault();});
    el('teamEditForm').addEventListener('submit',async e=>{
      e.preventDefault();if(saving||!isOwnerOrCeo())return;
      saving=true;el('teamEditSave').disabled=true;el('teamEditSave').textContent='Shranjujem …';el('teamEditError').hidden=true;
      const body={name:el('teamEditName').value.trim(),leaderEmail:el('teamEditLeader').value,members:[...el('teamEditMembers').querySelectorAll('input:checked:not(:disabled)')].map(input=>input.value),projectIds:[...el('teamEditProjects').querySelectorAll('input:checked')].map(input=>input.value)};
      try{
        await fetchJSON('/teams'+(editing?'/'+encodeURIComponent(editing):''),{method:editing?'PUT':'POST',body});
        el('teamEditDialog').close();await loadAdminTeams();toast('Ekipa je shranjena.');
      }catch(error){el('teamEditError').textContent=error.message;el('teamEditError').hidden=false;}
      finally{saving=false;el('teamEditSave').disabled=false;el('teamEditSave').textContent='Shrani ekipo';}
    });
    window.deleteAdminTeam=HTSaveGuard.wrap(window.deleteAdminTeam,'admin:delete-team');
  });
})();
