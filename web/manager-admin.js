'use strict';
let usersDir={},projects=[],managerUser=null;
function isOwnerOrCeo(){return !!managerUser&&(managerUser.roles||[]).some(r=>r==='Owner'||r==='CEO');}
function escapeHtml(v){return String(v??'').replace(/[&<>"'\x60]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','\x60':'&#96;'}[c]));}
function toast(message,error=false){const n=document.getElementById('notice');n.textContent=message;n.classList.toggle('error',error);}
async function fetchJSON(url,{method='GET',body}={}){const headers={};const jwt=localStorage.getItem('jwt'),fin=localStorage.getItem('finance_token');if(jwt)headers.Authorization='Bearer '+jwt;if(fin)headers['X-Finance-Token']=fin;if(body!==undefined)headers['Content-Type']='application/json';const r=await fetch(url,{method,headers,credentials:'include',cache:'no-store',body:body===undefined?undefined:JSON.stringify(body)});const result=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(result.error||'Napaka ('+r.status+')');e.status=r.status;throw e;}return result;}
async function adminReload(){if(!isOwnerOrCeo())return;[usersDir,projects]=await Promise.all([fetchJSON('/users'),fetchJSON('/projects')]);renderUsersAdmin();document.getElementById('userCount').textContent=Object.values(usersDir).filter(u=>!u.disabled).length;document.getElementById('projectCount').textContent=projects.length;for(const [id,max] of [['projectPreview',5],['projectList',Infinity]]){const el=document.getElementById(id);el.replaceChildren();if(!projects.length)el.textContent='Ni projektov.';projects.slice(0,max).forEach(p=>{const row=document.createElement('div');row.className='list-row';row.textContent=p.name||'Neimenovan projekt';el.appendChild(row);});}await loadAdminTeams();}
const hasProtectedAccess=u=>(u.roles||[]).some(r=>['Owner','CEO','racunovodja','računovodja','finance'].includes(r));
let editingUser=null,savingUser=false;
function renderUsersAdmin(){
  const ul=document.getElementById('admUserList'); if(!ul) return;
  const query=document.getElementById('admUserSearch').value.trim().toLowerCase();
  const entries=Object.entries(usersDir).filter(([email,u])=>[email,u.name,...(u.roles||[])].join(' ').toLowerCase().includes(query)).sort((a,b)=>(a[1].name||a[0]).localeCompare(b[1].name||b[0]));
  ul.innerHTML=entries.map(([email,u])=>`
    <li class="admin-user-row p-3 rounded-lg flex items-center justify-between" style="border:1px solid var(--border);">
      <div class="admin-user-info min-w-0">
        <div class="admin-user-name font-medium truncate"><i class="fas fa-user mr-2 text-blue-500"></i>${escapeHtml(u.name||email)}
          <span style="color:var(--muted)">•</span> <span style="color:var(--muted)">${escapeHtml(email)}</span></div>
        <div class="text-xs" style="color:var(--muted)">Vloge: ${escapeHtml((u.roles||[]).join(', ')||'—')}</div>${u.disabled?'<span class="admin-user-disabled">Onemogočen račun</span>':''}
      </div>
      <div class="admin-user-actions flex gap-2">
        
        <button class="btn btn-outline text-xs" onclick="admEditUser(${escapeHtml(JSON.stringify(email))})"><i class="fas fa-pen"></i> Uredi</button>
        ${hasProtectedAccess(u)?'<button class="btn btn-outline text-xs" onclick="admReset2fa('+escapeHtml(JSON.stringify(email))+')"><i class="fas fa-key"></i> Ponastavi 2FA'+(u.finance2faResetRequestedAt?' · PROŠNJA':'')+'</button>':''}<button class="btn btn-danger text-xs" onclick="admDelUser(${escapeHtml(JSON.stringify(email))})"><i class="fas fa-trash"></i> Izbriši</button>
      </div>
    </li>`).join('') || `<li class="text-center" style="color:var(--muted)">Ni uporabnikov.</li>`;
}
async function admReset2fa(email){
  if(!isOwnerOrCeo()||!hasProtectedAccess(usersDir[email]||{})||!confirm('Ponastavim Finance 2FA in odjavim vse seje uporabnika '+email+'?'))return;
  try{await fetchJSON('/users/'+encodeURIComponent(email)+'/finance-2fa/reset',{method:'POST',body:{}});toast('2FA ponastavljen. Uporabnik naj se ponovno prijavi.');await adminReload();}catch(e){toast('Ponastavitev ni uspela. Najprej potrdite svoj 2FA v Finance. '+e.message,true);}
}
function admEditUser(email=null){
  if(!isOwnerOrCeo()||savingUser)return;
  editingUser=email;
  const u=usersDir[email]||{};
  document.getElementById('admEditorTitle').textContent=email?'Uredi uporabnika':'Dodaj uporabnika';
  document.getElementById('admUserEmail').readOnly=!!email;
  document.getElementById('admEditorError').hidden=true;
  document.getElementById('roleTV').checked=(u.roles||[]).includes('TV');
  document.getElementById('roleTvZaslon').checked=(u.roles||[]).some(role=>String(role).trim().toLowerCase()==='tv zaslon');
  document.getElementById('admUserEmail').value=email||'';
  document.getElementById('admUserName').value=u.name||'';
  document.getElementById('roleOwner').checked   =(u.roles||[]).includes('Owner');
  document.getElementById('roleCEO').checked     =(u.roles||[]).includes('CEO');
  document.getElementById('roleManager').checked =(u.roles||[]).includes('vodja');
  document.getElementById('roleEmployee').checked=(u.roles||[]).includes('zaposlen');
  document.getElementById('roleStudent').checked =(u.roles||[]).includes('študent');
  document.getElementById('roleContractor').checked =(u.roles||[]).some(r=>r==='sp'||r==='s.p.');
  document.getElementById('roleAccountant').checked =(u.roles||[]).includes('racunovodja');
  document.getElementById('admUserDialog').showModal();
  document.getElementById('admUserName').focus();
}
document.getElementById('admNewUser').onclick=()=>admEditUser();
document.getElementById('admCancelUser').onclick=()=>{if(!savingUser)document.getElementById('admUserDialog').close();};
document.getElementById('admUserDialog').addEventListener('cancel',e=>{if(savingUser)e.preventDefault();});
document.getElementById('admUserSearch').addEventListener('input',renderUsersAdmin);
document.getElementById('admUserForm').addEventListener('submit',async e=>{
  e.preventDefault();if(savingUser)return;
  if(!isOwnerOrCeo()) return alert('Samo Owner/CEO');
  const email=document.getElementById('admUserEmail').value.trim().toLowerCase();
  const name =document.getElementById('admUserName').value.trim();
  if(!email||!name) return alert('Vnesi email in ime');

  const roles=[];
  if(document.getElementById('roleTV').checked)roles.push('TV');
  if(document.getElementById('roleTvZaslon').checked)roles.push('TV zaslon');
  if(document.getElementById('roleOwner').checked) roles.push('Owner');
  if(document.getElementById('roleCEO').checked) roles.push('CEO');
  if(document.getElementById('roleManager').checked) roles.push('vodja');
  if(document.getElementById('roleEmployee').checked) roles.push('zaposlen');
  if(document.getElementById('roleStudent').checked) roles.push('študent');
  if(document.getElementById('roleContractor').checked) roles.push('sp');
  if(document.getElementById('roleAccountant').checked) roles.push('racunovodja');

  const error=document.getElementById('admEditorError');error.hidden=true;
  if(!editingUser&&usersDir[email]){error.textContent='Uporabnik že obstaja. Izberi Uredi.';error.hidden=false;return;}
  const oldRoles=usersDir[email]?.roles||[];
  const known=['Owner','CEO','vodja','zaposlen','zaposleni','študent','student','sp','s.p.','racunovodja','računovodja','TV','TV zaslon'];
  for(const r of oldRoles)if(!known.includes(r))roles.push(r);
  savingUser=true;document.getElementById('admAddUser').disabled=true;
  try{
  if(!editingUser){await fetchJSON('/users',{method:'POST',body:{email,name}});editingUser=email;document.getElementById('admUserEmail').readOnly=true;}
  await fetchJSON('/users/'+encodeURIComponent(email), { method:'PATCH', body:{ name, roles } });
  document.getElementById('admUserDialog').close();
  toast('Uporabnik je shranjen.');
  await adminReload();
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
  await adminReload();
}

