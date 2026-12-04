'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, addItem, clock, WEEKDAY_MORNING } = require('./helpers');

const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } });
const flush = () => new Promise((r) => setImmediate(r));

test('T47 本人宛ての警告は、その家族のスマホにだけ送る', async () => {
  const s = setup();
  const a = addMember(s, 'A'); const b = addMember(s, 'B');
  s.push.subscribe(a.id, sub(1)); s.push.subscribe(a.id, sub(2)); s.push.subscribe(b.id, sub(3));
  s.alerts.create({ kind: 'exit', member_id: a.id, door_event_id: 1, message: '財布がトレイに残っています' });
  await flush();
  assert.deepEqual(s.webpush.sent.map((x) => x.endpoint).sort(), [sub(1).endpoint, sub(2).endpoint]);
  const p = s.webpush.sent[0];
  assert.equal(p.payload.body, '財布がトレイに残っています');
  assert.equal(p.payload.title, '忘れ物');
  assert.equal(p.payload.silent, false);
  assert.equal(p.opts.TTL, 600);
  assert.equal(p.opts.urgency, 'high');
});

test('T48 全員宛ての警告はすべての購読に送る。音なしの警告は silent', async () => {
  const s = setup();
  const a = addMember(s, 'A'); const b = addMember(s, 'B');
  s.push.subscribe(a.id, sub(1)); s.push.subscribe(b.id, sub(2)); s.push.subscribe(null, sub(3));
  s.alerts.create({ kind: 'tray_offline', message: 'トレイと通信できません', sound: false });
  await flush();
  assert.equal(s.webpush.sent.length, 3);
  assert.ok(s.webpush.sent.every((x) => x.payload.silent === true));
});

test('T49 通知サーバが 410 を返したら購読を消す', async () => {
  const s = setup();
  const a = addMember(s, 'A');
  s.push.subscribe(a.id, sub(1)); s.push.subscribe(a.id, sub(2));
  s.webpush.fail[sub(1).endpoint] = 410;
  const r = await s.push.sendForAlert({ id: 1, kind: 'exit', member_id: a.id, message: 'x', sound: true });
  assert.deepEqual(r, { sent: 1, removed: 1, failed: 0 });
  assert.equal(s.db.push.all().length, 1);
  assert.ok(s.db.push.all()[0].last_ok_at);
});

test('T50 それ以外の失敗は fail_count を増やし、例外は出さない', async () => {
  const s = setup();
  const a = addMember(s, 'A');
  s.push.subscribe(a.id, sub(1));
  s.webpush.fail[sub(1).endpoint] = 500;
  const r = await s.push.sendForAlert({ id: 1, kind: 'exit', member_id: a.id, message: 'x', sound: true });
  assert.deepEqual(r, { sent: 0, removed: 0, failed: 1 });
  assert.equal(s.db.push.all()[0].fail_count, 1);
});

test('T51 同じ endpoint で subscribe し直すと1行のまま家族が変わる', () => {
  const s = setup();
  const a = addMember(s, 'A'); const b = addMember(s, 'B');
  s.push.subscribe(a.id, sub(1));
  s.push.subscribe(b.id, sub(1));
  const rows = s.db.push.all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].member_id, b.id);
});

test('購読の形がおかしければ bad_subscription', () => {
  const s = setup();
  assert.throws(() => s.push.subscribe(null, { endpoint: 'http://x' }), { code: 'bad_subscription' });
  assert.throws(() => s.push.subscribe(null, null), { code: 'bad_subscription' });
});

test('鳴らし直しは同じ topic で、remind を付けて送る', async () => {
  const s = setup();
  const a = addMember(s, 'A');
  s.push.subscribe(a.id, sub(1));
  const al = s.alerts.create({ kind: 'checkout_overdue', member_id: a.id, ref_id: 1, message: '車のキーが戻っていません' });
  clock.advance(60); s.tick();
  await flush();
  assert.equal(s.webpush.sent.length, 2);
  assert.equal(s.webpush.sent[0].opts.topic, `alert-${al.id}`);
  assert.equal(s.webpush.sent[1].opts.topic, `alert-${al.id}`);
  assert.equal(s.webpush.sent[1].payload.remind, true);
});

test('T52 忘れたまま出かけたら「○○を忘れて出かけました」を送る', async () => {
  const s = setup('2026-12-10T07:50:00+09:00');
  const a = addMember(s, 'A');
  s.db.phones.upsert({ member_id: a.id, mac: 'aa:aa:aa:aa:aa:01', last_ip: '192.168.1.21', label: 'iPhone', ts: '2026-12-10T07:00:00+09:00' });
  const wallet = addItem(s, { name: '財布', code: 'WAL', weight_g: 85, owner: a.id, windows: [WEEKDAY_MORNING] });
  s.push.subscribe(a.id, sub(1));
  s.put(85);
  const alert = s.alerts.create({ kind: 'exit', member_id: a.id, door_event_id: 7, item_ids: [wallet.id], message: '財布がトレイに残っています' });
  s.alerts.clear(alert.id, 'left_with_item_missing');
  await flush();
  const left = s.webpush.sent.find((x) => x.payload.kind === 'left_behind');
  assert.ok(left);
  assert.equal(left.payload.body, '財布を忘れて出かけました');
  // 別の人が出かけて消えた時は送らない
  const n = s.webpush.sent.length;
  const other = s.alerts.create({ kind: 'exit', member_id: a.id, door_event_id: 8, item_ids: [wallet.id], message: 'x' });
  s.alerts.clear(other.id, 'other_left');
  await flush();
  assert.equal(s.webpush.sent.filter((x) => x.payload.kind === 'left_behind').length, 1);
  assert.ok(s.webpush.sent.length >= n);
});

test('VAPID 鍵はファイルに保存し、次の起動でも同じ鍵を使う', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { createPush } = require('../src/core/push');
  const { fakeWebpush } = require('./helpers');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vapid-'));
  const file = path.join(dir, 'vapid.json');
  const log = { info() {}, warn() {}, error() {} };
  const w1 = fakeWebpush();
  const p1 = createPush({ db: {}, clock, bus: { on() {} }, settings: {}, log, webpush: w1, vapidPath: file });
  assert.equal(p1.publicKey(), 'BPUBLICKEY');
  assert.ok(fs.existsSync(file));
  const w2 = fakeWebpush(); w2.generateVAPIDKeys = () => { throw new Error('作り直してはいけない'); };
  const p2 = createPush({ db: {}, clock, bus: { on() {} }, settings: {}, log, webpush: w2, vapidPath: file });
  assert.equal(p2.publicKey(), 'BPUBLICKEY');
  fs.rmSync(dir, { recursive: true });
});

test('web-push が無ければ push_unavailable', () => {
  const { createPush } = require('../src/core/push');
  const p = createPush({ db: {}, clock, bus: { on() {} }, settings: {}, log: { info() {}, warn() {}, error() {} }, webpush: null });
  assert.equal(p.available, false);
  assert.throws(() => p.publicKey(), { code: 'push_unavailable' });
});
