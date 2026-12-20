'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const bank=require('../server/bank-dh-pdf'),invoice=require('../server/invoice-pdf-layout'),issued=require('../server/issued-document-import'),{inventoryPermission}=require('../server/worker-policy'),{issuedDocumentTotals}=require('../web/finance-calc');
function page(width,lines){return {width,height:800,words:lines.flatMap(([y,...cells])=>cells.map(([x,text])=>({x,y,w:20,text})))};}
function bankPage(){return page(612,[
 [100,[50,'Izpis prometa in stanje na računu na dan 02.01.2026']],
 [120,[330,'Predhodno stanje na račun (v EUR):'],[520,'100,00']],
 [132,[50,'Št. računa v IBAN obliki:'],[200,'SI00 0000 0000 0000 000'],[330,'Promet v breme:'],[520,'30,00']],
 [144,[330,'Promet v dobro:'],[520,'50,00']],
 [156,[330,'Novo stanje na računu (v EUR):'],[520,'120,00']],
 [190,[50,'PRILIVI'],[495,'Skupaj nalogov: 1']],
 [210,[50,'Dat. knjiž.'],[530,'Znesek']],
 [230,[50,'02.01.2026'],[100,'000001'],[242,'Primer priliva'],[540,'50,00']],
 [240,[50,'02.01.2026'],[100,'SI00000000000000000'],[242,'Test']],
 [260,[379,'Skupaj:'],[540,'50,00']],
 [280,[50,'ODLIVI'],[495,'Skupaj nalogov: 1']],
 [300,[50,'Dat. knjiž.'],[530,'Znesek']],
 [320,[50,'02.01.2026'],[100,'000002'],[242,'Primer odliva'],[540,'30,00']],
 [330,[50,'02.01.2026'],[100,'SI00000000000000000'],[242,'Test']],
 [350,[379,'Skupaj:'],[540,'30,00']]
]);}
test('local statement sections explicitly distinguish debit and credit and reconcile printed balance',()=>{const p=bank.parse([bankPage()]);assert.deepEqual(p.transactions.map(x=>[x.type,x.amount]),[['in',50],['out',30]]);assert.equal(p.accounts[0].closingBalance,120);});
test('mismatched printed totals never import',()=>{const p=bankPage();p.words.find(x=>x.text==='120,00').text='121,00';assert.throws(()=>bank.parse([p]),/kontrolnimi/);});
test('unrecognized format fails closed',()=>assert.throws(()=>bank.parse([page(612,[[20,[50,'Unsupported PDF']]])]),/strukture/));
function invoicePage(){return page(595,[
 [45,[492,'RAČUN']],[95,[345,'DATUM:'],[478,'2. januar 2026']],
 [120,[345,'ŠT. RAČUNA'],[478,'000/2026']],
 [145,[49,'PREJEMNIK RAČUNA:']],[155,[49,'Testni kupec']],
 [235,[80,'POSTAVKA'],[200,'OPIS'],[271,'KOLIČINA'],[314,'ENOTA'],[349,'CENA'],[433,'Popust'],[480,'ZNESEK']],
 [250,[49,'Testna postavka'],[289,'2,00'],[331,'kos'],[389,'50,00 €'],[481,'100,00 €']],
 [420,[357,'ZNESEK S POPUSTOM (brez DDV)'],[521,'100,00 €']],
 [435,[384,'DDV'],[411,'22,00%'],[527,'22,00 €']],
 [455,[394,'SKUPAJ ZA PLAČILO'],[521,'100,00 €']],
 [490,[49,'Obrnjena davčna obveznost']]
]);}
test('historical document with explicit reverse charge imports original payable total and informative VAT',()=>{const p=invoice.parse([invoicePage()]);assert.equal(p.vatMode,'reverse');assert.equal(p.items.length,1);assert.equal(p.date,'2026-01-02');const d=issued.toDocument({...p,paymentStatus:'Izdano'},p.items,{uploadedOriginal:'example.pdf'},null,'test',issuedDocumentTotals);assert.equal(d.totals.gross,100);assert.equal(d.totals.vat,0);assert.equal(d.totals.reverseChargeVat,22);});
test('inventory is for operational roles but not accountants or contractors',()=>{for(const r of ['Owner','CEO','vodja','Admin','zaposlen','študent'])assert.equal(inventoryPermission({roles:[r]}),true);for(const r of ['računovodja','racunovodja','sp','s.p.','TV'])assert.equal(inventoryPermission({roles:[r]}),false);assert.equal(inventoryPermission({roles:['Owner','sp']}),false);});
