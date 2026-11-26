const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../web/finance.js'), 'utf8');
const match = source.match(/function detectVatMode\(customer\)\s*\{([^}]+)\}/);
assert.ok(match, 'detectVatMode must exist');
const detectVatMode = new Function('customer', match[1]);
test('foreign VAT ID alone never selects reverse charge', () => {
  assert.equal(detectVatMode({vatId:'ATU12345678'}), 'standard');
});
test('explicit boolean flag retains legacy selection', () => {
  assert.equal(detectVatMode({reverseCharge:true}), 'reverse');
  assert.equal(detectVatMode({reverseCharge:'false'}), 'standard');
  assert.equal(detectVatMode(null), 'standard');
});
