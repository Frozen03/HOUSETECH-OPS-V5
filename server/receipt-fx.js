'use strict';
const fx=require('../web/finance-fx'),{validDate}=require('./journal-date');
function receipt(source,edits,actor){
 const row={...source,...edits};
 const original=String(source.currency||'').trim().toUpperCase();
 const currency=String(row.currency||'').trim().toUpperCase();
 if(original&&original!==currency)throw Error('Valuta se razlikuje od izvirnika.');
 if(currency==='EUR'||!currency){
   const {fxDate,fxSource,fxRate,...rest}=row;
   return rest;
 }
 if(!validDate(row.date)||!validDate(edits.fxDate)||edits.fxDate>row.date||!String(edits.fxSource||'').trim()||String(edits.fxSource).length>200)
  throw Error('Vnesi vir in datum zgodovinskega tečaja do vključno datuma računa.');
 if(source.sourceFormat==='UBL'&&['net','vatAmount','amount'].some(k=>source[k]!=null&&Number(source[k])!==Number(String(row[k]).replace(',','.'))))throw Error('Zneski se razlikujejo od izvirnika UBL.');
 if(row.balanceDue!=null&&Number(row.balanceDue)!==Number(String(row.amount).replace(',','.')))throw Error('Delno plačani izvirnik zahteva ločeno preverjanje.');
 const values=fx.convert(row);
 values.fx.confirmedBy=actor;
 const {fxRate,fxDate,fxSource,balanceDue,...rest}=row;
 return {...rest,...values,balanceDue:values.amount};
}
function payment(d,t,body,by){
 if(t.type!=='out'||(t.currency||'EUR')!=='EUR'||body.fxConfirmed!==true||d.fx.bookedEUR!==d.amount)
   throw Error('Ročno potrdi celotno plačilo v EUR.');
 const result=fx.settle(d.fx.bookedEUR,t.amount,body.feeEUR);
 if(body.debitedEUR!==result.debitedEUR||body.bookedEUR!==result.bookedEUR)throw Error('Znesek se je spremenil. Ponovno preglej povezavo.');
 return {...result,confirmedBy:by,date:t.date};
}
function protectedRows(old,next){
 if(next.some(r=>!r||typeof r!=='object'))return false;
 const locked=r=>Boolean(r.fx||r.fxPayment||r.matchEvidence?.fxPayment);
 const before=old.filter(locked),ids=new Set(before.map(r=>r.id));
 const after=next.filter(r=>locked(r)||ids.has(r.id));
 return before.length===after.length&&before.every(r=>after.some(n=>n.id===r.id&&require('node:util').isDeepStrictEqual(n,JSON.parse(JSON.stringify(r)))));
}
module.exports={receipt,payment,protectedRows};
