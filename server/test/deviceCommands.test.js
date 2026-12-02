'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, addItem, clock } = require('./helpers');

test('T41 登録中は exit 警告より PUT が優先', () => {
  const s = setup();
  const A = addMember(s, 'A');
  const w = addItem(s, { name: '財布', code: 'WAL', weight_g: 85, owner: A.id });
  s.put(100);
  s.alerts.create({ kind: 'exit', member_id: A.id, item_ids: [w.id], message: 'x' });
  assert.deepEqual(s.deviceCmds.forTray(clock.now()), { matrix: 'WAL', blink: true, tare: false });
  s.registration.start({ name: '鍵', code: 'KEY' });
  assert.equal(s.deviceCmds.forTray(clock.now()).matrix, 'PUT');
});

test('T42 exit 警告の物が2つなら2秒ごとに切り替える', () => {
  const s = setup();
  const A = addMember(s, 'A');
  const w = addItem(s, { name: '財布', code: 'WAL', weight_g: 85, owner: A.id });
  const k = addItem(s, { name: '鍵', code: 'KEY', weight_g: 30, owner: A.id });
  s.alerts.create({ kind: 'exit', member_id: A.id, item_ids: [w.id, k.id], message: 'x' });
  const seen = new Set();
  for (let i = 0; i < 4; i++) { seen.add(s.deviceCmds.forTray(clock.now()).matrix); clock.advance(2); }
  assert.deepEqual([...seen].sort(), ['KEY', 'WAL']);
});

test('何も無ければ消灯、扉センサーが切れたら DR?', () => {
  const s = setup();
  assert.equal(s.deviceCmds.forTray(clock.now()).matrix, '');
  s.alerts.create({ kind: 'door_sensor', ref_id: 1, message: 'x', sound: false });
  assert.equal(s.deviceCmds.forTray(clock.now()).matrix, 'DR?');
});

test('ゼロ合わせは1回だけ tare: true', () => {
  const s = setup();
  s.deviceCmds.requestTare();
  assert.equal(s.deviceCmds.forTray(clock.now()).tare, true);
  assert.equal(s.deviceCmds.forTray(clock.now()).tare, false);
});
