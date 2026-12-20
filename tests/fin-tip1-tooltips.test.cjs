'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tips = require('../web/finance-tips');

const root = path.resolve(__dirname, '..');
const required = ['reverse76a','housing95','supplyConstruction','supplyGoods','supplyService','taxCategory','itemVat','vatMode','issuerStatus','recipientStatus','taxManual','advances','advancePaid','businessType','defaultVat','worklistMaterial','worklistTravel','settleAi','catalogConfirm','recipeConfirm','materialConfirm','confirmSuggestions','importAi','country'];

test('FIN-TIP1 every confirmation and VAT control has a Slovenian explanation', () => {
  for (const key of required) {
    const text = tips.TIPS[key];
    assert.equal(typeof text, 'string', key);
    assert.ok(text.trim().length > 40, key);
    assert.match(text, /[čšžČŠŽ]/, key);
    assert.equal(tips.TARGETS.some(row => row[1] === key), true, key);
  }
  assert.match(tips.TIPS.reverse76a, /76\.a/);
  assert.match(tips.TIPS.reverse76a, /atipi/);
  assert.match(tips.TIPS.reverse76a, /brez montaže/);
  assert.match(tips.TIPS.housing95, /120/);
  assert.match(tips.TIPS.housing95, /250/);
  assert.match(tips.TIPS.housing95, /50 %/);
  assert.match(tips.TIPS.housing95, /investitor/);
  assert.match(tips.TIPS.housing95, /podizvajal/);
  assert.match(tips.TIPS.taxCategory, /22 %/);
  assert.match(tips.TIPS.taxCategory, /9,5 %/);
  assert.match(tips.TIPS.taxCategory, /76\.a/);
  assert.match(tips.TIPS.taxCategory, /Stanovanjska izvedba/);
  assert.match(tips.TIPS.recipientStatus, /Redni SI/);
  assert.match(tips.TIPS.recipientStatus, /Atipič/);
  assert.match(tips.TIPS.recipientStatus, /Potrošnik/);
  assert.match(tips.TIPS.recipientStatus, /Nepreverjen/);
  const all = Object.values(tips.TIPS).join('\n');
  assert.doesNotMatch(all, /podpis/i);
  assert.doesNotMatch(all, /izjav/i);
  assert.doesNotMatch(all, /94/);
});

test('FIN-TIP1 tooltip rendering does not use innerHTML and the info badge does not toggle the checkbox', () => {
  const src = fs.readFileSync(path.join(root, 'web/finance-tips.js'), 'utf8');
  assert.equal(src.includes('innerHTML'), false);
  assert.match(src, /textContent/);
  assert.match(src, /createElement/);
  assert.match(src, /setAttribute/);
  const checkbox = {checked:false, type:'checkbox'};
  let prevented = false;
  let stopped = false;
  const still = tips.handleBadgeEvent({
    preventDefault(){prevented = true;},
    stopPropagation(){stopped = true;}
  }, checkbox);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(checkbox.checked, false);
  assert.equal(still, false);
  const edge = tips.placeBox({left:900, top:680, bottom:700}, {width:280, height:160}, {width:1000, height:720});
  assert.ok(edge.left + 280 <= 1000 - 8);
  assert.ok(edge.left >= 8);
  assert.ok(edge.top + 160 <= 720 - 8 || edge.top < 700);
  const low = tips.placeBox({left:20, top:40, bottom:700}, {width:200, height:80}, {width:400, height:720});
  assert.equal(low.top, 8);
});

test('FIN-TIP1 Finance PRO loads the tooltip script and mounts it for the customer status', () => {
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/finance.css'), 'utf8');
  assert.match(html, /finance-tips\.js/);
  assert.match(js, /HTFinanceTips/);
  assert.match(css, /\.tip-popover/);
  assert.match(css, /body\.dark-mode \.tip-popover/);
  assert.match(css, /z-index:\s*4000/);
  assert.match(css, /:focus-within|focusin/);
});
