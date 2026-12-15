(async function(){
const gate=document.getElementById('gate'),workspace=document.getElementById('workspace');
const headers=()=>{const token=localStorage.getItem('jwt');return token?{Authorization:'Bearer '+token}:{}};
try{
const response=await fetch('/auth/session',{headers:headers(),credentials:'include',cache:'no-store'});
if(!response.ok)throw Error('Prijava je potrebna.');
const user=await response.json();
if(!(user.roles||[]).some(role=>role==='Owner'||role==='CEO'))throw Error('Nadzorna plošča je namenjena direktorjem.');
gate.hidden=true;workspace.hidden=false;
}catch(e){gate.textContent=e.message;return;}
document.getElementById('logout').onclick=async function(){
if(!confirm('Se želiš odjaviti iz HOUSETECH OPS?'))return;
this.disabled=true;
try{const r=await fetch('/auth/logout',{method:'POST',headers:headers(),credentials:'include'});if(!r.ok&&r.status!==401)throw Error('Odjava ni uspela.');['jwt','me','finance_token'].forEach(k=>localStorage.removeItem(k));location.replace('./index.html');}catch(e){document.getElementById('notice').textContent=e.message;this.disabled=false;}
};
})();