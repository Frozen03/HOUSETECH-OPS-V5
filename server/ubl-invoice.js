'use strict';
// Deliberately narrow local export. No transmission, signing or external validation.
const {validDate}=require('./journal-date');
const calc=require('../web/finance-calc');
const {normalizeIban,isValidReference}=require('./upn-qr');
const units=new Map(Object.entries({kos:'C62',kom:'C62',pcs:'C62',m:'MTR','m²':'MTK',m2:'MTK','m³':'MTQ',m3:'MTQ',kg:'KGM',h:'HUR',ura:'HUR',ur:'HUR',km:'KMT',kpl:'SET',l:'LTR',dan:'DAY'}));
const text=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const escape=v=>text(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const basic=(name,v,attrs='')=>'<cbc:'+name+attrs+'>'+escape(v)+'</cbc:'+name+'>';
const group=(name,value)=>'<cac:'+name+'>'+value+'</cac:'+name+'>';
const money=(name,n)=>basic(name,n.toFixed(2),' currencyID="EUR"');
const scheme=group('TaxScheme',basic('ID','VAT'));
const tax=(tag,rate,reverse,reason)=>group(tag,basic('ID',reverse?'AE':'S')+basic('Percent',reverse?0:rate)+
 (reason?basic('TaxExemptionReason',reason):'')+scheme);
function required(value,label){
 const v=text(value);
 if(typeof value!=='string'||!v||/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(v))throw Error('UBL · preveri '+label+'.');
 return v;
}

function party(tag,name,p,vat,vatRequired){
 const company=required(name,'naziv partnerja'),street=required(p.address,'naslov partnerja');
 const parts=required(p.post,'pošto partnerja').match(/^(\d{4})\s+(.+)$/);
 if(!parts||text(p.country??'SI').toUpperCase()!=='SI')throw Error('UBL · potrebna sta slovenska poštna številka in kraj.');
 const taxId=vat==null||vat===''?'':required(vat,'davčno številko partnerja').replace(/\s/g,'').toUpperCase();
 if((vatRequired&&!/^SI\d{8}$/.test(taxId))||(taxId&&!/^(SI)?\d{8}$/.test(taxId)))throw Error('UBL · preveri davčno številko partnerja.');
 const id=taxId&&!taxId.startsWith('SI')?group('PartyIdentification',basic('ID',taxId)):'';
 const address=group('PostalAddress',basic('StreetName',street)+basic('CityName',parts[2])+basic('PostalZone',parts[1])+group('Country',basic('IdentificationCode','SI')));
 const vatId=taxId.startsWith('SI')?group('PartyTaxScheme',basic('CompanyID',taxId)+scheme):'';
 return group(tag,group('Party',id+group('PartyName',basic('Name',company))+address+vatId+group('PartyLegalEntity',basic('RegistrationName',company))));
}

function paymentInfo(d,s){
 // Older issued records without an explicit method used the transfer shown on the PDF.
 if(text(d.payMethod??s.payMethod??'TRR').toUpperCase()!=='TRR')throw Error('UBL · podprto je samo nakazilo na TRR.');
 const ref=require('./finance-pdf').paymentReference(d);
 const aliases=[d.paymentReference,d.sklic,d.reference,d.upnReference].filter(v=>v!=null&&v!=='');
 const compact=v=>v.replace(/\s/g,'').toUpperCase();
 if(!ref||!isValidReference(ref)||aliases.some(v=>typeof v!=='string'||/[\x00-\x1f\x7f-\x9f]/.test(v)||compact(v)!==compact(ref)))
  throw Error('UBL · preveri sklic na izdanem računu.');
 let iban;
 try{iban=normalizeIban(required(s.iban,'IBAN'));}catch{throw Error('UBL · preveri IBAN na izdanem računu.');}
 return {iban,ref};
}

function period(d){
 const date=value=>typeof value==='string'&&validDate(value);
 if(!date(d.date)||!date(d.dueDate)||d.dueDate<d.date)throw Error('UBL · preveri datum izdaje in rok.');
 const start=d.serviceDate||d.serviceRange?.from||d.serviceFrom;
 const end=d.serviceRange?.to||d.serviceTo||start;
 if(!date(start)||!date(end)||end<start||d.serviceRangeOn===true&&!d.serviceRange?.to||
    d.serviceRange?.from&&d.serviceRange.from!==start||d.serviceFrom&&d.serviceFrom!==start||d.serviceTo&&d.serviceTo!==end)
  throw Error('UBL · preveri obdobje dobave.');
 return group('InvoicePeriod',basic('StartDate',start)+basic('EndDate',end));
}

// XML decimals cannot use exponential notation. Expand small numeric
// values only if all digits can be preserved at the PDF's precision.
function decimalText(value){
 if(typeof value==='number'&&value>0&&value<1e-6){
  const plain=value.toFixed(8);
  return Number(plain)===value?plain:'';
 }
 return text(value);
}
const decimal=v=>/^\d{1,12}(\.\d{1,8})?$/.test(decimalText(v));
function checkRow(r,i){
 const suffix=' pri postavki '+(i+1)+'.';
 if(!units.has(text(r.uom).toLowerCase()))throw Error('UBL · preveri mersko enoto'+suffix);
 if(!decimal(r.qty)||Number(r.qty)<=0||!decimal(r.price))throw Error('UBL · preveri količino in prodajno ceno'+suffix);
 if(r.discount!=null&&r.discount!==''&&(!decimal(r.discount)||Number(r.discount)>100))throw Error('UBL · preveri popust'+suffix);
 if(!decimal(r.vat)||r.advanceDeduction||r.taxCategory==='advance'||r.taxExemptionReason)
  throw Error('UBL · preveri DDV in morebitni odbitek avansa'+suffix);
 const tax=r.tax,rate=Number(r.vat);
 if(tax?.mode==='reverse'){
  if(rate!==0||tax.vat!==0||![9.5,22].includes(tax.underlyingRate)||
     !['construction','housing-installation'].includes(r.taxCategory)||
     r.underlyingRate!=null&&r.underlyingRate!==tax.underlyingRate)
   throw Error('UBL · preveri obravnavo po 76.a členu'+suffix);
  return;
 }
 if(![5,9.5,22].includes(rate)||r.reverseCharge||r.vatMode&&!['standard','mixed'].includes(r.vatMode)||
    tax!=null&&(typeof tax!=='object'||Array.isArray(tax)||!['standard','reduced','manual-reviewed'].includes(tax.mode)||
      !decimal(tax.vat)||Number(tax.vat)!==rate||tax.mode==='standard'&&rate!==22||tax.mode==='reduced'&&rate===22)||
    [r.rateBps,tax?.rateBps].some(b=>b!=null&&(!decimal(b)||Number(b)!==rate*100))||
    [r.underlyingRate,tax?.underlyingRate].some(v=>v!=null&&(!decimal(v)||Number(v)!==rate)))
  throw Error('UBL · preveri obračunani DDV in morebitni odbitek avansa'+suffix);
}

function checkTotals(saved,actual){
 const rates=saved?.vatBreakdown;
 if(!(actual.gross>0)||['net','vat','gross'].some(k=>saved?.[k]!==actual[k])||
    (saved.reverseChargeVat!=null||actual.reverseChargeVat!==0)&&saved.reverseChargeVat!==actual.reverseChargeVat||
    rates!=null&&(!Array.isArray(rates)||rates.length!==actual.vatBreakdown.length||actual.vatBreakdown.some(group=>{
     const row=rates.find(r=>r?.rate===group.rate&&!!r.reverseCharge===group.reverseCharge);
     return !row||(row.informativeVat??0)!==group.informativeVat||['net','vat','gross'].some(k=>row[k]!==group[k]);
    })))throw Error('UBL · vsote ali razčlenitev DDV se razlikujejo od izdanega računa.');
}

// Never infer a reverse charge from a zero rate. The same saved legal
// decision used by the PDF must cover this invoice and its actual bases.
function reverseClause(d,totals){
 const profile=d.taxProfile||{};
 const reverse=totals.vatBreakdown.filter(row=>row.reverseCharge);
 const invalid=()=>{throw Error('UBL · za 76.a člen manjka potrjen posnetek z ustreznimi partnerji in davčnimi osnovami.');};
 if(!reverse.length){
  if(d.vatMode==='reverse'||profile.construction76a||d.reverseCharge)invalid();
  return '';
 }
 const checked=require('./legal/snapshot').verifyDocumentSnapshot(d);
 const snapshot=checked.snapshot;
 if(profile.country!=='SI'||profile.construction76a!==true||profile.issuerStatus!=='regular-si'||
    profile.recipientStatus!=='regular-si'||d.customer.vatStatus&&d.customer.vatStatus!=='regular-si'||
    !checked.valid||!snapshot?.documentSha256||snapshot.documentKind!=='invoice'||snapshot.jurisdiction!=='SI'||
    !Array.isArray(snapshot.totalsByRate)||!Array.isArray(d.totals.vatBreakdown))invalid();
 const rule=snapshot.rules.find(row=>row.topic==='vat-reverse-charge-76a'&&row.status==='approved');
 const rates=snapshot.totalsByRate.filter(row=>row.regime==='REVERSE_CHARGE_76A');
 if(!rule?.clauseText||rates.length!==reverse.length||reverse.some(row=>{
  const saved=rates.find(bucket=>bucket.rateBps===row.rate*100);
  return !saved||saved.vatCents!==0||saved.netCents!==Math.round(row.net*100)||
    saved.informativeVatCents!==Math.round(row.informativeVat*100);
 }))invalid();
 return rule.clauseText;
}

function vatSummary(totals,clause){
 const groups=totals.vatBreakdown.filter(row=>!row.reverseCharge);
 if(clause){
  // UBL reports one AE subtotal, even when informative rates differ.
  const cents=totals.vatBreakdown.reduce((sum,row)=>sum+(row.reverseCharge?Math.round(row.net*100):0),0);
  groups.push({net:cents/100,vat:0,rate:0,reverseCharge:true});
 }
 return group('TaxTotal',money('TaxAmount',totals.vat)+groups.map(r=>group('TaxSubtotal',
  money('TaxableAmount',r.net)+money('TaxAmount',r.vat)+tax('TaxCategory',r.rate,r.reverseCharge,r.reverseCharge&&clause))).join(''));
}

function displayRows(d,totals){
 const view=require('../web/invoice-display').project(d);
 let rows=view.items.filter(r=>r.type!=='section');
 if(d.billingMode==='summary'){
  // Match the PDF. If tax treatment varies, read the public labels from
  // the verified attachment in invoice order, never from the journal.
  const snapshot=require('./invoice-attachment').verify(d);
  if(view.mode!=='summary')rows=rows.map((item,i)=>{
   const [part,index]=snapshot.order[i],row=snapshot[part][index];
   return {qty:row.qty,price:row.price,vat:item.vat,tax:item.tax,uom:row.uom,name:row.description};
  });
 }
 if(view.mode==='summary'||view.mode==='sections')rows.forEach(checkRow);
 checkTotals(totals,calc.issuedDocumentTotals(rows));
 return rows;
}

function line(r,i){
 const unit=units.get(text(r.uom).toLowerCase()),rate=Number(r.vat);
 const label=required(r.name||r.desc,'naziv postavke '+(i+1)),net=calc.lineNetCents(r),before=calc.lineNetCents({...r,discount:0});
 if(before===null||net===null||net>before)throw Error('UBL · neveljaven popust.');
 const allowance=before===net?'':group('AllowanceCharge',basic('ChargeIndicator','false')+basic('AllowanceChargeReason','Popust')+money('Amount',(before-net)/100));
 const item=group('Item',basic('Name',label)+tax('ClassifiedTaxCategory',rate,r.tax?.mode==='reverse'));
 return group('InvoiceLine',basic('ID',i+1)+basic('InvoicedQuantity',decimalText(r.qty),' unitCode="'+unit+'"')+
   money('LineExtensionAmount',net/100)+allowance+item+group('Price',basic('PriceAmount',decimalText(r.price),' currencyID="EUR"')));
}

function invoice(d){
 if(!d||d.type!=='invoice'||d.external||d.importedOriginal||d.externalReferenceOnly||
    !['Izdano','Plačano','Delno plačano','Poslano','Zapadlo','Arhivirano'].includes(d.status)||!text(d.no))
  throw Error('UBL · izberi izdan račun iz aplikacije.');
 const s=d.settingsSnapshot||{},buyer=d.customer||{},profile=d.taxProfile||{};
 if((d.currency??'EUR')!=='EUR'||(profile.country??'SI')!=='SI'||
    profile.issuerStatus&&profile.issuerStatus!=='regular-si'||d.advanceDocIds!=null&&(!Array.isArray(d.advanceDocIds)||d.advanceDocIds.length)||
    !['standard','mixed','reverse'].includes(d.vatMode??'standard'))
  throw Error('UBL · podprti so slovenski računi v EUR z obračunanim DDV ali potrjenim 76.a členom brez odbitkov avansov.');
 if(!['all','selected','summary','sections'].includes(d.billingMode??'all'))throw Error('UBL · neznan način prikaza postavk.');
 const invoicePeriod=period(d);
 const {iban,ref}=paymentInfo(d,s);
 const buyerTax=buyer.vatPayer||[buyer.vatStatus,profile.recipientStatus].some(v=>v==='regular-si'||v==='atypical');
 const partners=party('AccountingSupplierParty',s.companyName,s,s.companyVat,true)+party('AccountingCustomerParty',buyer.name,buyer,buyer.vatId,buyerTax);
 if(!Array.isArray(d.items)||d.items.some(i=>!i||typeof i!=='object'||Array.isArray(i)))throw Error('UBL · preveri postavke računa.');
 const original=d.items.filter(i=>i.type!=='section');
 if(!original.length||original.length>500)throw Error('UBL · zahtevanih je od 1 do 500 postavk.');
 original.forEach(checkRow);
 // Bank allocations settle the receivable later. They must never change
 // the issued amount, terms, or the XML downloaded again for that invoice.
 const totals=calc.issuedDocumentTotals(original);
 checkTotals(d.totals,totals);
 const clause=reverseClause(d,totals);
 const rows=displayRows(d,totals);
 const lines=rows.map(line).join('');
 const header=basic('UBLVersionID','2.1')+basic('CustomizationID','urn:cen.eu:en16931:2017')+basic('ID',required(d.no,'številko'))+
   basic('IssueDate',d.date)+basic('DueDate',d.dueDate)+basic('InvoiceTypeCode','380')+basic('DocumentCurrencyCode','EUR')+invoicePeriod;
 const payment=group('PaymentMeans',basic('PaymentMeansCode','30')+basic('PaymentID',ref)+group('PayeeFinancialAccount',basic('ID',iban)));
 const vat=vatSummary(totals,clause);
 const total=group('LegalMonetaryTotal',money('LineExtensionAmount',totals.net)+money('TaxExclusiveAmount',totals.net)+money('TaxInclusiveAmount',totals.gross)+money('PayableAmount',totals.gross));
 const xml='<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">'+
   header+partners+payment+vat+total+lines+'</Invoice>';
 const check=require('./invoice-analysis').ubl(xml);
 if(check.no!==d.no||check.amount!==totals.gross||check.reference!==ref||check.iban!==iban||check.items.length!==rows.length)throw Error('UBL · kontrolno branje ni uspelo.');
 return xml;
}
module.exports={invoice};
