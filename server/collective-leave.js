'use strict';
const {validDate}=require('./journal-date');
const eligible=u=>!!u&&!u.disabled&&(u.roles||[]).some(r=>['zaposlen','zaposleni','vodja','Owner','CEO','racunovodja','računovodja'].includes(r))&&!(u.roles||[]).some(r=>['sp','s.p.','student','študent'].includes(r));
function prepare(body,{users,leaves,holidays,plan,id,actor,uuid,now}){
 const {from,to}=body,title=String(body.title||'').trim().slice(0,150);
 if(!title||!validDate(from)||!validDate(to)||to<from||(Date.parse(to)-Date.parse(from))/86400000>366)throw Error('Vnesi naziv in veljavno obdobje do 367 dni.');
 const people=[...new Set(Array.isArray(body.people)?body.people:[])];
 if(!people.length||people.some(email=>typeof email!=='string'||!Object.prototype.hasOwnProperty.call(users,email)||!eligible(users[email])))throw Error('Izberi veljavne zaposlene.');
 const exceptions=body.exceptions||{};
 if(typeof exceptions!=='object'||Array.isArray(exceptions))throw Error('Neveljavne izjeme.');
 for(const [email,dates] of Object.entries(exceptions))if(!people.includes(email)||!Array.isArray(dates)||dates.some(d=>!validDate(d)||d<from||d>to))throw Error('Neveljavne izjeme datumov.');
 const days=[];for(let d=new Date(from+'T00:00:00Z');d<=new Date(to+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1)){const day=d.toISOString().slice(0,10);if(d.getUTCDay()===0||d.getUTCDay()===6||holidays.has(day))continue;days.push(day);}
 const rows=[],conflicts=[],skipped=[];
 for(const email of people)for(const day of days){
  if((exceptions[email]||[]).includes(day))continue;
  if(leaves.some(l=>l.collectiveId!==id&&l.email===email&&l.status==='approved'&&l.from<=day&&(l.to||l.from)>=day)){skipped.push({email,day});continue;}
  if((plan[day]||[]).some(item=>(item.people||[]).includes(email)))conflicts.push({email,day});
  rows.push({id:uuid(),collectiveId:id,email,name:users[email].name||email,type:'leave',from:day,to:day,reason:title,status:'approved',ts:now,moderatedBy:actor,moderatedTs:now});
 }
 if(!rows.length)throw Error('Ni novih dni dopusta za izbrane zaposlene.');
 const group={id,title,from,to,people,exceptions,createdBy:actor,ts:now};
 return {group,rows,conflicts,skipped};
}
module.exports={eligible,prepare};
