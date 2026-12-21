'use strict';
// Limited ISO 20022 camt.053 reader. Reject unknown XML, DTD/entity declarations,
// aggregate booking details and ambiguous amounts rather than guessing a payment.
const MAX=4*1024*1024,MAX_NODES=60000;
function decode(value){
 return value.replace(/&([^;\s]+);/g,(_,e)=>{
  const predefined={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(Object.hasOwn(predefined,e))return predefined[e];
  if(/^#(?:\d+|x[\da-f]+)$/i.test(e)){const n=e[1]==='x'?parseInt(e.slice(2),16):Number(e.slice(1));if(n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff))return String.fromCodePoint(n);}
  throw new Error('XML vsebuje nepodprto entiteto.');
 });
}
function parseXml(xml){
 if(typeof xml!=='string'||Buffer.byteLength(xml)>MAX||/<!DOCTYPE|<!ENTITY/i.test(xml))throw new Error('XML je prevelik ali vsebuje nedovoljene deklaracije.');
 xml=xml.replace(/^\uFEFF/,'').replace(/^<\?xml\s+[^?]*\?>/,'');
 const root={name:'ROOT',attrs:{},children:[],text:''},stack=[root];let offset=0,nodes=0;
 const name=/^[A-Za-z_][A-Za-z0-9_.:-]*$/;
 while(offset<xml.length){
  const cur=stack.at(-1);
  if(xml[offset]!=='<'){const end=xml.indexOf('<',offset),next=end<0?xml.length:end;const raw=xml.slice(offset,next);if(/&(?![^;\s<]+;)/.test(raw))throw new Error('Neveljavna XML entiteta.');cur.text+=decode(raw);offset=next;continue;}
  if(xml.startsWith('<!--',offset)){const end=xml.indexOf('-->',offset+4);if(end<0)throw new Error('Nezaključen XML komentar.');offset=end+3;continue;}
  const end=xml.indexOf('>',offset+1);if(end<0)throw new Error('Nezaključen XML zapis.');
  let tag=xml.slice(offset+1,end);offset=end+1;
  if(tag.startsWith('/')){if(stack.length<2||tag.slice(1).trim()!==cur.full)throw new Error('Neskladne XML oznake.');stack.pop();continue;}
  const self=/\/$/.test(tag);if(self)tag=tag.slice(0,-1);
  const m=tag.match(/^([A-Za-z_][A-Za-z0-9_.:-]*)([\s\S]*)$/);if(!m||!name.test(m[1]))throw new Error('Nepodprt XML zapis.');
  const attrs=Object.create(null);let rest=m[2];
  while(rest.trim()){const a=rest.match(/^\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/);if(!a||Object.hasOwn(attrs,a[1]))throw new Error('Neveljavni XML atributi.');attrs[a[1]]=decode(a[2]??a[3]);rest=rest.slice(a[0].length);}
  if(++nodes>MAX_NODES||stack.length>32)throw new Error('XML je preobsežen.');
  const node={full:m[1],name:m[1].split(':').at(-1),attrs,children:[],text:''};cur.children.push(node);if(!self)stack.push(node);
 }
 if(stack.length!==1||root.children.length!==1||root.text.trim())throw new Error('Neveljaven XML dokument.');
 return root.children[0];
}
const child=(n,key)=>n?.children.find(x=>x.name===key),children=(n,key)=>n?.children.filter(x=>x.name===key)||[];
const at=(n,...keys)=>keys.reduce(child,n),value=n=>n?.text.trim()||'';
function balanceOf(stmt,code,currency){
 const records=children(stmt,'Bal').filter(b=>value(at(b,'Tp','CdOrPrtry','Cd'))===code);
 if(!records.length)return null;
 if(records.length>1)throw Error('Na izpisku je več različnih stanj iste vrste. Preveri izvirnik.');
 const record=records[0],node=child(record,'Amt'),amount=value(node);
 const direction=value(child(record,'CdtDbtInd'));
 const date=value(at(record,'Dt','Dt'))||value(at(record,'Dt','DtTm')).slice(0,10);
 if(!/^[0-9]+(?:\.\d{1,2})?$/.test(amount)||!['CRDT','DBIT'].includes(direction)||
    node?.attrs.Ccy!==currency||!require('./journal-date').validDate(date))
   throw Error('Preveri znesek, valuto in datum stanja na izpisku.');
 const cents=require('./import-core').bankCents(amount);
 if(cents==null)throw Error('Stanje na izpisku je zunaj dovoljenega območja.');
 return {amount:(direction==='DBIT'?-cents:cents)/100,date};
}
function parseCamt(xml){
 const doc=parseXml(xml),prefix=doc.full.includes(':')?doc.full.split(':')[0]:'',ns=doc.attrs[prefix?'xmlns:'+prefix:'xmlns'];
 if(doc.name!=='Document'||!/^urn:iso:std:iso:20022:tech:xsd:camt\.053\.001\.\d{2}$/.test(ns||''))throw new Error('Podprt je bančni XML camt.053 (ISO 20022).');
 const statements=children(child(doc,'BkToCstmrStmt'),'Stmt');if(!statements.length)throw new Error('XML nima bančnega izpiska.');
 const transactions=[],accounts=[];
 for(const stmt of statements){
  const acct=child(stmt,'Acct'),accountIban=value(at(acct,'Id','IBAN')).replace(/\s/g,'').toUpperCase(),currency=value(child(acct,'Ccy'));
  if(!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(accountIban)||! /^[A-Z]{3}$/.test(currency))throw new Error('XML nima jasnega IBAN-a in valute računa.');
  const meta={accountIban,currency,bankName:value(at(acct,'Svcr','FinInstnId','Nm')),type:'bank'};
  const opening=balanceOf(stmt,'OPBD',currency),closing=balanceOf(stmt,'CLBD',currency);
  if(opening){meta.openingBalance=opening.amount;meta.openingDate=opening.date;}
  if(closing){meta.closingBalance=closing.amount;meta.balanceDate=closing.date;}
  const start=transactions.length;
  accounts.push(meta);
  for(const entry of children(stmt,'Ntry')){
   const status=value(at(entry,'Sts','Cd'))||value(child(entry,'Sts'));if(status&&status!=='BOOK')throw new Error('XML vsebuje še neknjižene transakcije.');
   const amountNode=child(entry,'Amt'),amount=value(amountNode),direction=value(child(entry,'CdtDbtInd')),date=value(at(entry,'BookgDt','Dt'))||value(at(entry,'BookgDt','DtTm')).slice(0,10);
   if(!/^[0-9]+(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0||amountNode.attrs.Ccy!==currency||!['CRDT','DBIT'].includes(direction)||!require('./journal-date').validDate(date))throw new Error('XML vsebuje neveljaven ali nejasen znesek, valuto, smer ali datum.');
   const details=children(entry,'NtryDtls').flatMap(n=>children(n,'TxDtls'));if(details.length>1)throw new Error('XML vsebuje zbirno knjižbo. Potreben je razčlenjen bančni izpisek.');
   const tx=details[0],partner=direction==='CRDT'?'Dbtr':'Cdtr',partnerAccount=partner+'Acct',refs=child(tx,'Refs');
   const ref=value(at(tx,'RmtInf','Strd','CdtrRefInf','Ref'))||value(child(refs,'EndToEndId')),refSafe=ref==='NOTPROVIDED'?'':ref;
   const purpose=children(child(tx,'RmtInf'),'Ustrd').map(value).join(' ');
   const payerPayee=value(at(tx,'RltdPties',partner,'Nm'))||value(at(tx,'RltdPties',partner,'Pty','Nm'));
   const iban=value(at(tx,'RltdPties',partnerAccount,'Id','IBAN'));
   const transactionId=value(child(entry,'AcctSvcrRef'))||value(child(refs,'AcctSvcrRef'))||value(child(entry,'NtryRef'));
   transactions.push({accountIban,currency,bankName:meta.bankName,statementGroup:accounts.length,date,amount:Number(amount),type:direction==='CRDT'?'in':'out',payerPayee,iban,reference:refSafe,purpose,description:purpose,transactionId:/^(?:NOTPROVIDED|NONREF)$/i.test(transactionId)?'':transactionId,valueDate:value(at(entry,'ValDt','Dt'))||value(at(entry,'ValDt','DtTm')).slice(0,10)});
   if(transactions.length>5000)throw new Error('Razdeli izpisek na največ 5000 transakcij.');
  }
  if(opening&&closing){
   const lines=transactions.slice(start);
   const count=value(at(stmt,'TxsSummry','TtlNtries','NbOfNtries'));
   const total=type=>lines.reduce((sum,t)=>sum+(t.type===type?Math.round(t.amount*100):0),0);
   const credit=total('in'),debit=total('out');
   if(opening.date<=closing.date&&(!count||Number(count)===lines.length)&&
      lines.every(t=>t.date>=opening.date&&t.date<=closing.date)&&
      Math.round(opening.amount*100)+credit-debit===Math.round(closing.amount*100)){
     meta.completeThrough=closing.date;
     meta.statementTotals={inflow:credit/100,outflow:debit/100,transactionCount:lines.length};
   }
  }
 }
 return {transactions,accounts};
}
module.exports={parseCamt,parseXml};
