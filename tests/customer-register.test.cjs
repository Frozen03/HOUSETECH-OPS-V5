'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {create, viesEndpoint} = require('../server/customer-register');

test('an 8-digit tax id uses VIES within the timeout and is cached for 30 days', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vat-cache-'));
  const calls = [];
  const fetchImpl = async (url, options={}) => {
    calls.push(url);
    assert.ok(options.signal);
    return {ok:true, json:async()=>({valid:true, name:'TEM D.O.O.', address:'Cesta 1\n1000 Ljubljana'})};
  };
  const register = create(dir, {fetch:fetchImpl});
  const first = await register.lookup('SI12345678');
  assert.equal(first.source, 'VIES');
  assert.equal(first.endpoint, viesEndpoint);
  assert.equal(first.candidates[0].vatStatus, 'regular-si');
  assert.match(first.note, /FURS/);
  assert.equal(calls.length, 1);
  const second = await register.lookup('12345678');
  assert.equal(second.source, 'Predpomnilnik');
  assert.equal(calls.length, 1);
  assert.equal(second.candidates[0].name, 'TEM D.O.O.');
});
