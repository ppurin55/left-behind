'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addItem, clock } = require('./helpers');

function ready() { const s = setup(); s.put(100); return s; }

test('T09 時間内に置けば登録できる', () => {
  const s = ready();
  s.registration.start({ name: '財布', code: 'WAL' });
  clock.advance(3); s.put(185);
  const done = s.of('register.done');
  assert.equal(done.length, 1);
  assert.equal(done[0].item.weight_g, 85);
  assert.equal(s.registration.isActive(), false);
  assert.equal(s.of('tray.event').length, 0); // 登録中の変化は matcher に渡さない
});

test('T10 置かなければ時間切れ', () => {
  const s = ready();
  s.registration.start({ name: '財布', code: 'WAL' });
  clock.advance(s.settings.get('register_timeout_s') + 1); s.tick();
  assert.equal(s.of('register.failed')[0].reason, 'timeout');
});

test('T11 軽すぎる', () => {
  const s = ready();
  s.registration.start({ name: 'メモ', code: 'MEM' });
  s.put(103);
  clock.advance(s.settings.get('register_timeout_s') + 1); s.tick();
  assert.equal(s.of('register.failed')[0].reason, 'too_light');
});

test('T12 重さが減った', () => {
  const s = ready();
  s.registration.start({ name: '財布', code: 'WAL' });
  s.put(70);
  assert.equal(s.of('register.failed')[0].reason, 'decreased');
});

test('T13 登録済みの物と重さが近すぎる', () => {
  const s = ready();
  addItem(s, { name: '財布', code: 'WAL', weight_g: 85 });
  s.registration.start({ name: '定期', code: 'PAS' });
  s.put(188);
  const f = s.of('register.failed')[0];
  assert.equal(f.reason, 'too_close');
  assert.match(f.message, /財布/);
});

test('T14 安定しないまま時間切れ', () => {
  const s = ready();
  s.registration.start({ name: '財布', code: 'WAL' });
  s.report(150, false);
  clock.advance(s.settings.get('register_timeout_s') + 1); s.tick();
  assert.equal(s.of('register.failed')[0].reason, 'unstable');
});

test('T15 登録中にもう一度 start すると busy', () => {
  const s = ready();
  s.registration.start({ name: '財布', code: 'WAL' });
  assert.throws(() => s.registration.start({ name: '鍵', code: 'KEY' }), { code: 'busy' });
});

test('T57 安定した報告が1回だけでも、時間切れの時にその重さで登録する', () => {
  const s = ready();
  s.registration.start({ name: 'イヤホン', code: 'EAR' });
  s.report(157);
  clock.advance(s.settings.get('register_timeout_s') + 1); s.tick();
  assert.equal(s.of('register.failed').length, 0);
  assert.equal(s.of('register.done')[0].item.weight_g, 57);
  s.put(157); // 後から同じ重さが届いても、別の変化にしない
  assert.equal(s.of('tray.event').length, 0);
});

test('ゼロ合わせの前の重さを基準にしない', () => {
  const s = ready();
  s.weightTracker.zeroed();
  s.registration.start({ name: 'イヤホン', code: 'EAR' });
  s.put(0);
  assert.equal(s.of('register.failed').length, 0);
  s.put(57);
  assert.equal(s.of('register.done')[0].item.weight_g, 57);
});
