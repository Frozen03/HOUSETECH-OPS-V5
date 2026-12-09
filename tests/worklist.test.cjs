'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {prepare, parseLine} = require('../web/worklist');
const {searchCatalog} = require('../web/document-items');

const sample = [
  '25kos Tem čatež vtičnice (dobava, montaža)',
  'vleka kabla 3x2,5 cca 20m',
  'menjava stropne luči 5x (dobava, demontaža starih, montaža novih)'
].join('\n');

test('FIN-P2d Jon example becomes nine lines and 3x2,5 stays a cable section', () => {
  const parsed = parseLine('vleka kabla 3x2,5 cca 20m');
  assert.equal(parsed.qty, 20);
  assert.equal(parsed.uom, 'm');
  assert.equal(parsed.section, '3 × 2,5 mm²');
  const result = prepare(sample);
  assert.equal(result.subject, 'Dobava in montaža vtičnic, izvedba kabelske povezave ter menjava stropnih svetil.');
  assert.equal(result.lines.length, 9);
  assert.deepEqual(result.lines.map(row => [row.name, row.qty, row.uom]), [
    ['Dobava vtičnice TEM Čatež 230 V/16 A, vključno z nosilcem in okvirjem', 25, 'kos'],
    ['Montaža in priklop vtičnice', 25, 'kos'],
    ['Dobava instalacijskega kabla 3 × 2,5 mm²', 20, 'm'],
    ['Vleka in polaganje instalacijskega kabla', 20, 'm'],
    ['Dobava nadgradne LED stropne svetilke', 5, 'kos'],
    ['Demontaža obstoječega svetila', 5, 'kos'],
    ['Montaža in priklop novega svetila', 5, 'kos'],
    ['Drobni montažni in vezni material', 1, 'kpl'],
    ['Prevoz in prihod na objekt', 1, 'kpl']
  ]);
  const unknown = prepare('barvanje ograje 3kos');
  assert.equal(unknown.lines[0].confidence < 70, true);
  const learned = prepare(sample, {memory:[{phrase:'tem catez vticnice', slot:'dobava', name:'Vtičnica iz cenika', uom:'kos'}]});
  assert.equal(learned.lines[0].name, 'Vtičnica iz cenika');
  assert.equal(learned.lines[0].confidence >= 70, true);
  const catalog = [{id:'c1', desc:'Drobni montažni in vezni material', price:15, uom:'kpl'}];
  const priced = prepare('25kos vtičnice (dobava)', {catalog, search:searchCatalog});
  const addon = priced.lines.find(row => row.name==='Drobni montažni in vezni material');
  assert.equal(addon.price, 15);
  const recipe = prepare('10kos vtičnice (dobava)', {
    catalog:[{id:'main', desc:'vtičnica', price:1, uom:'kos'}, {id:'part', desc:'Okvir vtičnice', price:2, uom:'kos'}],
    recipes:[{confirmed:true, catalogId:'main', parts:[{catalogId:'part', perUnit:1}]}],
    search:searchCatalog
  });
  assert.equal(recipe.lines.some(row => row.name==='Okvir vtičnice' && row.qty===10), true);
});
