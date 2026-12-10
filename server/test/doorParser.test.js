'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseServiceData, parseMacFromManufacturer, checkReport } = require('../src/core/doorParser');

// 2026-12-10 に door-sniff で受けた実機の電波（閉→開→閉→開→閉 の操作と一致）
const CLOSED = '6460e4010024000cc1';
const OPENED = '6460e403002a001241';

test('T16 開閉センサーのサービスデータ（実機の値）', () => {
  const c = parseServiceData(CLOSED);
  assert.deepEqual(c, { model: 'contact', battery: 100, open: false, stuck: false });
  const o = parseServiceData(OPENED);
  assert.deepEqual(o, { model: 'contact', battery: 100, open: true, stuck: false });
  // 大文字の16進（door-sniff の出力）でも同じ
  assert.equal(parseServiceData(OPENED.toUpperCase()).open, true);
  // バイト3の状態が2（開いたまま一定時間．公開資料による）は開いている扱い
  const s = parseServiceData('6460e4050000000000');
  assert.equal(s.open, true);
  assert.equal(s.stuck, true);
});

test('T17 機種違いは null', () => {
  assert.equal(parseServiceData('540095020000'), null);
  assert.equal(parseServiceData(''), null);
});

test('R4 の解読と raw の食い違い', () => {
  assert.equal(checkReport({ open: false, battery: 100, raw: CLOSED }), true);
  assert.equal(checkReport({ open: true, battery: 100, raw: OPENED }), true);
  assert.equal(checkReport({ open: true, battery: 100, raw: CLOSED }), false);
});

test('メーカーデータから MAC アドレス', () => {
  const buf = Buffer.from('6909aabbccddeeff0102', 'hex');
  assert.equal(parseMacFromManufacturer(buf), 'aa:bb:cc:dd:ee:ff');
  assert.equal(parseMacFromManufacturer(Buffer.from('4c00aabbccddeeff', 'hex')), null);
});
