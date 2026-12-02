'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addItem } = require('./helpers');

test('T01 起動直後の安定値は確定するだけで変化を出さない', () => {
  const s = setup();
  s.put(100);
  assert.equal(s.weightTracker.confirmed(), 100);
  assert.equal(s.of('weight.settled').length, 0);
});

test('T02 85g 減ると delta -85 を1回だけ出す', () => {
  const s = setup();
  s.put(100); s.put(15); s.report(15); s.report(15);
  const ev = s.of('weight.settled');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].delta_g, -85);
});

test('T03 3g 未満の変化は無視する', () => {
  const s = setup();
  s.put(100); s.put(102);
  assert.equal(s.of('weight.settled').length, 0);
  assert.equal(s.weightTracker.confirmed(), 102);
});

test('T04 stable=false の報告では何もしない', () => {
  const s = setup();
  s.put(100);
  s.report(10, false); s.report(10, false);
  assert.equal(s.of('weight.settled').length, 0);
});

test('取った物は matcher に渡り tray_events に残る', () => {
  const s = setup();
  addItem(s, { name: '財布', code: 'WAL', weight_g: 85 });
  s.put(100); s.put(15);
  const ev = s.of('tray.event');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'take');
});
