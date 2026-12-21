'use strict';
let usersDir={},projects=[],managerUser=null;
function isOwnerOrCeo(){return !!managerUser&&(managerUser.roles||[]).some(r=>r==='Owner'||r==='CEO');}
function toast(message,error=false){const n=document.getElementById('notice');n.textContent=message;n.classList.toggle('error',error);}
async function fetchJSON(url,{method='GET',body,finance=true,signal}={}){
  const session=window.HTSession?.signal;
  if(session)signal=signal?AbortSignal.any([signal,session]):session;
  const headers={};
  const jwt=localStorage.getItem('jwt'),fin=localStorage.getItem('finance_token');
  if(jwt)headers.Authorization='Bearer '+jwt;
  if(finance&&fin)headers['X-Finance-Token']=fin;
  if(body!==undefined)headers['Content-Type']='application/json';
  const r=method==='GET'&&url==='/auth/2fa/status'
    ? await HTSession.read(url,headers,signal)
    : await fetch(url,{method,headers,credentials:'include',cache:'no-store',signal,
        body:body===undefined?undefined:JSON.stringify(body)});
  const result=await r.json().catch(()=>({}));
  signal?.throwIfAborted();
  if(!r.ok)throw Object.assign(new Error(result.error||result.message||'Napaka ('+r.status+')'),{status:r.status,data:result});
  return result;
}
// Share reads only while they are pending. A write invalidates an earlier directory read.
const adminReads=new Map();
let adminRevision=0;
function clearManagerSession(){
  ++adminRevision;
  adminReads.clear();
  usersDir={};
  projects=[];
  managerUser=null;
}
function adminRead(path){
  if(adminReads.has(path))return adminReads.get(path);
  const request=fetchJSON(path).finally(()=>{
    if(adminReads.get(path)===request)adminReads.delete(path);
  });
  adminReads.set(path,request);
  return request;
}
async function adminReload(view='users',afterSave=false){
  if(!isOwnerOrCeo())return;
  if(afterSave){
    adminReads.delete('/users');
    view=document.querySelector?.('#sideNav [aria-current="page"]')?.dataset.view||view;
    if(!['dashboard','projects','users','teams'].includes(view))return;
  }
  const revision=++adminRevision;
  const editor=view==='teams'?'adminAddTeam':view==='users'?'admNewUser':null;
  const panel=editor&&document.getElementById(view==='teams'?'adminTeamList':'admUserList');
  if(editor){
    document.getElementById(editor).disabled=true;
    panel.textContent=view==='teams'?'Nalagam ekipe …':'Nalagam uporabnike …';
  }
  let directory,list,teams;
  try{
    [directory,list,teams]=await Promise.all([
      view==='projects'?null:adminRead('/users'),
      view==='users'?null:adminRead('/projects'),
      view==='teams'?adminRead('/teams'):null
    ]);
  }catch(error){
    if(revision!==adminRevision)return;
    if(panel)panel.textContent='Nalaganje ni uspelo. Za ponovni poskus znova odpri zavihek.';
    throw error;
  }
  if(revision!==adminRevision||!isOwnerOrCeo())return;
  if(directory)usersDir=directory;
  if(list)projects=list;
  if(editor)document.getElementById(editor).disabled=false;
  if(view==='teams')return loadAdminTeams(teams);
  if(view==='users')return renderUsersAdmin();
  if(view==='dashboard'){
    document.getElementById('userCount').textContent=Object.values(usersDir).filter(u=>!u.disabled).length;
    document.getElementById('projectCount').textContent=projects.length;
  }
  const preview=view==='dashboard';
  const el=document.getElementById(preview?'projectPreview':'projectList');
  el.replaceChildren();
  if(!projects.length)el.textContent='Ni projektov.';
  for(const p of preview?projects.slice(0,5):projects){
    const row=document.createElement('div');
    row.className='list-row';
    row.textContent=p.name||'Neimenovan projekt';
    el.appendChild(row);
  }
}
let editingUser=null,savingUser=false;
function renderUsersAdmin(){
  function node(tag,className,text){
    const element=document.createElement(tag);
    if(className)element.className=className;
    if(text!=null)element.textContent=text;
    return element;
  }
  function icon(name){const element=node('i','fas '+name);element.setAttribute('aria-hidden','true');return element;}
  function actionButton(className,iconName,label,action){
    const element=node('button',className);
    element.type='button';
    element.append(icon(iconName),node('span',null,' '+label));
    element.addEventListener('click',action);
    return element;
  }
  const ul=document.getElementById('admUserList'); if(!ul) return;
  const query=document.getElementById('admUserSearch').value.trim().toLowerCase();
  const entries=Object.entries(usersDir).filter(([email,u])=>[email,u.name,...(u.roles||[])].join(' ').toLowerCase().includes(query)).sort((a,b)=>(a[1].name||a[0]).localeCompare(b[1].name||b[0]));
  ul.textContent='';
  if(!entries.length){
    const empty=node('li','text-center','Ni uporabnikov.');
    empty.style.color='var(--muted)';
    ul.appendChild(empty);
    return;
  }
  for(const [email,u] of entries){
    const row=node('li','admin-user-row p-3 rounded-lg flex items-center justify-between');
    row.style.border='1px solid var(--border)';
    const info=node('div','admin-user-info min-w-0');
    const name=node('div','admin-user-name font-medium truncate');
    const title=node('strong','admin-user-title',u.name||email);
    const emailText=node('span','admin-user-email',email);
    name.append(icon('fa-user'),title,emailText);
    const roles=node('div','text-xs','Vloge: '+((u.roles||[]).join(', ')||'—'));
    roles.style.color='var(--muted)';
    info.append(name,roles);
    if(u.disabled)info.appendChild(node('span','admin-user-disabled','Onemogočen račun'));
    const actions=node('div','admin-user-actions flex gap-2');
    actions.appendChild(actionButton('btn btn-outline text-xs','fa-pen','Uredi',()=>admEditUser(email)));
    actions.appendChild(actionButton('btn btn-danger text-xs','fa-trash','Izbriši',()=>admDelUser(email)));
    row.append(info,actions);
    ul.appendChild(row);
  }
}
const userRoleFields={
  roleOwner:['Owner'],roleCEO:['CEO'],roleManager:['vodja'],roleEmployee:['zaposlen','zaposleni'],
  roleStudent:['študent','student'],roleContractor:['sp','s.p.'],roleAccountant:['racunovodja','računovodja']
};
function admEditUser(email=null){
  if(!isOwnerOrCeo()||savingUser)return;
  editingUser=email;
  const u=usersDir[email]||{};
  document.getElementById('admEditorTitle').textContent=email?'Uredi uporabnika':'Dodaj uporabnika';
  document.getElementById('admUserEmail').readOnly=!!email;
  document.getElementById('admEditorError').hidden=true;
  document.getElementById('roleTvZaslon').checked=(u.roles||[]).some(role=>['tv','tv zaslon'].includes(String(role).trim().toLowerCase()));
  document.getElementById('admUserEmail').value=email||'';
  document.getElementById('admUserName').value=u.name||'';
  for(const [field,aliases] of Object.entries(userRoleFields)){
    document.getElementById(field).checked=(u.roles||[]).some(r=>aliases.includes(r));
  }
  const approval=document.getElementById('leaveApproval');
  approval.checked=u.leaveApproval===true;
  approval.disabled=!document.getElementById('roleManager').checked;
  document.getElementById('admUserDialog').showModal();
  document.getElementById('admUserName').focus();
}
document.getElementById('roleManager').onchange=e=>{const permission=document.getElementById('leaveApproval');permission.disabled=!e.target.checked;if(!e.target.checked)permission.checked=false;};
document.getElementById('admNewUser').onclick=()=>admEditUser();
document.getElementById('admCancelUser').onclick=()=>{if(!savingUser)document.getElementById('admUserDialog').close();};
document.getElementById('admUserDialog').addEventListener('cancel',e=>{if(savingUser)e.preventDefault();});
document.getElementById('admUserSearch').addEventListener('input',()=>{
  if(!document.getElementById('admNewUser').disabled)renderUsersAdmin();
});
document.getElementById('admUserForm').addEventListener('submit',async e=>{
  e.preventDefault();if(savingUser)return;
  if(!isOwnerOrCeo()) return alert('Samo Owner/CEO');
  const email=document.getElementById('admUserEmail').value.trim().toLowerCase();
  const name =document.getElementById('admUserName').value.trim();
  if(!email||!name) return alert('Vnesi email in ime');

  const error=document.getElementById('admEditorError');error.hidden=true;
  if(!editingUser&&usersDir[email]){error.textContent='Uporabnik že obstaja. Izberi Uredi.';error.hidden=false;return;}
  const oldRoles=usersDir[email]?.roles||[];
  const known=['TV','TV zaslon'];
  const roles=[];
  if(document.getElementById('roleTvZaslon').checked){
    // Combined accounts use the original TV permission for /tv/access.
    if(oldRoles.includes('TV'))roles.push('TV');
    if(!oldRoles.includes('TV')||oldRoles.includes('TV zaslon'))roles.push('TV zaslon');
  }
  for(const [field,aliases] of Object.entries(userRoleFields)){
    known.push(...aliases);
    if(!document.getElementById(field).checked)continue;
    const retained=oldRoles.filter(r=>aliases.includes(r));
    roles.push(...(retained.length?retained:[aliases[0]]));
  }
  for(const r of oldRoles)if(!known.includes(r))roles.push(r);
  savingUser=true;document.getElementById('admAddUser').disabled=true;
  try{
    const body={name,roles,leaveApproval:roles.includes('vodja')&&document.getElementById('leaveApproval').checked};
    if(editingUser)await fetchJSON('/users/'+encodeURIComponent(email),{method:'PATCH',body});
    else await fetchJSON('/users',{method:'POST',body:{email,...body}});
    document.getElementById('admUserDialog').close();
    toast('Uporabnik je shranjen.');
    await adminReload('users',true);
  }catch(e){error.textContent=e.message;error.hidden=false;toast(e.message,true);}
  finally{savingUser=false;document.getElementById('admAddUser').disabled=false;}
});
async function admDelUser(email){
  if(!isOwnerOrCeo()) return alert('Samo Owner/CEO');
  if(!confirm('Res izbrišem uporabnika '+email+'?')) return;
  try {
    await fetchJSON('/users/'+encodeURIComponent(email), { method:'DELETE' });
  } catch (e) {
    if(e.status===403) return alert('Uporabnika z vlogo Owner ni mogoče izbrisati.');
    return alert('Napaka pri brisanju uporabnika: ' + e.message);
  }
  await adminReload('users',true);
}

