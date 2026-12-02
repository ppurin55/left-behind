'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseServiceData, parseMacFromManufacturer } = require('../src/core/doorParser');

test('T16 開閉センサーのサービスデータ', () => {
  const r = parseServiceData('640095020000000000');
  assert.equal(r.open, true);
  assert.equal(r.battery, 0x95 & 0x7f);
  assert.equal(r.stuck, false);
  assert.equal(parseServiceData('640064000000').open, false);
  assert.equal(parseServiceData('640064060000').stuck, true);
});

test('T17 機種違いは null', () => {
  assert.equal(parseServiceData('540095020000'), null);
  assert.equal(parseServiceData(''), null);
});

test('メーカーデータから MAC アドレス', () => {
  const buf = Buffer.from('6909aabbccddeeff0102', 'hex');
  assert.equal(parseMacFromManufacturer(buf), 'aa:bb:cc:dd:ee:ff');
  assert.equal(parseMacFromManufacturer(Buffer.from('4c00aabbccddeeff', 'hex')), null);
});
