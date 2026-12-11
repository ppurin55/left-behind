'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, addItem, WEEKDAY_MORNING, clock } = require('./helpers');

/** A と B、A の鍵・財布、B の定期券。全部トレイにあり、A と B のスマホは家にある */
function family(at = '2026-12-10T07:50:00+09:00') {
  const s = setup(at);
  const A = addMember(s, 'A'), B = addMember(s, 'B');
  const key = addItem(s, { name: '鍵', code: 'KEY', weight_g: 30, owner: A.id, windows: [WEEKDAY_MORNING] });
  const wallet = addItem(s, { name: '財布', code: 'WAL', weight_g: 85, owner: A.id, windows: [WEEKDAY_MORNING] });
  const pass = addItem(s, { name: '定期券', code: 'PAS', weight_g: 12, owner: B.id, windows: [WEEKDAY_MORNING] });
  s.presence._state.byMember.set(A.id, { state: 'home', lastSeen: clock.now() });
  s.presence._state.byMember.set(B.id, { state: 'home', lastSeen: clock.now() });
  s.put(127);
  let count = 100;
  s.door = () => { s.report(s.weightTracker.confirmed(), true, { open: true, open_count: ++count }); };
  s.report(127, true, { open: false, open_count: count }); // 最初の回数を覚える
  return { s, A, B, key, wallet, pass };
}
const exitAlerts = (s) => s.alerts.open().filter((a) => a.kind === 'exit');

test('T18 最初の open_count は扉イベントにしない', () => {
  const s = setup();
  s.bus.emit('door.reading', { source: 'r4', open: true, open_count: 238, ts: clock.now() });
  assert.equal(s.of('door.event').length, 0);
});

test('T19 open_count が増えたら扉イベント', () => {
  const s = setup();
  s.bus.emit('door.reading', { source: 'r4', open: false, open_count: 238, ts: clock.now() });
  s.bus.emit('door.reading', { source: 'r4', open: true, open_count: 239, ts: clock.now() });
  assert.equal(s.of('door.event').length, 1);
});

test('T20 同じ open_count を2回受けても1件', () => {
  const s = setup();
  s.bus.emit('door.reading', { source: 'r4', open: false, open_count: 238, ts: clock.now() });
  s.bus.emit('door.reading', { source: 'r4', open: true, open_count: 239, ts: clock.now() });
  s.bus.emit('door.reading', { source: 'r4', open: true, open_count: 239, ts: clock.now() });
  assert.equal(s.of('door.event').length, 1);
});

test('open_count が無ければ 閉→開 で扉イベント', () => {
  const s = setup();
  for (const open of [false, true, true, false, true]) s.bus.emit('door.reading', { source: 'mac', open, open_count: null, ts: clock.now() });
  assert.equal(s.of('door.event').length, 2);
});

test('T21 時間帯の外では知らせない', () => {
  const { s } = family('2026-12-10T10:00:00+09:00');
  s.door();
  assert.equal(s.of('door.event')[0].result, 'outside_window');
  assert.equal(exitAlerts(s).length, 0);
});

test('door-test の報告（test: true）は時間帯の外でも知らせる', () => {
  const { s, A, B } = family('2026-12-10T10:00:00+09:00');
  s.report(127, true, { open: true, open_count: 200, test: true });
  assert.equal(s.of('door.event')[0].result, 'notified');
  assert.deepEqual(exitAlerts(s).map((a) => a.member_id), [A.id, B.id]);
});

test('door-test の報告（test: true）は時間帯を設定していない物でも知らせる', () => {
  const s = setup();
  const A = addMember(s, 'A');
  addItem(s, { name: '鍵', code: 'KEY', weight_g: 50, owner: A.id });
  s.put(150);
  s.report(150, true, { open: false, open_count: 0, test: true });
  s.report(150, true, { open: true, open_count: 1, test: true });
  assert.equal(s.of('door.event')[0].result, 'notified');
  assert.equal(exitAlerts(s)[0].message, '鍵がトレイに残っています');
});

test('扉を Mac で受けていても，最後のトレイの報告が test: true なら時間帯を見ない', () => {
  const s = setup();
  const A = addMember(s, 'A');
  addItem(s, { name: '鍵', code: 'KEY', weight_g: 50, owner: A.id });
  s.bus.emit('report', { device: 'tray-01', seq: 1, weight_g: 150, stable: true, test: true, received_at: clock.now() });
  s.bus.emit('report', { device: 'tray-01', seq: 2, weight_g: 150, stable: true, test: true, received_at: clock.now() });
  for (const open of [false, true]) s.bus.emit('door.reading', { source: 'mac', open, open_count: null, ts: clock.now() });
  assert.equal(s.of('door.event')[0].result, 'notified');
});

test('test が無い報告では時間帯を設定していない物は知らせない（本番の動き）', () => {
  const s = setup();
  const A = addMember(s, 'A');
  addItem(s, { name: '鍵', code: 'KEY', weight_g: 50, owner: A.id });
  s.put(150);
  s.report(150, true, { open: false, open_count: 0 });
  s.report(150, true, { open: true, open_count: 1 });
  assert.equal(s.of('door.event')[0].result, 'no_target');
  assert.equal(exitAlerts(s).length, 0);
});

test('T22 直前に鍵を取った人にだけ、その人の物を知らせる', () => {
  const { s, A } = family();
  s.put(97); // 鍵 -30
  clock.advance(10);
  s.door();
  const al = exitAlerts(s);
  assert.equal(al.length, 1);
  assert.equal(al[0].member_id, A.id);
  assert.equal(al[0].message, '財布がトレイに残っています');
});

test('T23 何も取らなければ、家にいる持ち主に知らせる（away は除く）', () => {
  const { s, A, B } = family();
  s.presence._state.byMember.set(B.id, { state: 'away', lastSeen: null });
  s.door();
  const al = exitAlerts(s);
  assert.deepEqual(al.map((a) => a.member_id), [A.id]);
  assert.equal(al[0].message, '鍵、財布がトレイに残っています');
});

test('T24 扉の直前に帰ってきた人がいれば帰宅とみなす', () => {
  const { s, B } = family();
  s.db.presenceLog.insert({ ts: '2026-12-10T07:49:00+09:00', member_id: B.id, state: 'home' });
  s.door();
  assert.equal(s.of('door.event')[0].result, 'arrival');
  assert.equal(exitAlerts(s).length, 0);
});

test('T25 扉の直後に帰ってきた人がいれば警告を消す', () => {
  const { s, B } = family();
  s.door();
  assert.ok(exitAlerts(s).length > 0);
  clock.advance(60);
  s.bus.emit('presence.changed', { member_id: B.id, state: 'home', prev: 'away', ts: '2026-12-10T07:51:00+09:00' });
  assert.equal(exitAlerts(s).length, 0);
  assert.equal(s.db.doorEvents.latest().result, 'arrival');
});

test('T26 1人が出かけたら、その人は忘れたまま出かけた・ほかの人の警告は消える', () => {
  const { s, A, B } = family();
  s.door();
  const door = s.db.doorEvents.latest();
  assert.equal(exitAlerts(s).length, 2);
  s.bus.emit('presence.changed', { member_id: A.id, state: 'away', prev: 'home', ts: '2026-12-10T07:53:00+09:00', door_event_id: door.id });
  const all = s.db.raw.prepare('SELECT member_id, cleared_reason FROM alerts ORDER BY id').all();
  assert.deepEqual(all, [{ member_id: A.id, cleared_reason: 'left_with_item_missing' }, { member_id: B.id, cleared_reason: 'other_left' }]);
});

test('T27 同じ物は5分間繰り返さない', () => {
  const { s } = family();
  s.door();
  const n = s.db.raw.prepare('SELECT COUNT(*) c FROM alerts').get().c;
  clock.advance(120);
  s.door();
  assert.equal(s.db.raw.prepare('SELECT COUNT(*) c FROM alerts').get().c, n);
  clock.advance(200);
  s.door();
  assert.ok(s.db.raw.prepare('SELECT COUNT(*) c FROM alerts').get().c > n);
});

test('T28 警告の物が取られたら消える（2つのうち1つなら文が変わる）', () => {
  const { s, B } = family();
  s.presence._state.byMember.set(B.id, { state: 'away', lastSeen: null });
  s.door();
  s.put(42); // 財布 -85
  let al = exitAlerts(s);
  assert.equal(al[0].message, '鍵がトレイに残っています');
  s.put(12); // 鍵 -30
  al = exitAlerts(s);
  assert.equal(al.length, 0);
});

test('T29 「出かけない」で同じ扉の自分宛てが消える', () => {
  const { s, A } = family();
  s.door();
  const mine = exitAlerts(s).find((a) => a.member_id === A.id);
  s.exit.notLeaving(mine.id);
  const left = exitAlerts(s);
  assert.equal(left.length, 1);
  assert.notEqual(left[0].member_id, A.id);
  assert.throws(() => s.exit.notLeaving(mine.id), { code: 'already_cleared' });
});

test('exit_expire_s を過ぎた警告は消える', () => {
  const { s } = family();
  s.door();
  clock.advance(601); s.tick();
  assert.equal(exitAlerts(s).length, 0);
});

test('共用の物は exit の対象にしない', () => {
  const s = setup('2026-12-10T07:50:00+09:00');
  addItem(s, { name: '車のキー', code: 'CAR', weight_g: 45, owner: null, windows: [WEEKDAY_MORNING] });
  s.bus.emit('door.reading', { source: 'r4', open: false, open_count: 1, ts: clock.now() });
  s.bus.emit('door.reading', { source: 'r4', open: true, open_count: 2, ts: clock.now() });
  assert.equal(s.of('door.event')[0].result, 'no_target');
});
