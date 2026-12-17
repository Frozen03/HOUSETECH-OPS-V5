(function(){
  let rows=[],editing=null,saving=false;
  const el=id=>document.getElementById(id);
  const memberCount=n=>n+' '+(n===1?'član':n===2?'člana':n===3||n===4?'člani':'članov');
  function node(tag,className,text){
    const element=document.createElement(tag);
    if(className)element.className=className;
    if(text!=null)element.textContent=text;
    return element;
  }
  function clear(target){target.textContent='';return target;}
  function icon(name){const element=node('i','fas '+name);element.setAttribute('aria-hidden','true');return element;}
  function button(className,iconName,label,action){
    const element=node('button',className);
    element.type='button';
    element.append(icon(iconName),node('span',null,' '+label));
    element.addEventListener('click',action);
    return element;
  }
  function checklistLabel(value,text,detail,checked,disabled){
    const label=node('label');
    const input=node('input');
    input.type='checkbox';
    input.value=value==null?'':String(value);
    input.checked=!!checked;
    input.disabled=!!disabled;
    const span=node('span');
    span.appendChild(node('span',null,text==null?'':String(text)));
    if(detail!=null)span.appendChild(node('small',null,String(detail)));
    label.append(input,span);
    return label;
  }
  window.adminShowPage=function(page){
    el('tab-admin').classList.toggle('admin-show-teams',page==='teams');
    for(const [id,active]of [['adminUsersTab',page==='users'],['adminTeamsTab',page==='teams']]){
      el(id).classList.toggle('btn-primary',active);el(id).classList.toggle('btn-outline',!active);el(id).setAttribute('aria-pressed',String(active));
    }
  };
  window.loadAdminTeams=async function(){
    if(!isOwnerOrCeo())return;
    const list=el('adminTeamList');
    list.textContent='Nalagam ekipe …';
    try{
      rows=await fetchJSON('/teams');
      clear(list);
      if(!rows.length){
        list.appendChild(node('p','admin-team-note','Ni ekip. Dodaj prvo ekipo in ji dodeli projekte.'));
        return;
      }
      for(const team of rows){
        const card=node('article','admin-team-card');
        const header=node('header');
        const title=node('h3');
        title.append(icon('fa-people-group'),node('span',null,' '),node('span',null,team.name??''));
        header.append(title,node('span',null,memberCount((team.members||[]).length)));
        const leader=node('p');
        leader.append(node('strong',null,'Vodja:'),node('span',null,' '+(usersDir[team.leaderEmail]?.name||team.leaderEmail||'')));
        const members=node('p','admin-team-members',(team.members||[]).map(email=>usersDir[email]?.name||email).join(', '));
        const projectBox=node('div','admin-team-projects');
        const ids=team.projectIds||[];
        if(!ids.length)projectBox.appendChild(node('span',null,'Brez dodeljenih projektov'));
        else for(const id of ids)projectBox.appendChild(node('span',null,projects.find(project=>project.id===id)?.name||'Odstranjen projekt'));
        const actions=node('div','admin-team-actions');
        actions.append(
          button('btn btn-outline','fa-pen','Uredi',()=>window.openTeamEditor(team.id)),
          button('btn btn-danger','fa-trash','Izbriši',()=>window.deleteAdminTeam(team.id))
        );
        card.append(header,leader,members,projectBox,actions);
        list.appendChild(card);
      }
    }catch(error){
      list.textContent='Ekip ni mogoče naložiti: '+error.message;
      throw error;
    }
  };
  window.openTeamEditor=function(id=null){
    if(!isOwnerOrCeo()||saving)return;
    const row=rows.find(team=>team.id===id);if(id&&!row)return;
    editing=id;
    el('teamEditName').value=row?.name||'';
    el('teamEditTitle').textContent=id?'Uredi ekipo':'Dodaj ekipo';
    el('teamEditError').hidden=true;
    const busy=new Set(rows.filter(team=>team.id!==id).flatMap(team=>team.members||[]));
    const eligible=Object.entries(usersDir).filter(([,user])=>!user.disabled&&(user.roles||[]).some(role=>['CEO','vodja','zaposlen','zaposleni','student','študent','sp','s.p.'].includes(role))).sort((a,b)=>(a[1].name||a[0]).localeCompare(b[1].name||b[0]));
    const leader=clear(el('teamEditLeader'));
    const placeholder=node('option',null,'Izberi vodjo');
    placeholder.value='';
    leader.appendChild(placeholder);
    for(const [email,user] of eligible.filter(([email,user])=>user.roles.includes('vodja')&&!busy.has(email))){
      const option=node('option',null,user.name||email);
      option.value=email;
      leader.appendChild(option);
    }
    leader.value=row?.leaderEmail||'';
    const memberBox=clear(el('teamEditMembers'));
    if(!eligible.length)memberBox.appendChild(node('p',null,'Najprej dodaj uporabnike z delovnimi vlogami.'));
    else for(const [email,user] of eligible)memberBox.appendChild(checklistLabel(email,user.name||email,email+(busy.has(email)?' · že v drugi ekipi':''),!!row?.members.includes(email),busy.has(email)));
    const projectBox=clear(el('teamEditProjects'));
    if(!projects.length)projectBox.appendChild(node('p',null,'Najprej dodaj projekte.'));
    else for(const project of projects)projectBox.appendChild(checklistLabel(project.id,project.name??'',null,!!row?.projectIds.includes(project.id),false));
    el('teamEditDialog').showModal();
    el('teamEditName').focus();
  };
  window.closeTeamEditor=function(){if(!saving)el('teamEditDialog').close();};
  window.deleteAdminTeam=async function(id){
    if(!isOwnerOrCeo()||!confirm('Izbrišem ekipo? Dnevniki in shranjeni plani ostanejo. Vodja izgubi dostop do te ekipe.'))return;
    try{await fetchJSON('/teams/'+encodeURIComponent(id),{method:'DELETE'});await loadAdminTeams();toast('Ekipa je izbrisana.');}catch(error){toast(error.message,true);}
  };
  document.addEventListener('DOMContentLoaded',()=>{
    el('adminUsersTab').addEventListener('click',()=>adminShowPage('users'));
    el('adminTeamsTab').addEventListener('click',()=>adminShowPage('teams'));
    el('adminAddTeam').addEventListener('click',()=>openTeamEditor());
    el('teamEditClose').addEventListener('click',()=>closeTeamEditor());
    el('teamEditCancel').addEventListener('click',()=>closeTeamEditor());
    el('teamEditDialog').addEventListener('cancel',event=>{if(saving)event.preventDefault();});
    el('teamEditForm').addEventListener('submit',async event=>{
      event.preventDefault();if(saving||!isOwnerOrCeo())return;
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
