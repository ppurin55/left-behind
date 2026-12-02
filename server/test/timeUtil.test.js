'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../src/core/timeUtil');

test('T44 日をまたぐ時間帯', () => {
  const w = { days: '1111111', start: '22:00', end: '02:00' };
  assert.equal(t.inWindow(new Date('2026-12-10T01:00:00+09:00'), w), true);
  assert.equal(t.inWindow(new Date('2026-12-10T23:00:00+09:00'), w), true);
  assert.equal(t.inWindow(new Date('2026-12-10T03:00:00+09:00'), w), false);
});

test('曜日（1文字目が月曜）', () => {
  assert.equal(t.weekdayIndex(new Date('2026-12-07T08:00:00+09:00')), 0); // 月
  assert.equal(t.weekdayIndex(new Date('2026-12-13T08:00:00+09:00')), 6); // 日
  const w = { days: '1111100', start: '07:00', end: '09:00' };
  assert.equal(t.inWindow(new Date('2026-12-12T08:00:00+09:00'), w), false); // 土
  assert.equal(t.inWindow(new Date('2026-12-11T08:00:00+09:00'), w), true); // 金
  assert.equal(t.inWindow(new Date('2026-12-11T09:00:00+09:00'), w), false); // 終わりは含まない
});

test('JST の ISO 文字列', () => {
  assert.equal(t.iso(new Date('2026-12-09T22:42:05Z')), '2026-12-10T07:42:05+09:00');
  assert.equal(t.hhmm(new Date('2026-12-09T22:42:05Z')), '07:42');
  assert.equal(t.iso(t.atTime(new Date('2026-12-10T12:00:00+09:00'), '08:00')), '2026-12-10T08:00:00+09:00');
});
