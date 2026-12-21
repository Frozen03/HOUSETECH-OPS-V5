'use strict';
const {fingerprint,bankCents}=require('./import-core');
const compact=v=>String(v||'').replace(/\s+/g,'').toUpperCase();
// A second statement may omit the bank's booking ID. Do not equate two distinct IDs.
function key(t){
 const ref=compact(t.reference),account=t.accountId||compact(t.accountIban);
 const partner=compact(t.iban)||compact(t.payerPayee);
 if(!account||!partner||!ref||/^(?:NOTPROVIDED|SI99|0+)$/.test(ref))return '';
 return JSON.stringify([account,t.date,Number(t.amount).toFixed(2),t.type,t.currency||'EUR',partner,ref,t.statementIndex||0]);
}
function index(rows){
 const exact=new Map(),groups=new Map();
 function add(t){
  exact.set(fingerprint(t),t);
  const k=key(t);
  if(k)groups.set(k,groups.get(k)===true||!t.transactionId);
 }
 function check(t){
  const previous=exact.get(fingerprint(t));
  if(previous){
   if(t.transactionId&&(t.date!==previous.date||bankCents(t.amount)!==bankCents(previous.amount)))
     throw Error('Pri isti oznaki bančne knjižbe se razlikuje znesek ali datum. Preveri prekrivajoča se izpiska.');
   return 'exact';
  }
  const k=key(t);
  return k&&groups.has(k)&&(!t.transactionId||groups.get(k))?'possible':'';
 }
 for(const t of rows)add(t);
 return {check,add};
}
module.exports={index};
