'use strict';
// Deliberately narrow local export. No transmission, signing or external validation.
const {validDate}=require('./journal-date');
const calc=require('../web/finance-calc');
const {normalizeIban,isValidReference}=require('./upn-qr');
const units=new Map(Object.entries({kos:'C62',kom:'C62',pcs:'C62',m:'MTR','m²':'MTK',m2:'MTK','m³':'MTQ',m3:'MTQ',kg:'KGM',h:'HUR',ura:'HUR',ur:'HUR',km:'KMT',kpl:'SET',l:'LTR',dan:'DAY'}));
const text=v=>String(v??'').trim();
const escape=v=>text(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const basic=(name,v,attrs='')=>'<cbc:'+name+attrs+'>'+escape(v)+'</cbc:'+name+'>';
const group=(name,value)=>'<cac:'+name+'>'+value+'</cac:'+name+'>';
const money=(name,n)=>basic(name,n.toFixed(2),' currencyID="EUR"');
const scheme=group('TaxScheme',basic('ID','VAT'));
const tax=(tag,rate)=>group(tag,basic('ID','S')+basic('Percent',rate)+scheme);
function required(value,label){
 const v=text(value);
 if(!v||/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(v))throw Error('UBL · preveri '+label+'.');
 return v;
}
function party(tag,name,p,vat){
 const company=required(name,'naziv partnerja'),street=required(p.address,'naslov partnerja');
 const parts=text(p.post).match(/^(\d{4})\s+(.+)$/);
 if(!parts||text(p.country||'SI').toUpperCase()!=='SI')throw Error('UBL · potrebna sta slovenska poštna številka in kraj.');
 const taxId=text(vat).replace(/\s/g,'').toUpperCase();
 if(tag==='AccountingSupplierParty'&&!/^SI\d{8}$/.test(taxId)||taxId&&!/^(SI)?\d{8}$/.test(taxId))throw Error('UBL · preveri davčno številko partnerja.');
 const id=taxId&&!taxId.startsWith('SI')?group('PartyIdentification',basic('ID',taxId)):'';
 const address=group('PostalAddress',basic('StreetName',street)+basic('CityName',parts[2])+basic('PostalZone',parts[1])+group('Country',basic('IdentificationCode','SI')));
 const vatId=taxId.startsWith('SI')?group('PartyTaxScheme',basic('CompanyID',taxId)+scheme):'';
 return group(tag,group('Party',id+group('PartyName',basic('Name',company))+address+vatId+group('PartyLegalEntity',basic('RegistrationName',company))));
}
function invoice(d){
 if(!d||d.type!=='invoice'||d.external||d.importedOriginal||!['Izdano','Plačano','Poslano','Zapadlo'].includes(d.status)||!text(d.no))
  throw Error('UBL · izberi izdan račun iz aplikacije.');
 if((d.currency||'EUR')!=='EUR'||(d.taxProfile?.country||'SI')!=='SI'||d.advanceDocIds?.length||d.vatMode&&d.vatMode!=='standard')
  throw Error('UBL · podprti so slovenski računi v EUR z obračunanim DDV brez odbitkov avansov.');
 if(!validDate(d.date)||!validDate(d.dueDate)||d.dueDate<d.date)throw Error('UBL · preveri datum izdaje in rok.');
 const rows=(d.items||[]).filter(i=>i.type!=='section');
 if(!rows.length||rows.length>500)throw Error('UBL · zahtevanih je od 1 do 500 postavk.');
 const s=d.settingsSnapshot||{},buyer=d.customer||{};
 const ref=require('./finance-pdf').paymentReference(d);
 if(!ref||!isValidReference(ref))throw Error('UBL · preveri sklic.');
 let iban;
 try{iban=normalizeIban(s.iban);}catch{throw Error('UBL · preveri IBAN na izdanem računu.');}
 const totals=calc.issuedDocumentTotals(rows);
 if(totals.gross<=0||['net','vat','gross'].some(k=>d.totals?.[k]!==totals[k]))throw Error('UBL · vsote se razlikujejo od izdanega računa.');
 const lines=rows.map((r,i)=>{
  const unit=units.get(text(r.uom).toLowerCase()),rate=Number(r.vat);
  if(!unit||![5,9.5,22].includes(rate)||r.advanceDeduction||r.reverseCharge||r.tax?.mode==='reverse'||![r.qty,r.price].every(n=>/^\d{1,12}(\.\d{1,8})?$/.test(text(n))))
   throw Error('UBL · preveri enoto, ceno, količino in DDV postavke '+(i+1)+'.');
  const label=required(r.name||r.desc,'naziv postavke '+(i+1)),net=calc.lineNetCents(r),before=calc.lineNetCents({...r,discount:0});
  if(before===null||net===null||net>before)throw Error('UBL · neveljaven popust.');
  const allowance=before===net?'':group('AllowanceCharge',basic('ChargeIndicator','false')+basic('AllowanceChargeReason','Popust')+money('Amount',(before-net)/100));
  const detail=text(r.description||r.desc);
  const item=group('Item',(detail&&detail!==label?basic('Description',required(detail,'opis')):'')+basic('Name',label)+tax('ClassifiedTaxCategory',rate));
  return group('InvoiceLine',basic('ID',i+1)+basic('InvoicedQuantity',r.qty,' unitCode="'+unit+'"')+money('LineExtensionAmount',net/100)+allowance+item+group('Price',basic('PriceAmount',r.price,' currencyID="EUR"')));
 }).join('');
 const start=d.serviceFrom||d.serviceDate,end=d.serviceTo||d.serviceDate||start;
 if(!validDate(start)||!validDate(end)||end<start)throw Error('UBL · preveri obdobje dobave.');
 const header=basic('UBLVersionID','2.1')+basic('CustomizationID','urn:cen.eu:en16931:2017')+basic('ID',required(d.no,'številko'))+
   basic('IssueDate',d.date)+basic('DueDate',d.dueDate)+basic('InvoiceTypeCode','380')+basic('DocumentCurrencyCode','EUR')+
   group('InvoicePeriod',basic('StartDate',start)+basic('EndDate',end));
 const partners=party('AccountingSupplierParty',s.companyName,s,s.companyVat)+party('AccountingCustomerParty',buyer.name,buyer,buyer.vatId);
 const payment=group('PaymentMeans',basic('PaymentMeansCode','30')+basic('PaymentID',ref)+group('PayeeFinancialAccount',basic('ID',iban)));
 const vat=group('TaxTotal',money('TaxAmount',totals.vat)+totals.vatBreakdown.map(r=>group('TaxSubtotal',money('TaxableAmount',r.net)+money('TaxAmount',r.vat)+tax('TaxCategory',r.rate))).join(''));
 const total=group('LegalMonetaryTotal',money('LineExtensionAmount',totals.net)+money('TaxExclusiveAmount',totals.net)+money('TaxInclusiveAmount',totals.gross)+money('PayableAmount',totals.gross));
 const xml='<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">'+
   header+partners+payment+vat+total+lines+'</Invoice>';
 const check=require('./invoice-analysis').ubl(xml);
 if(check.no!==d.no||check.amount!==totals.gross||check.items.length!==rows.length)throw Error('UBL · kontrolno branje ni uspelo.');
 return xml;
}
module.exports={invoice};
