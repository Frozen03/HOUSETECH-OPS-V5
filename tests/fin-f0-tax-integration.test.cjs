'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const check = require('../server/legal/document-check');
const calc = require('../web/finance-calc');
const pdf = require('../server/finance-pdf');
const legalUi = require('../web/finance-legal-ui');

const DATE = '2026-06-15';
const root = path.resolve(__dirname, '..');

function cents(totals){
  return {
    netCents: Math.round(totals.net * 100),
    vatCents: Math.round(totals.vat * 100),
    grossCents: Math.round(totals.gross * 100),
    informativeVatCents: Math.round((totals.reverseChargeVat || 0) * 100)
  };
}
function doc(items, extra){
  const totals = calc.issuedDocumentTotals(items);
  return Object.assign({
    jurisdiction: 'SI',
    date: DATE,
    documentKind: 'invoice',
    type: 'invoice',
    status: 'Osnutek',
    items,
    totals,
    pdfTotals: {net: totals.net, vat: totals.vat, gross: totals.gross, informativeVat: totals.reverseChargeVat || 0},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI'},
    customer: {name: 'Investitor', country: 'SI'}
  }, extra || {});
}
function codes(result){return result.blockers.map(item => item.code);}

test('FIN-F0 valid 22 percent, housing, reverse charge, advance and credit note match cents', () => {
  const standardItems = [{qty: 1, price: 10.25, discount: 0, vat: 22, tax: {mode: 'standard', vat: 22}, taxCategory: 'service'}, {qty: 1, price: 10.25, discount: 0, vat: 22, tax: {mode: 'standard', vat: 22}, taxCategory: 'service'}];
  const standard = check.checkDocument(doc(standardItems));
  assert.equal(standard.canIssue, true);
  assert.equal(standard.totals.vatCents, 451);
  assert.deepEqual(cents(calc.issuedDocumentTotals(standardItems)), {netCents: standard.totals.netCents, vatCents: standard.totals.vatCents, grossCents: standard.totals.grossCents, informativeVatCents: 0});

  const housingItems = [{qty: 1, price: 200, discount: 0, vat: 9.5, tax: {mode: 'reduced', vat: 9.5}, taxCategory: 'housing-installation'}];
  const housing = check.checkDocument(doc(housingItems, {
    context: {customerCountry: 'SI', isInvestor: true, isSubcontractor: false, permanentResidence: true, buildingType: 'flat', areaM2: 85, workType: 'new_build', materialSharePct: 40, supplyType: 'install_with_material'},
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'consumer', country: 'SI', housingReducedConfirmed: true}
  }));
  assert.equal(housing.canIssue, true);
  assert.equal(housing.totals.vatCents, cents(calc.issuedDocumentTotals(housingItems)).vatCents);
  assert.equal(JSON.stringify(housing).includes('customerDeclaration'), false);
  assert.equal(housing.legalText.includes('9,5 %'), true);

  const reverseItems = [{qty: 2, price: 50.25, discount: 0, vat: 0, reverseCharge: true, tax: {mode: 'reverse', underlyingRate: 22, vat: 0}, taxCategory: 'construction'}];
  const reverse = check.checkDocument(doc(reverseItems, {
    context: {customerCountry: 'SI', customerVatId: 'SI12345678', fursStatus: 'regular-si', propertyAddress: 'Ulica 1', supplyType: 'install_with_material'},
    customer: {name: 'Zavezanec', country: 'SI', vatId: 'SI12345678'},
    propertyAddress: 'Ulica 1',
    taxProfile: {issuerStatus: 'regular-si', recipientStatus: 'regular-si', country: 'SI', construction76a: true}
  }));
  assert.equal(reverse.canIssue, true);
  assert.equal(reverse.totals.vatCents, 0);
  assert.equal(reverse.totals.informativeVatCents, cents(calc.issuedDocumentTotals(reverseItems)).informativeVatCents);
  assert.equal(reverse.legalClauses.some(item => item.ruleId === 'SI-reverse-charge-76a-2026'), true);
  assert.equal(reverse.legalText.includes(reverse.legalClauses.find(item => item.ruleId === 'SI-reverse-charge-76a-2026').clauseText), true);

  const advanceItems = [{qty: 1, price: 40, discount: 0, vat: 22, tax: {mode: 'standard', vat: 22}}];
  const advance = check.checkDocument(doc(advanceItems, {documentKind: 'advance', type: 'advance', paidDate: DATE, paymentReceivedDate: DATE}));
  assert.equal(advance.canIssue, true);
  assert.equal(advance.totals.grossCents, cents(calc.issuedDocumentTotals(advanceItems)).grossCents);

  const credit = check.checkDocument(doc(standardItems, {documentKind: 'credit_note', type: 'credit', originalDocNumber: '001/2026', context: {originalDocNumber: '001/2026', originalRuleVersion: 'SI-2026'}}));
  assert.equal(credit.canIssue, true);
  assert.equal(credit.totals.vatCents, standard.totals.vatCents);
});

test('FIN-F0 invalid reference, atypical payer, foreign country, late interest and exemption are blocked', () => {
  const items = [{qty: 1, price: 10, discount: 0, vat: 22, tax: {mode: 'standard', vat: 22}, taxCategory: 'service'}];
  const reference = check.checkDocument(doc(items, {paymentReference: 'SI00 ABC'}));
  assert.equal(reference.canIssue, false);
  assert.ok(codes(reference).includes('invalid-payment-reference'));
  assert.equal(legalUi.referenceMessage('SI00 ABC').length > 0, true);
  assert.equal(legalUi.referenceMessage('SI00 1-2026'), '');
  assert.equal(legalUi.referenceMessage('SI99'), '');
  assert.equal(legalUi.paymentReferenceIssue('SI00 1-01'), 'invalid-payment-reference');

  const reverseItems = [{qty: 1, price: 80, discount: 0, vat: 0, reverseCharge: true, tax: {mode: 'reverse', underlyingRate: 22, vat: 0}, taxCategory: 'construction'}];
  const atypical = check.checkDocument(doc(reverseItems, {context: {customerCountry: 'SI', customerVatId: 'SI12345678', fursStatus: 'P', propertyAddress: 'Ulica 1', supplyType: 'install_with_material'}}));
  assert.equal(atypical.canIssue, false);
  assert.ok(codes(atypical).includes('reverse-charge-furs-status'));

  for (const country of ['AT', 'HR', 'IT']) {
    const foreign = check.checkDocument(doc(items, {jurisdiction: country, customer: {name: 'Tuj', country}}));
    assert.equal(foreign.canIssue, false, country);
    assert.ok(codes(foreign).includes('foreign-jurisdiction'));
  }

  const interest = check.checkDocument(doc(items, {lateInterestRate: 8.5}));
  assert.equal(interest.canIssue, false);
  assert.ok(codes(interest).includes('late-interest-unlisted'));

  const exempt = check.checkDocument({jurisdiction: 'SI', date: DATE, documentKind: 'invoice', regime: 'EXEMPT', rateBps: 0, netCents: 10000});
  assert.equal(exempt.canIssue, false);
  assert.ok(codes(exempt).includes('exempt-94-draft'));
});

test('FIN-F0 issued documents stay immutable and the summary is text only', () => {
  const items = [{qty: 1, price: 10, discount: 0, vat: 22, tax: {mode: 'standard', vat: 22}}];
  const issued = doc(items, {status: 'Izdano', no: '001/2026'});
  assert.equal(legalUi.isImmutable(issued), true);
  assert.equal(legalUi.isImmutable(doc(items, {pdfArchive: {status: 'archived'}})), true);
  assert.throws(() => check.assertDocumentCanIssue(issued), error => error.code === 'immutable-document');
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  assert.equal(finance.includes('SI00'), false);
  assert.match(finance, /document-check/);
  assert.match(finance, /LEGAL_BLOCKED/);
  assert.match(finance, /isImmutable/);
  const ui = fs.readFileSync(path.join(root, 'web/finance-legal-ui.js'), 'utf8');
  assert.equal(ui.includes('innerHTML'), false);
  assert.match(ui, /textContent/);
  const nodes = [];
  const element = tag => {
    const node = {tag, children: [], className: '', attrs: {}};
    Object.defineProperty(node, 'textContent', {writable: true, value: ''});
    Object.defineProperty(node, 'innerHTML', {set(){throw new Error('innerHTML');}});
    node.appendChild = child => {node.children.push(child); return child;};
    node.setAttribute = (key, value) => {node.attrs[key] = value;};
    node.replaceChildren = () => {node.children = [];};
    node.classList = {toggle(){}};
    nodes.push(node);
    return node;
  };
  global.document = {createElement: element, getElementById(){return null;}, activeElement: null};
  const host = element('section');
  const blocked = check.checkDocument(doc(items, {paymentReference: 'SI00 ABC'}));
  legalUi.renderCompliance(host, blocked);
  const texts = [];
  (function walk(node){texts.push(node.textContent); node.children.forEach(walk);})(host);
  assert.equal(texts.some(text => text.includes('Sklic SI00 ali SI99 ni veljaven.')), true);
  assert.equal(texts.some(text => text.includes('Dokumenta ni dovoljeno izdati.')), true);
  assert.equal(pdf.approvedPaymentTerm('Rok plačila. Pridržujemo si pravico, da zapadlim računom dodamo strošek storitve, ki znaša 8% na mesec.'), 'Rok plačila.');
});

test('FIN-F0 checks manual payment notes and template rates before issue, retaining ordinary discounts',()=>{
  const lines=[{qty:1,price:20,vat:22,discount:0,tax:{mode:'standard',vat:22}}];
  for(const notes of ['Zamudne obresti 10 % na mesec.', 'V zamudi se plača 2,5 % mesečno.','Mesečne obresti 3 %']){
    const value=doc(lines,{notes});
    assert.equal(legalUi.payload(value).notes,notes);
    assert.ok(codes(check.checkDocument(value)).includes('monthly-fee-review'));
  }
  assert.ok(codes(check.checkDocument(doc(lines,{settingsSnapshot:{pdfPaymentTerm:'{latePercent} %'}}))).includes('monthly-fee-review'));
  assert.ok(check.checkDocument(doc(lines,{notes:'Avans 30 %. Ob zamudi preverite pogoje.'})).canIssue);
  const input={value:'SI00 2-2026',setAttribute(k,v){this[k]=v;}},host={};
  legalUi.referenceHint(input,host);assert.equal(input['aria-invalid'],'false');
  input.value='SI00 2--3';legalUi.referenceHint(input,host);assert.equal(input['aria-invalid'],'true');
  assert.match(host.textContent,/ni veljaven/);
});
