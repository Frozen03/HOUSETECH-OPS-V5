'use strict';
// Shared review rules: missing values must never silently become zero.
const present=v=>typeof v==='string'?v.trim()!=='':typeof v==='number'&&Number.isFinite(v);
const numeric=v=>typeof v==='number'?Number.isFinite(v):typeof v==='string'&&/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(v.trim())&&Number.isFinite(Number(v));
function review(kind,row,validDate=require('./journal-date').validDate){
 row=row&&typeof row==='object'&&!Array.isArray(row)?row:{};
 const issues=[];
 const add=(field,message)=>issues.push({field,message,severity:'error'});
 const required=k=>{if(typeof row[k]!=='string'||!present(row[k]))add(k,'Obvezen podatek.');};
 const positive=k=>{if(!numeric(row[k])||Number(row[k])<=0)add(k,'Vnesi veljavno pozitivno količino ali znesek.');};
 const nonnegative=k=>{if(!numeric(row[k])||Number(row[k])<0)add(k,'Vnesi veljaven nenegativen znesek.');};
 if(kind==='issued-documents'){
  ['customerName','no','type'].forEach(required);
  if(!validDate(row.date))add('date','Neveljaven datum izdaje.');
  if(!Object.hasOwn(require('./issued-document-import').TYPES,row.type))add('type','Neznana vrsta dokumenta.');
  for(const field of ['net','vatAmount','amount'])if(!numeric(row[field]))add(field,'Vnesi znesek z izvirnika.');
  if(['net','vatAmount','amount'].every(k=>numeric(row[k]))&&Math.abs(Number(row.net)+Number(row.vatAmount)-Number(row.amount))>0.02000001)add('amount','Preveri vsoto na izvirniku.');
 }else if(kind==='received'){
  ['supplier','no'].forEach(required);
  if(Object.hasOwn(row,'documentKind')&&!['invoice','receipt'].includes(row.documentKind))add('documentKind','Izberi račun ali blagajniški račun. Preveri vrsto na izvirniku.');
  if(Object.hasOwn(row,'currency')&&row.currency!=='EUR')add('currency','Preveri valuto izvirnika. Pri tuji valuti v pregledu potrdi zgodovinski tečaj, datum in vir.');
  if(present(row.serviceDate)&&!validDate(row.serviceDate))add('serviceDate','Neveljaven datum storitve.');
  if(!validDate(row.date))add('date','Neveljaven datum izdaje.');
  if(present(row.dueDate)&&!validDate(row.dueDate))add('dueDate','Neveljaven rok plačila.');
  ['net','vatAmount','amount'].forEach(nonnegative);
  if(['net','vatAmount','amount'].every(k=>numeric(row[k]))&&Math.abs(Number(row.net)+Number(row.vatAmount)-Number(row.amount))>0.02000001)add('amount','Osnova + DDV se ne ujema s skupnim zneskom.');
 }else if(kind==='catalog'){
  ['name','uom'].forEach(required);nonnegative('proposedPrice');
  if(!['MATERIAL','STORITVE','DELO','MERITVE','PROGRAMIRANJE','PREVOZ','OSTALO'].includes(row.kind))add('kind','Neveljavna vrsta postavke.');
 }else if(kind==='document-line'||kind==='pzi'||kind==='material'){
  if(![row.name,row.description].some(v=>typeof v==='string'&&v.trim()))add('name','Manjka naziv postavke.');
  required('uom');positive('qty');
  if(kind!=='material')nonnegative('price');
  for(const field of ['discount','vat'])if(Object.hasOwn(row,field)&&(!numeric(row[field])||Number(row[field])<0||Number(row[field])>100))add(field,'Vnesi odstotek od 0 do 100.');
 }else if(kind==='stock-merge'){
  required('name');required('uom');
  if(!numeric(row.qty))add('qty','Preveri izvorno zalogo. Evidentirano stanje mora biti veljavno število.');
  if(row.price!=null)nonnegative('price');
  if(row.countedQty!=null&&row.countedQty!=='')nonnegative('countedQty');
 }else if(kind==='bank'){
  if(!validDate(row.date))add('date','Neveljaven datum transakcije.');
  positive('amount');if(!['in','out'].includes(row.type))add('type','Izberi priliv ali odliv.');
  if(typeof row.currency!=='string'||! /^[A-Z]{3}$/.test(row.currency))add('currency','Neveljavna valuta.');
 }else if(kind==='settlement'){
  required('description');positive('qty');nonnegative('price');
 }else if(kind==='customers'){
  required('name');if(present(row.email)&&!/^\S+@\S+\.\S+$/.test(row.email))add('email','Neveljaven e-poštni naslov.');
 }else add('kind','Nepodprta vrsta pregleda.');
 return issues;
}
function assertReview(kind,row,validDate){const issues=review(kind,row,validDate);if(issues.length)throw Object.assign(new Error(issues.map(i=>i.field+': '+i.message).join(' ')),{issues});}
const CONTEXT_FIELDS=['partOfConstruction','issuerStatus','paymentReceivedDate','originalDocNumber','originalRuleVersion','customerVatId','fursStatus','propertyAddress','supplyType','customerCountry','isInvestor','isSubcontractor','permanentResidence','buildingType','areaM2','workType','materialSharePct'];
function ownRow(row,key){return row!==null&&typeof row==='object'&&Object.prototype.hasOwnProperty.call(row,key)?row[key]:undefined;}
function legalOptionsFor(row,legalOptions){
 const extra=legalOptions!==null&&typeof legalOptions==='object'&&!Array.isArray(legalOptions)?legalOptions:{};
 const options={};
 ['jurisdiction','taxJurisdiction','currency','language','date','context','sourcesDir','sourcePath','netCents','rateBps'].forEach(key=>{
  if(Object.prototype.hasOwnProperty.call(extra,key))options[key]=extra[key];
 });
 if(!Object.prototype.hasOwnProperty.call(options,'date')){const date=ownRow(row,'date');if(typeof date==='string')options.date=date;}
 if(!Object.prototype.hasOwnProperty.call(options,'jurisdiction')){const jurisdiction=ownRow(row,'jurisdiction')??ownRow(row,'country');options.jurisdiction=jurisdiction===undefined?'SI':jurisdiction;}
 for(const key of ['taxJurisdiction','currency','language'])if(!Object.hasOwn(options,key)&&ownRow(row,key)!==undefined)options[key]=row[key];
 if(!Object.prototype.hasOwnProperty.call(options,'context')){
  const context={};let any=false;
  if(row!==null&&typeof row==='object'){
   for(const key of CONTEXT_FIELDS){if(Object.prototype.hasOwnProperty.call(row,key)){context[key]=row[key];any=true;}}
   if(!any&&Object.prototype.hasOwnProperty.call(row,'paidDate')&&typeof row.paidDate==='string'){context.paymentReceivedDate=row.paidDate;any=true;}
  }
  if(any)options.context=context;
 }
 return options;
}
function reviewWithLegal(kind,row,validDate,legalOptions){
 const issues=review(kind,row,validDate).map(issue=>({field:issue.field,message:issue.message,severity:issue.severity}));
 const advisory=require('./legal/advisory').legalContext(kind,legalOptionsFor(row,legalOptions));
 const parts=[];
 if(advisory.uncertainty)parts.push(advisory.uncertainty);
 if(issues.length)parts.push(issues.map(issue=>issue.field+': '+issue.message).join(' '));
 const uncertainty=parts.join(' ');
 const requiresReview=issues.length>0||advisory.requiresReview!==false||advisory.canIssue!==true||advisory.ok!==true;
 return Object.freeze({ok:!requiresReview,issues,advisory,requiresReview,source:advisory.source,excerpt:advisory.excerpt,uncertainty});
}
module.exports={review,assertReview,reviewWithLegal,present,numeric};
