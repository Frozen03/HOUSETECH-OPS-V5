'use strict';
// Extraction is evidence for review only. Never posts transactions or prices.
const {validDate}=require('./journal-date');
const one=(node,key)=>{
 const matches=node?.children.filter(n=>n.name===key)||[];
 return matches.length===1?matches[0]:null;
};
const field=(node,...keys)=>keys.reduce(one,node)?.text.trim()||'';
function decimal(raw){
 const s=String(raw??'').trim().replace(/\s/g,'');
 const v=s.includes(',')&&s.lastIndexOf(',')>s.lastIndexOf('.')?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');
 return /^-?\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(Number(v))?Number(v):null;
}
function ubl(text){
 const doc=require('./import-files').xmlRoot(text),party=one(one(doc,'AccountingSupplierParty'),'Party');
 const total=one(doc,'LegalMonetaryTotal'),tax=one(doc,'TaxTotal'),payment=one(doc,'PaymentMeans');
 const currency=field(doc,'DocumentCurrencyCode');
 const amount=(node,key)=>{
  const el=one(node,key);
  if(el?.attrs.currencyID&&el.attrs.currencyID!==currency)throw Error('Zneski XML imajo različne valute.');
  return decimal(el?.text);
 };
 const rows=doc.children.filter(n=>n.name==='InvoiceLine');
 if(rows.length>500)throw Object.assign(Error('Največ 500 postavk na prejeti račun.'),{code:'IMPORT_LIMIT'});
 const items=rows.map(r=>{
  const product=one(r,'Item'),qty=one(r,'InvoicedQuantity');
  return {name:field(product,'Name')||field(product,'Description'),qty:decimal(qty?.text),uom:qty?.attrs.unitCode||'',
   price:amount(one(r,'Price'),'PriceAmount'),vat:decimal(field(product,'ClassifiedTaxCategory','Percent')),net:amount(r,'LineExtensionAmount')};
 });
 return {sourceFormat:'UBL',documentKind:'invoice',supplier:field(party,'PartyLegalEntity','RegistrationName')||field(party,'PartyName','Name'),
  vatId:field(party,'PartyTaxScheme','CompanyID'),no:field(doc,'ID'),date:field(doc,'IssueDate'),dueDate:field(doc,'DueDate')||field(payment,'PaymentDueDate'),
  serviceDate:field(doc,'Delivery','ActualDeliveryDate'),currency,net:amount(total,'TaxExclusiveAmount'),vatAmount:amount(tax,'TaxAmount'),
  amount:amount(total,'TaxInclusiveAmount'),balanceDue:amount(total,'PayableAmount'),reference:field(payment,'PaymentID'),
  iban:field(payment,'PayeeFinancialAccount','ID'),items};
}
function date(value){
 const normalized=value?.replace(/^(\d\d?)[.\/-](\d\d?)[.\/-](\d{4})$/,(_,d,m,y)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
 return validDate(normalized)?normalized:'';
}
function parse(text,legacy={}){
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&x.length<1500);
 const warnings=[];
 function get(re,label){
  const values=[...new Set(lines.map(l=>re.exec(l)?.[1]?.trim()).filter(Boolean))];
  if(values.length>1)warnings.push('Več vrednosti za '+label+'.');
  return values.length===1?values[0]:'';
 }
 const money=(prefix,label)=>decimal(get(new RegExp('^(?:'+prefix+')\\s*[:=]?\\s*(?:[A-Z]{3}|€)?\\s*(-?[\\d., ]+)\\s*(?:[A-Z]{3}|€)?$','i'),label));
 const currencies=[...new Set((text.match(/€|\b(?:EUR|CHF|GBP|USD|CAD|AUD|CZK|PLN|HUF|CNY|JPY|SEK|NOK|DKK)\b/g)||[]).map(x=>x==='€'?'EUR':x))];
 const no=get(/^(?:številka(?: računa)?|št\.|račun(?: št\.?)?|invoice(?: number| no\.?)?|rechnung(?:snummer|s[- ]?nr\.?)?|fattura(?: n\.?)?|broj računa|receipt(?: no\.?)?)\s*[:#]?\s*([A-Z0-9][A-Z0-9_./ -]*\d[A-Z0-9_./ -]*)$/i,'številko');
 const issued=get(/^(?:datum(?: računa| izdaje)?|izdano|invoice date|issue date|rechnungsdatum|datum izdavanja|data fattura)\s*:?\s*([\d./-]+)$/i,'datum izdaje');
 const due=get(/^(?:rok plačila|zapade|datum zapadlosti|due date|fällig am|zahlbar bis|dospijeće|scadenza)\s*:?\s*([\d./-]+)$/i,'zapadlost');
 const service=get(/^(?:datum storitve|datum opravljene storitve|service date|leistungsdatum|datum dobave)\s*:?\s*([\d./-]+)$/i,'datum storitve');
 const supplier=get(/^(?:dobavitelj|izdajatelj|supplier|vendor|lieferant|fornitore)\s*:\s*(.+)$/i,'dobavitelja');
 const items=[];
 for(const line of lines){
  const m=line.match(/^(.+?)\s+([\d.,]+)\s+(kos|kom|kpl|m²|m2|m|h|km|kg|pcs|stk)\s+([\d.,]+)\s+([\d.,]+)\s*%\s+([\d.,]+)(?:\s+EUR)?$/i);
  if(m&&items.length<500)items.push({name:m[1],qty:decimal(m[2]),uom:m[3],price:decimal(m[4]),vat:decimal(m[5]),net:decimal(m[6])});
 }
 const net=money('osnova|skupaj brez ddv|net(?: total)?|netto(?:betrag)?|subtotal|imponibile','osnovo');
 const vatAmount=money('(?:skupaj )?(?:ddv|vat|mwst\\.?|ust\\.?|pdv|iva|tax)(?:\\s*\\d+(?:[,.]\\d+)?\\s*%)?','DDV');
 const amount=money('skupaj z ddv|skupaj|grand total|total(?: incl\\.? vat)?|gesamtbetrag|brutto|ukupno|totale','skupni znesek');
 const balanceDue=money('za plačilo|amount due|balance due|zu zahlen','za plačilo');
 const documentKind=/\b(?:predračun|proforma|angebot|ponudba)\b/i.test(text)?'proforma':/\b(?:dobropis|credit note|gutschrift)\b/i.test(text)?'credit':/\b(?:receipt|blagajniški račun|kassenbon)\b/i.test(text)?'receipt':/\b(?:račun|invoice|rechnung|fattura)\b/i.test(text)?'invoice':'unknown';
 if(!supplier)warnings.push('Preveri naziv dobavitelja na izvirniku.');
 return {...legacy,documentKind,items,no,date:date(issued),dueDate:date(due),serviceDate:date(service),supplier:supplier||legacy.supplier||'',
  currency:currencies.length===1?currencies[0]:'',net,vatAmount,amount:amount??(balanceDue>0&&!warnings.some(w=>w.includes('skupni znesek'))?balanceDue:null),balanceDue,warnings};
}
let busy=false;
async function recognize(file){
 if(busy)throw new Error('Lokalni OCR je zaseden. Ponovi pregled ali vnesi podatke ročno.');
 busy=true;
 try{
  const {execFile}=require('node:child_process');
  return await new Promise((resolve,reject)=>{
   execFile(process.execPath,[require.resolve('./scan-pdf.cjs'),file.path],{
    timeout:45000,killSignal:'SIGKILL',maxBuffer:400000,env:{PATH:process.env.PATH,OMP_THREAD_LIMIT:'1',...(process.env.TESSDATA_PREFIX?{TESSDATA_PREFIX:process.env.TESSDATA_PREFIX}:{})}
   },(err,out)=>err||!out.trim()?reject(Error('Lokalni OCR ni uspel. Preveri izvirnik in vnesi podatke ročno.')):resolve(out.trim()));
  });
 }finally{busy=false;}
}
async function read(file){
 const text=await require('./pdf-layout').text(file);
 if(text.replace(/--\s*\d+\s*of\s*\d+\s*--/gi,'').trim().length>=12)return {text,sourceFormat:'PDF'};
 return {text:await recognize(file),sourceFormat:'OCR'};
}
async function analyze(file,legacy){
 if(/\.xml$/i.test(file.originalname))return ubl(await require('node:fs/promises').readFile(file.path,'utf8'));
 const {text,sourceFormat}=await read(file);
 return {...parse(text,legacy?.(text)),sourceFormat};
}
module.exports={ubl,parse,analyze,read};
