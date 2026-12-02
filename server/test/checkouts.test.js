'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, addItem, clock } = require('./helpers');

function car() {
  const s = setup('2026-12-10T18:00:00+09:00');
  const A = addMember(s, 'A');
  const item = addItem(s, { name: '車のキー', code: 'CAR', weight_g: 45, owner: null, return_by: '22:00' });
  s.put(145); s.put(100);
  const c = () => s.db.checkouts.all ? null : s.db.raw.prepare('SELECT * FROM checkouts ORDER BY id DESC LIMIT 1').get();
  return { s, A, item, c };
}
const who = (s) => s.alerts.open().find((a) => a.kind === 'checkout_who');

test('T38 waiting → asking_all → unknown', () => {
  const { s, c } = car();
  assert.equal(c().state, 'waiting');
  assert.equal(who(s).sound, false);
  clock.advance(300); s.tick();
  assert.equal(c().state, 'asking_all');
  assert.equal(who(s).sound, true);
  assert.equal(s.of('alert.remind').length, 1);
  clock.advance(300); s.tick();
  assert.equal(c().state, 'unknown');
  assert.equal(who(s), undefined);
});

test('T39 名前を選ぶと assigned、警告が消える', () => {
  const { s, A, c } = car();
  s.checkouts.assign(c().id, A.id);
  assert.equal(c().state, 'assigned');
  assert.equal(c().member_id, A.id);
  assert.equal(who(s), undefined);
});

test('T40 戻す時刻を過ぎたら overdue を1回だけ', () => {
  const { s, A, c } = car();
  s.checkouts.assign(c().id, A.id);
  clock.set('2026-12-10T22:00:01+09:00'); s.tick(); s.tick();
  const od = s.alerts.open().filter((a) => a.kind === 'checkout_overdue');
  assert.equal(od.length, 1);
  assert.match(od[0].message, /Aさんが持っています/);
  s.alerts.clear(od[0].id, 'test');
  clock.advance(60); s.tick();
  assert.equal(s.alerts.open().filter((a) => a.kind === 'checkout_overdue').length, 0);
});

test('戻したら returned、警告も消える', () => {
  const { s, c } = car();
  s.put(145);
  assert.equal(c().state, 'returned');
  assert.equal(who(s), undefined);
});
