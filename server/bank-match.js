'use strict';
// Open, same-direction invoices only; full payment requires matching currency and outstanding amount.
const canonical=v=>String(v||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
const status=d=>String(d.status||'').trim().toLowerCase();
function eligible(d,direction,typeOf=d=>d.type){
 return !!d&&!d.bankTransactionId&&d.reviewed!==false&&!/storn|preklic|cancel|pregled|osnutek|draft/.test(status(d))&&(!['plačano','paid','poravnano'].includes(status(d))||(direction==='in'&&typeOf(d)==='advance'))&&(direction==='out'||['invoice','advance'].includes(typeOf(d)));
}
function evidence(t,d,{money=Number,paid=0}={}){
 const cents=v=>{const n=money(v);return Number.isFinite(n)?Math.round(n*100):NaN;};
 const gross=money(d.totals?.gross??d.amount??0);
 const due=t.type==='out'&&d.balanceDue!=null&&d.balanceDue!==''?money(d.balanceDue):gross;
 const remaining=due>=0&&due<=gross?cents(due)-cents(paid):NaN,txCents=cents(t.amount);
 const currency=String(d.currency||'EUR').toUpperCase(),sameCurrency=String(t.currency||'EUR').toUpperCase()===currency;
 const partial=!d.fx&&sameCurrency&&txCents>0&&txCents<remaining;
 const after=(partial||sameCurrency&&txCents===remaining)?(remaining-txCents)/100:null;
 const exactAmount=sameCurrency&&Number.isFinite(remaining)&&remaining===txCents&&txCents>0;
 const generated=t.type==='in'&&!d.importedOriginal?require('./upn-qr').si00Reference(d):null;
 const ref=canonical(t.reference),docRef=canonical(d.paymentReference||d.sklic||d.reference||d.upnReference||d.ref||generated),refHit=!!ref&&!!docRef&&ref===docRef;
 const no=String(d.no||'').trim(),hay=[t.reference,t.purpose,t.description].join(' ');
 const noHit=no.length>=3&&new RegExp('(^|[^A-Za-z0-9])'+no.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'($|[^A-Za-z0-9])','i').test(hay);
 const partner=t.type==='out'?d.supplier:d.customer?.name;
 const account=canonical(t.iban),documentIban=canonical(t.type==='out'?(d.iban||d.supplierIban):(d.customer?.iban||d.customer?.accountIban));
 const ibanHit=!!account&&!!documentIban&&account===documentIban,ibanConflict=!!account&&!!documentIban&&account!==documentIban;
 const foreign=!!d.fx&&t.type==='out'&&sameCurrency&&currency==='EUR';
 const partnerHit=!!partner&&canonical(partner)!==''&&canonical(t.payerPayee)===canonical(partner);
 const dateHit=!!d.date&&(t.date===d.date||t.date===d.dueDate);
 const signals=[];
 if(foreign&&partnerHit)signals.push('partner');
 if(foreign&&dateHit)signals.push('datum');
 if(exactAmount)signals.push('znesek');if(refHit)signals.push('sklic');if(noHit)signals.push('stevilka');if(ibanHit)signals.push('iban');
 return {partial,after,projectId:d.projectId||'',objectId:d.objectId||'',sourceFile:d.sourceFile||'',...(foreign?{fx:d.fx,partnerHit,dateHit,deltaEUR:(txCents-remaining)/100}:{}),id:d.id,label:no||'Brez številke',partner:String(partner||''),date:d.date||'',dueDate:d.dueDate||'',currency,remaining:Number.isFinite(remaining)?remaining/100:null,signals,exactAmount,refHit,noHit,ibanHit,ibanConflict,proven:!d.fx&&exactAmount&&(refHit||noHit)&&!ibanConflict,amountCents:txCents,reference:String(t.reference||'')};
}
function bothForeign(a,b){
 if(!a.fx||!b.fx)return 0;
 const score=c=>8*Number(c.refHit||c.noHit)+4*Number(c.partnerHit||c.ibanHit)+2*Number(c.dateHit)+Number(c.exactAmount);
 return score(b)-score(a)||Math.abs(a.deltaEUR)-Math.abs(b.deltaEUR);
}
function ranked(t,documents,options={}){
 return documents.filter(d=>eligible(d,t.type,options.typeOf)).map(d=>evidence(t,d,{money:options.money,paid:options.paid?.(d)||0})).filter(c=>c.remaining>0).sort((a,b)=>bothForeign(a,b)||Number(b.proven)-Number(a.proven)||Number(b.exactAmount)-Number(a.exactAmount)||b.signals.length-a.signals.length||a.label.localeCompare(b.label,'sl'));
}
function match(t,documents,options){
 if(!t||!(Number(t.amount)>0)||!['in','out'].includes(t.type))return {status:'none',match:null,candidates:[],evidence:null};
 const candidates=ranked(t,documents,options).filter(c=>c.exactAmount||c.refHit||c.noHit||c.ibanHit||c.partnerHit||c.dateHit);
 const proven=candidates.filter(c=>c.proven);
 // Ambiguous reference or invoice-number matches stay manual even when one has a known partner conflict.
 const plausible=candidates.filter(c=>c.exactAmount&&(c.refHit||c.noHit));
 if(proven.length===1&&plausible.length===1&&!candidates.some(c=>c.fx&&(c.refHit||c.noHit))){const p=proven[0];return {status:'auto',match:p,candidates,evidence:{signals:p.signals,documentId:p.id,documentNo:p.label,amountCents:p.amountCents,reference:p.reference}};}
 return {status:candidates.length?'review':'none',match:null,candidates,evidence:null};
}
// Settlement records change together with the matched transactions. The invoice's
// original gross and allocations stay intact, even on a partial settlement.
function settle(t,d,ev,by,automatic=false){
 if(!ev.exactAmount&&!ev.partial)throw Error('Znesek ni skladen s preostankom.');
 const grossCents=require('./import-core').bankCents(d.totals?.gross??d.amount);
 const proof={signals:automatic?ev.signals:['potrditev',...ev.signals],documentId:d.id,documentNo:ev.label,
   amountCents:ev.amountCents,reference:ev.reference,before:ev.remaining,after:ev.after,by};
 t[t.type==='in'?'linkedDocId':'linkedReceivedId']=d.id;
 t.matchStatus=automatic?'auto':'confirmed';
 t.matchEvidence=proof;
 d.bankPayments=[...(d.bankPayments||[]),{transactionId:t.id,amount:ev.amountCents/100,date:t.date}];
 d.paymentMatch={...proof,transactionId:t.id};
 d.remaining=ev.after;
 d.paidAmount=(grossCents-Math.round(ev.after*100))/100;
 d.status=ev.after?'Delno plačano':'Plačano';
 if(!ev.after){
   if(d.type!=='advance'||!d.paidDate)d.paidDate=d.bankPayments.map(p=>p.date).sort().at(-1);
   d.bankTransactionId=t.id;
 }
 return proof;
}
function protectedLinks(before,next,kind){
 const index=new Map(next.map(r=>[r?.id,r]));
 if(index.size!==next.length||next.some(r=>!r?.id))return false;
 const keys=kind==='transaction'?['linkedDocId','linkedReceivedId','matchEvidence']:['bankTransactionId','bankPayments','paymentMatch'];
 const immutable=kind==='transaction'?['type','amount','date','currency','accountId','reference','iban','importFingerprint','projectId','objectId','allocations']:
   ['status','paidDate','paidAt','paidAmount','remaining','amount','currency'];
 const same=(a,b,k)=>require('node:util').isDeepStrictEqual(a?.[k],b?.[k]);
 const old=new Map(before.map(r=>[r.id,r]));
 if(next.some(r=>keys.some(k=>!same(r,old.get(r.id),k)&&!!(r[k]||old.get(r.id)?.[k]))))return false;
 return before.every(r=>!keys.some(k=>r[k])||!!index.get(r.id)&&immutable.every(k=>same(r,index.get(r.id),k)));
}
module.exports={eligible,evidence,ranked,match,settle,protectedLinks};
