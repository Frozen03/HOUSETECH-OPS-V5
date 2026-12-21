'use strict';
const {rows,cell,cents,iso}=require('./pdf-layout');
const fail=()=>{throw new Error('PDF izpisek nima zanesljivo prepoznane strukture ali se transakcije ne ujemajo s kontrolnimi zneski. Uporabi camt.053/CSV ali preveri izvirnik.');};
function parse(pages){
 if(!pages.length)return fail();
 const head=rows(pages[0],612);
 const header=head.find(r=>/izpis\s+prometa\s+in\s+stanje/i.test(r.text));if(!header)return fail();
 const balanceDate=iso(header.text),accountRow=head.find(r=>/št\.\s*računa\s+v\s+IBAN/i.test(r.text));
 const accountIban=accountRow&&cell(accountRow,190,325).replace(/\s/g,'').match(/SI\d{17}/)?.[0];
 const get=re=>{const r=head.find(r=>re.test(cell(r,320,500)));return r?cents(cell(r,500)):null;};
 const opening=get(/predhodno\s+stanje/i),debit=get(/promet\s+v\s+breme/i),credit=get(/promet\s+v\s+dobro/i),closing=get(/novo\s+stanje/i);
 if(!accountIban||!balanceDate||[opening,debit,credit,closing].some(n=>n===null)||debit<0||credit<0||opening+credit-debit!==closing)return fail();
 const transactions=[];
 for(const page of pages){
  const rr=rows(page,612);
  const sections=rr.map((r,i)=>({i,type:/^PRILIVI$/i.test(cell(r,40,230))?'in':/^ODLIVI$/i.test(cell(r,40,230))?'out':''})).filter(s=>s.type);
  if(!sections.length)return fail();
  for(const [index,section] of sections.entries()){
   const stop=sections[index+1]?.i??rr.length;
   const count=Number(rr[section.i].text.match(/skupaj\s+nalogov\s*:\s*(\d+)/i)?.[1]);
   if(!Number.isInteger(count)||count>500)return fail();
   const table=rr.findIndex((r,i)=>i>section.i&&i<stop&&/dat\.\s*knjiž/i.test(r.text)&&/znesek/i.test(r.text));if(table<0)return fail();
   const end=rr.findIndex((r,i)=>i>table&&i<stop&&/^skupaj:/i.test(cell(r,365,500)));if(end<0)return fail();
   let subtotal=0,found=0;
   for(let i=table+1;i<end;i++){
    const r=rr[i],date=iso(cell(r,40,95)),transactionId=cell(r,95,235),amount=cents(cell(r,510));
    if(!date||!/^\d{5,}$/.test(transactionId)||amount===null||amount===0)continue;
    const next=rr[i+1];if(!next||!iso(cell(next,40,95)))return fail();
    const valueDate=iso(cell(next,40,95)),iban=cell(next,95,235).replace(/\s/g,'')||cell(next,40,235).match(/[A-Z]{2}\d{13,32}/)?.[0]||'',purpose=cell(r,235,395),payerPayee=cell(next,235,395),reference=[cell(r,395,510),cell(next,395,510)].filter(Boolean).join(' ');
    transactions.push({date,valueDate,transactionId,amount:Math.abs(amount)/100,type:section.type,iban,purpose,payerPayee,reference,accountIban,currency:'EUR',bankName:'Delavska hranilnica'});
    subtotal+=Math.abs(amount);found++;i++;
   }
   if(found!==count||subtotal!==Math.abs(cents(cell(rr[end],510))??-1))return fail();
  }
 }
 if(transactions.filter(t=>t.type==='in').reduce((s,t)=>s+Math.round(t.amount*100),0)!==credit||transactions.filter(t=>t.type==='out').reduce((s,t)=>s+Math.round(t.amount*100),0)!==debit)return fail();
 const controls=transactions.every(t=>t.date===balanceDate)?{
   openingBalance:opening/100,openingDate:balanceDate,completeThrough:balanceDate,
   statementTotals:{inflow:credit/100,outflow:debit/100,transactionCount:transactions.length}
 }:{};
 return {transactions,accounts:[{accountIban,currency:'EUR',bankName:'Delavska hranilnica',type:'bank',closingBalance:closing/100,balanceDate,...controls}]};
}
module.exports={parse};
