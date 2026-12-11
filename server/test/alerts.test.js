'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, clock } = require('./helpers');

test('T43 鳴らし直しは60秒ごとに最大3回', () => {
  const s = setup();
  s.alerts.create({ kind: 'checkout_overdue', ref_id: 1, message: 'x' });
  for (let i = 0; i < 5; i++) { clock.advance(60); s.tick(); }
  assert.equal(s.of('alert.remind').length, 3);
});

test('確認した警告は鳴らさない', () => {
  const s = setup();
  const a = s.alerts.create({ kind: 'checkout_overdue', ref_id: 1, message: 'x' });
  s.alerts.ack(a.id);
  clock.advance(60); s.tick();
  assert.equal(s.of('alert.remind').length, 0);
});

test('同じ警告は重ねて作らない', () => {
  const s = setup();
  const a = s.alerts.create({ kind: 'tray_offline', message: 'x', sound: false });
  const b = s.alerts.create({ kind: 'tray_offline', message: 'x', sound: false });
  assert.equal(a.id, b.id);
});

test('トレイの報告が tray_offline_s 秒来なければ tray_offline、戻れば消える', () => {
  const s = setup();
  s.put(100);
  clock.advance(s.settings.get('tray_offline_s') + 1); s.tick();
  assert.equal(s.alerts.open().filter((a) => a.kind === 'tray_offline').length, 1);
  s.put(100);
  assert.equal(s.alerts.open().filter((a) => a.kind === 'tray_offline').length, 0);
});
