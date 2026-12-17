'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const calc = require('../web/finance-calc');
const rows = require('../web/document-items');

function round2(value){return Math.round(value * 100) / 100;}

function line(name, qty, price, alt, extra){
  return {name, desc:name, qty, price, discount:0, vat:22, uom:'kos', ...extra, alternatives:[alt]};
}

function jonItems(){
  return [
    line('TemČatež N/O doza 4M graf.', 2, 15, {name:'TemČatež N/O doza 4M črna.', description:'barva', price:13}),
    line('vtičnica tem modul graf.', 3, 12, {name:'vtičnica tem modul črna', description:'', price:12}),
    line('vtičnica tem modul osnova', 3, 12, {name:'vtičnica tem modul premium', description:'nadgradnja', price:16})
  ];
}

function fakeParent(){
  function create(tag){
    return {tag, className:'', textContent:'', children:[], appendChild(child){this.children.push(child); return child;}};
  }
  const parent = create('article');
  parent.ownerDocument = {createElement:create};
  return parent;
}

function previewText(items){
  const parent = fakeParent();
  rows.appendSwapPreview(parent, items);
  const parts = [];
  (function walk(node){
    if(node.textContent) parts.push(node.textContent);
    for(const child of node.children || []) walk(child);
  })(parent);
  return parts.join('\n');
}

test('FIN-ALT1 alternative delta compares line nets, inheriting qty and discount', () => {
  assert.equal(calc.alternativeQuote({qty:2, price:15, discount:0}, {price:13}).deltaNet, -4);
  assert.equal(calc.alternativeQuote({qty:3, price:12, discount:0}, {price:12}).deltaNet, 0);
  assert.equal(calc.alternativeQuote({qty:3, price:12, discount:0}, {price:16}).deltaNet, 12);
  assert.equal(calc.alternativeQuote({qty:1, price:15, discount:0}, {price:13}).deltaNet, -2);

  const discounted = calc.alternativeQuote({qty:2, price:15, discount:10}, {price:15});
  assert.equal(discounted.baseLineNet, 27);
  assert.equal(discounted.altLineNet, 27);
  assert.equal(discounted.discount, 10);
  assert.equal(discounted.deltaNet, 0);

  const ownZero = calc.alternativeQuote({qty:2, price:15, discount:10}, {price:15, discount:0});
  assert.equal(ownZero.discount, 0);
  assert.equal(ownZero.altLineNet, 30);
  assert.equal(ownZero.deltaNet, 3);

  const differentQty = calc.alternativeQuote({qty:2, price:20, discount:25}, {price:12, qty:3});
  assert.equal(differentQty.qty, 3);
  assert.equal(differentQty.discount, 25);
  assert.equal(differentQty.baseLineNet, 30);
  assert.equal(differentQty.altLineNet, 27);
  assert.equal(differentQty.deltaNet, -3);

  const base = {qty:2, price:15, discount:0};
  for(const qty of [0, -1, null, undefined, '', 'abc', NaN]){
    const quote = calc.alternativeQuote(base, {price:13, qty});
    assert.equal(quote.qty, 2);
    assert.equal(quote.deltaNet, -4);
    assert.equal(Number.isFinite(quote.deltaNet), true);
  }
  assert.equal(calc.alternativeQuote({qty:0, price:15}, {price:13}).deltaNet, 0);
  assert.equal(calc.alternativeQuote({price:15}, {price:13}).deltaNet, 0);
  const invalidPrice = calc.alternativeQuote(base, {price:'abc'});
  assert.equal(invalidPrice.unitPrice, 0);
  assert.equal(invalidPrice.deltaNet, -30);
  assert.equal(Number.isFinite(invalidPrice.deltaNet), true);
  const comma = calc.alternativeQuote(base, {price:'13,00'});
  assert.equal(comma.unitPrice, 13);
  assert.equal(comma.deltaNet, -4);
  assert.equal(comma.deltaLabel, '-4,00 €');
  assert.equal(comma.unitLabel, '13,00 €');
  assert.equal(comma.qtyLabel, '2,00');
});

test('FIN-ALT1 preview, combinations and the swapped document use the same delta', () => {
  const items = jonItems();
  const quotes = rows.configurationQuotes(items);
  assert.equal(quotes.mode, 'combinations');
  assert.deepEqual(quotes.groups.map(group => group.options[0].deltaNet), [-4, 0, 12]);
  assert.equal(rows.swapColumnHeaders[3], 'Kol.');
  assert.equal(rows.swapColumnHeaders[4], 'Cena/enoto neto');
  assert.equal(rows.swapColumnHeaders[5], 'Doplačilo neto');
  quotes.groups.forEach(group => {
    const opt = group.options[0];
    const fresh = calc.alternativeQuote(items[group.index], items[group.index].alternatives[0]);
    assert.equal(opt.deltaNet, fresh.deltaNet);
    assert.equal(opt.surcharge, fresh.deltaNet);
    assert.equal(opt.lineNet, fresh.altLineNet);
    assert.equal(opt.deltaLabel, fresh.deltaLabel);
    assert.equal(round2(opt.baseNet + opt.deltaNet), opt.lineNet);
  });
  const byLabel = Object.fromEntries(quotes.rows.map(row => [row.label, row]));
  assert.equal(byLabel.Osnovna.net, 102);
  assert.equal(byLabel.A.net, 98);
  assert.equal(byLabel.B.net, 102);
  assert.equal(byLabel.C.net, 114);
  assert.equal(byLabel['A + B + C'].net, 110);
  const deltaSum = quotes.groups.reduce((sum, group) => sum + group.options[0].deltaNet, 0);
  assert.equal(round2(byLabel.Osnovna.net + deltaSum), byLabel['A + B + C'].net);
  const applied = rows.applyConfiguration(items, {0:0, 1:0, 2:0});
  assert.deepEqual(applied.map(row => [row.qty, row.price]), [[2, 13], [3, 12], [3, 16]]);
  assert.equal(calc.documentTotals(applied).net, byLabel['A + B + C'].net);
  assert.equal(calc.documentTotals(applied).gross, byLabel['A + B + C'].gross);
  assert.equal(applied[0].alternatives, undefined);
  assert.equal(items[0].alternatives[0].price, 13);

  const priced = line('Kabel', 2, 20, {name:'Debelejši', price:12, qty:3}, {discount:25});
  const pricedQuote = rows.choiceGroups([priced])[0].options[0];
  assert.equal(pricedQuote.deltaNet, -3);
  const pricedApplied = rows.applyConfiguration([priced], {0:0});
  assert.equal(pricedApplied[0].qty, 3);
  assert.equal(pricedApplied[0].price, 12);
  assert.equal(pricedApplied[0].discount, 25);
  assert.equal(round2(calc.documentTotals([priced]).net + pricedQuote.deltaNet), calc.documentTotals(pricedApplied).net);

  const preview = previewText(items);
  assert.match(preview, /2\. Možnosti zamenjave opreme/);
  assert.match(preview, /3\. Končni zneski glede na izbiro/);
  assert.match(preview, /Cena\/enoto neto/);
  assert.match(preview, /Doplačilo neto/);
  for(const opt of quotes.groups.flatMap(group => group.options)){
    assert.ok(preview.includes(opt.qtyLabel), opt.qtyLabel);
    assert.ok(preview.includes(opt.unitLabel), opt.unitLabel);
    assert.ok(preview.includes(opt.deltaLabel), opt.deltaLabel);
  }
  assert.ok(preview.includes(calc.formatEur(byLabel.A.net)));
  assert.ok(preview.includes(calc.formatEur(byLabel['A + B + C'].net)));
  assert.equal(preview.includes('-17,00'), false);
  assert.equal(preview.includes('-24,00'), false);
  assert.equal(previewText([{name:'Brez', qty:1, price:5, vat:22}]), '');
});

test('FIN-ALT1 the predračun PDF prints the same deltas and a unit-price column', async () => {
  const {documentPdf} = require('../server/finance-pdf');
  const {PDFParse} = require('pdf-parse');
  const items = jonItems();
  const quotes = rows.configurationQuotes(items);
  const totals = calc.documentTotals(items);
  const doc = await documentPdf({
    type:'proforma', no:'P001/2026', date:'2026-05-09', status:'Osnutek',
    customer:{name:'Kupec', address:'Cesta 2', post:'2000 Maribor'},
    totals, settingsSnapshot:{companyName:'Hiša', address:'Ulica 1', post:'1000 Kraj', companyVat:'SI1', iban:'SI56'},
    items
  });
  const parser = new PDFParse({data:Buffer.from(doc.output('arraybuffer'))});
  const result = await parser.getText();
  if(parser.destroy) await parser.destroy();
  const text = result.text || '';
  const section2 = text.split('3. Končni')[0].split('2. Možnosti')[1];
  assert.ok(section2, text);
  assert.match(section2, /Cena\/enoto\s+neto/);
  assert.match(section2, /Doplačilo\s+neto/);
  assert.match(section2, /Kol\./);
  for(const opt of quotes.groups.flatMap(group => group.options)){
    assert.ok(section2.includes(opt.deltaLabel), opt.deltaLabel + '\n' + section2);
    assert.ok(section2.includes(opt.unitLabel), opt.unitLabel);
    assert.ok(section2.includes(opt.qtyLabel), opt.qtyLabel);
  }
  assert.equal(section2.includes('-17,00'), false);
  assert.equal(section2.includes('-24,00'), false);
  const section3 = text.split('3. Končni')[1] || '';
  const all = quotes.rows.find(row => row.label === 'A + B + C');
  assert.ok(section3.includes(calc.formatEur(all.net)), section3);
  assert.ok(section3.includes(calc.formatEur(quotes.rows[0].net)), section3);
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  assert.match(pdf, /swapColumnHeaders/);
  assert.match(pdf, /opt\.deltaLabel/);
  assert.equal(pdf.includes("'Cena neto'"), false);
});

test('FIN-ALT1 the editor stores a unit price and the preview is built without innerHTML', () => {
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const items = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  assert.match(finance, /label:"Cena\/enoto neto"/);
  assert.match(finance, /appendSwapPreview\?\.\(sheet, state\.items\)/);
  assert.equal(finance.includes('Skupna neto cena alternative'), false);
  assert.equal(finance.includes('item.price*(Number(row.qty)'), false);
  assert.match(finance, /\/finance\/docs", \{ method:"PUT"/);
  assert.match(finance, /showAuthGate/);
  assert.match(finance, /twofaGate|#twofaGate|twofaSubmit/);
  const block = items.slice(items.indexOf('const swapColumnHeaders'), items.indexOf('function altBits'));
  assert.equal(block.includes('innerHTML'), false);
  assert.match(block, /\.textContent=/);
  assert.match(items, /alternativeQuote/);
  assert.equal(items.includes('price-baseNet'), false);
});

test('FIN-ALT1 a planned quote keeps the catalog unit price for the alternative', () => {
  const {prepare} = require('../server/planned-quote');
  const catalog = [
    {id:'graf', name:'Doza graf', kind:'MATERIAL', uom:'kos', activePrice:15},
    {id:'crna', name:'Doza crna', kind:'MATERIAL', uom:'kos', activePrice:13}
  ];
  const result = prepare('2 kos Doza graf ali Doza crna', catalog, []);
  const item = result.items.find(row => row.alternatives);
  assert.ok(item, JSON.stringify(result));
  assert.equal(item.qty, 2);
  assert.equal(item.price, 15);
  assert.equal(item.alternatives[0].price, 13);
  assert.equal(item.alternatives[0].name, 'Doza crna');
  const quote = calc.alternativeQuote(item, item.alternatives[0]);
  assert.equal(quote.qty, 2);
  assert.equal(quote.deltaNet, -4);
});
