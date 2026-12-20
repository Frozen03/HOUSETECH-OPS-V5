'use strict';
const {fingerprint}=require('./import-core');
const compact=v=>String(v||'').replace(/\s+/g,'').toUpperCase();
// A second statement may omit the bank's booking ID. Do not equate two distinct IDs.
function key(t){
 const ref=compact(t.reference),account=t.accountId||compact(t.accountIban);
 const partner=compact(t.iban)||compact(t.payerPayee);
 if(!account||!partner||!ref||/^(?:NOTPROVIDED|SI99|0+)$/.test(ref))return '';
 return JSON.stringify([account,t.date,Number(t.amount).toFixed(2),t.type,t.currency||'EUR',partner,ref,t.statementIndex||0]);
}
function index(rows){
 const exact=new Set(),groups=new Map();
 function add(t){
  exact.add(fingerprint(t));
  const k=key(t);
  if(k)groups.set(k,groups.get(k)===true||!t.transactionId);
 }
 function check(t){
  if(exact.has(fingerprint(t)))return 'exact';
  const k=key(t);
  return k&&groups.has(k)&&(!t.transactionId||groups.get(k))?'possible':'';
 }
 for(const t of rows)add(t);
 return {check,add};
}
module.exports={index};
