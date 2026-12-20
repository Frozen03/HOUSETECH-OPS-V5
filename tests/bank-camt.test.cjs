const test=require('node:test'),assert=require('node:assert/strict');
const {parseCamt}=require('../server/bank-camt');
const entry='<Ntry><Amt Ccy="EUR">125.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-02-01</Dt></BookgDt><AcctSvcrRef>ref-one</AcctSvcrRef><NtryDtls><TxDtls><Refs><EndToEndId>SI00123</EndToEndId></Refs><RltdPties><Dbtr><Nm>Test &amp; primer</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Plačilo</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>';
const xml=e=>`<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>SI56000000000000000</IBAN></Id><Ccy>EUR</Ccy></Acct>${e}</Stmt></BkToCstmrStmt></Document>`;
test('CAMT.053 retains booked transaction evidence and account currency',()=>{
 const result=parseCamt(xml(entry));assert.equal(result.transactions.length,1);const t=result.transactions[0];assert.equal(t.amount,125.5);assert.equal(t.type,'in');assert.equal(t.reference,'SI00123');assert.equal(t.payerPayee,'Test & primer');assert.equal(t.transactionId,'ref-one');assert.equal(result.accounts[0].currency,'EUR');
});
test('CAMT parser rejects DTD, malformed XML, ambiguous aggregate, invalid date and currency',()=>{
 assert.throws(()=>parseCamt('<!DOCTYPE a [<!ENTITY x "x">]>'+xml(entry)),/nedovoljene/);
 assert.throws(()=>parseCamt(xml(entry.replace('</Amt>','</Foo>'))),/Neskladne/);
 assert.throws(()=>parseCamt(xml(entry.replace('</NtryDtls>','<TxDtls/></NtryDtls>'))),/zbirno/);
 assert.throws(()=>parseCamt(xml(entry.replace('2026-02-01','2026-02-30'))),/neveljaven/);
 assert.throws(()=>parseCamt(xml(entry.replace('Ccy="EUR"','Ccy="USD"'))),/neveljaven/);
});
