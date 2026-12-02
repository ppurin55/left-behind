'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, addItem, clock } = require('./helpers');

function med(at = '2026-12-10T07:30:00+09:00') {
  const s = setup(at);
  const A = addMember(s, 'A');
  const m = addItem(s, { name: '薬ケース', code: 'MED', weight_g: 40, owner: A.id, schedules: [{ time: '08:00', tolerance_min: 30 }] });
  s.put(140);
  s.tick();
  const result = () => s.scheduler.today(clock.now())[0];
  return { s, A, m, result };
}

test('T34 時間内に取れば done', () => {
  const { s, result } = med();
  clock.set('2026-12-10T07:50:00+09:00');
  s.put(100);
  assert.equal(result().status, 'done');
  assert.ok(result().taken_at.startsWith('2026-12-10T07:50'));
});

test('T35 締め切りを過ぎたら missed と警告', () => {
  const { s, A, result } = med();
  clock.set('2026-12-10T08:31:00+09:00'); s.tick();
  assert.equal(result().status, 'missed');
  const a = s.alerts.open().find((x) => x.kind === 'schedule');
  assert.equal(a.member_id, A.id);
  assert.match(a.message, /薬ケース（08:00）/);
});

test('T36 missed の後で取れば late、警告が消える', () => {
  const { s, result } = med();
  clock.set('2026-12-10T08:31:00+09:00'); s.tick();
  clock.set('2026-12-10T09:00:00+09:00'); s.put(100);
  assert.equal(result().status, 'late');
  assert.equal(s.alerts.open().filter((x) => x.kind === 'schedule').length, 0);
});

test('T37 日付が変わると新しい pending、前の日の警告は expired', () => {
  const { s, result } = med();
  clock.set('2026-12-10T08:31:00+09:00'); s.tick();
  clock.set('2026-12-11T00:00:30+09:00'); s.tick();
  assert.equal(result().status, 'pending');
  assert.equal(result().date, '2026-12-11');
  assert.equal(s.alerts.open().filter((x) => x.kind === 'schedule').length, 0);
});

test('締め切り後に起動した時はその日の記録から決める', () => {
  const s = setup('2026-12-10T07:45:00+09:00');
  const A = addMember(s, 'A');
  const m = addItem(s, { name: '薬ケース', code: 'MED', weight_g: 40, owner: A.id });
  s.db.trayEvents.insert({ ts: '2026-12-10T07:45:00+09:00', type: 'take', item_ids: [m.id], delta_g: -40, weight_g: 100 });
  s.db.items.setSchedules(m.id, [{ time: '08:00', tolerance_min: 30 }]);
  clock.set('2026-12-10T12:00:00+09:00'); s.tick();
  assert.equal(s.scheduler.today(clock.now())[0].status, 'done');
  assert.equal(s.alerts.open().length, 0);
});
