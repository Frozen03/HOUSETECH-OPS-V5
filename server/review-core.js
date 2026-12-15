'use strict';
// Shared review rules: missing values must never silently become zero.
const present=v=>v!==null&&v!==undefined&&String(v).trim()!=='';
const numeric=v=>present(v)&&Number.isFinite(Number(v));
function review(kind,row,validDate){
 const issues=[];
 const add=(field,message)=>issues.push({field,message,severity:'error'});
 const required=k=>{if(!present(row[k]))add(k,'Obvezen podatek.');};
 const nonnegative=k=>{if(!numeric(row[k])||Number(row[k])<0)add(k,'Vnesi veljaven nenegativen znesek.');};
 if(kind==='received'){
  ['supplier','no'].forEach(required);
  if(!validDate(row.date))add('date','Neveljaven datum izdaje.');
  if(present(row.dueDate)&&!validDate(row.dueDate))add('dueDate','Neveljaven rok plačila.');
  ['net','vatAmount','amount'].forEach(nonnegative);
  if(['net','vatAmount','amount'].every(k=>numeric(row[k]))&&Math.abs(Number(row.net)+Number(row.vatAmount)-Number(row.amount))>0.02000001)add('amount','Osnova + DDV se ne ujema s skupnim zneskom.');
 }else if(kind==='catalog'){
  ['name','uom'].forEach(required);nonnegative('proposedPrice');
  if(!['MATERIAL','STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ','OSTALO'].includes(row.kind))add('kind','Neveljavna vrsta postavke.');
 }else if(kind==='customers'){
  required('name');if(present(row.email)&&!/^\S+@\S+\.\S+$/.test(row.email))add('email','Neveljaven e-poštni naslov.');
 }else add('kind','Nepodprta vrsta pregleda.');
 return issues;
}
function assertReview(kind,row,validDate){const issues=review(kind,row,validDate);if(issues.length)throw new Error(issues.map(i=>i.field+': '+i.message).join(' '));}
module.exports={review,assertReview};
