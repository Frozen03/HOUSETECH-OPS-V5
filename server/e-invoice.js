'use strict';
const path=require('node:path');
const {canonicalJson,sha256Hex}=require('./legal/canonical');
const {verifyDocumentSnapshot}=require('./legal/snapshot');
const {assertOwner}=require('./knowledge-context');
const format='UBL 2.1';
const invalidArchive='Arhiv e-računa ni dosegljiv ali se ne ujema z izdanim računom. Preveri varnostno kopijo.';
const file=(root,hash)=>path.join(root,'finance_ubl_'+hash+'.json');
const displayKey=d=>sha256Hex(canonicalJson(JSON.parse(JSON.stringify({
  billingMode:d.billingMode||'',source:d.sourceSettlementId||'',version:d.sourceSettlementVersion??null,
  sourceNo:d.sourceSettlementNo||'',rowIds:d.sourceSettlementRowIds??null,
  attachment:d.settlementAttachment??null,serviceFrom:d.serviceFrom||'',serviceTo:d.serviceTo||''
}))));
function checked(doc){
 const check=verifyDocumentSnapshot(doc);
 if(!check.valid||!check.snapshot?.documentSha256)
  throw new Error('E-račun zahteva preverjen posnetek izdanega računa.');
 return check.snapshot.documentSha256;
}
function explain(error){
 const message=String(error?.message||'');
 return /^(UBL · |E-račun )/.test(message)?message:'Preveri stranko, naslove, TRR, postavke in DDV za e-račun.';
}
// Called only on first issue, before any PDF or number is committed. A user who
// explicitly selected XML must get a useful error rather than a silent fallback.
function stage(doc,root,writes){
 const createdAt=Date.now();
 assertOwner(doc);
 let xml,digest;
 try{
  digest=checked(doc);
  xml=require('./ubl-invoice').invoice(doc);
 }catch(e){
  const reason=explain(e);
  if(doc.eInvoiceRequested)throw new Error(reason);
  doc.eInvoice={status:'unavailable',format,reason,createdAt};
  return;
 }
 const sha256=sha256Hex(xml);
 doc.eInvoice={status:'ready',format,sha256,createdAt};
 // Keep the original bytes out of document lists, browser storage and PUTs.
 const target=file(root,sha256);
 if(writes.has(target))throw new Error('E-račun s to vsebino je v seznamu dvakrat.');
 writes.set(target,{id:doc.id,no:doc.no,companyId:doc.companyId||'',digest,display:displayKey(doc),createdAt,xml});
}
function download(doc,root,read){
 assertOwner(doc);
 const digest=checked(doc);
 if(doc.external||doc.importedOriginal||doc.type!=='invoice'||!['Izdano','Plačano','Poslano','Zapadlo','Delno plačano','Arhivirano'].includes(doc.status))
  throw Object.assign(new Error('Izberi veljaven izdan račun iz aplikacije.'),{status:400});
 const meta=doc.eInvoice;
 if(!meta){
  // Read-only compatibility with earlier invoices. No rewrite of old snapshots.
  try{return require('./ubl-invoice').invoice(doc);}
  catch(e){throw Object.assign(new Error(explain(e)),{status:400});}
 }
 if(meta.status==='unavailable')throw Object.assign(new Error(meta.reason),{status:400});
 if(meta.status!=='ready'||meta.format!==format||!/^[a-f0-9]{64}$/.test(meta.sha256))throw new Error(invalidArchive);
 let copy;
 try{copy=read(file(root,meta.sha256),null);}catch{throw new Error(invalidArchive);}
 if(!copy||copy.id!==doc.id||copy.no!==doc.no||copy.companyId!==(doc.companyId||'')||
    copy.digest!==digest||copy.createdAt!==meta.createdAt||copy.display!==displayKey(doc)||
    typeof copy.xml!=='string'||sha256Hex(copy.xml)!==meta.sha256)throw new Error(invalidArchive);
 return copy.xml;
}
module.exports={stage,download};
