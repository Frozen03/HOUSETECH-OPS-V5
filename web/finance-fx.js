'use strict';
(function(root){
 const supported=new Set('USD GBP CHF CAD AUD CZK PLN HUF CNY JPY SEK NOK DKK NZD RON TRY HKD SGD INR ZAR KRW MXN BRL ILS ISK THB IDR PHP MYR'.split(' '));
 function scaled(input,places){
  const value=String(input??'').trim().replace(',','.');
  if(!/^\d{1,10}(?:\.\d+)?$/.test(value)||(value.split('.')[1]||'').length>places)throw Error('Preveri zneske in natančnost tečaja.');
  const [whole,fraction='']=value.split('.');
  return BigInt(whole+fraction.padEnd(places,'0'));
 }
 function convert(row){
  const currency=String(row.currency||'').trim().toUpperCase();
  if(!supported.has(currency))throw Error('Preveri podprto izvirno valuto.');
  const rate=scaled(row.fxRate,8),amount=scaled(row.amount,2),net=scaled(row.net,2),vat=scaled(row.vatAmount,2);
  if(rate<=0n||amount<=0n||net+vat!==amount)throw Error('Preveri pozitivni tečaj in vsoto izvirnika.');
  const cents=v=>(v*100000000n+rate/2n)/rate;
  const total=cents(amount),base=cents(net);
  if(total>999999999999n||total===0n)throw Error('Preveri preračunani znesek.');
  return {currency:'EUR',amount:Number(total)/100,net:Number(base)/100,vatAmount:Number(total-base)/100,
    fx:{currency,amount:Number(amount)/100,net:Number(net)/100,vatAmount:Number(vat)/100,rate:Number(rate)/1e8,
      date:row.fxDate,source:String(row.fxSource||'').trim(),bookedEUR:Number(total)/100}};
 }
 // An outgoing payment includes the fee. Positive variance means more EUR spent.
 function settle(booked,debited,fee){
  const cost=scaled(booked,2),total=scaled(debited,2),charge=scaled(fee,2);
  if(total<=charge||cost<=0n)throw Error('Provizija mora biti nižja od celotnega odliva.');
  return {bookedEUR:Number(cost)/100,paidEUR:Number(total-charge)/100,feeEUR:Number(charge)/100,
    differenceEUR:Number(total-charge-cost)/100,debitedEUR:Number(total)/100};
 }
 const api={convert,settle};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.HTFinanceFX=api;
})(globalThis);
