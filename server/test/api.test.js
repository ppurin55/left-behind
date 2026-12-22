'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { setup, addMember } = require('./helpers');
const { buildApp } = require('../src/app');

async function server() {
  const s = setup();
  const app = buildApp(s);
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { s, call, close: () => new Promise((r) => srv.close(r)) };
}

test('T45 略号は大文字にして保存、登録の流れ', async () => {
  const { s, call, close } = await server();
  try {
    let r = await call('POST', '/api/device/report', { device: 'tray-01', seq: 1, weight_g: 100, stable: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { matrix: '', blink: false, tare: false });
    await call('POST', '/api/device/report', { device: 'tray-01', seq: 2, weight_g: 100, stable: true });
    r = await call('POST', '/api/items/register', { name: '財布', code: 'wal' });
    assert.equal(r.status, 202);
    r = await call('POST', '/api/device/report', { device: 'tray-01', seq: 3, weight_g: 185, stable: true });
    assert.equal(r.body.matrix, 'PUT');
    await call('POST', '/api/device/report', { device: 'tray-01', seq: 4, weight_g: 185, stable: true });
    r = await call('GET', '/api/items');
    assert.equal(r.body[0].code, 'WAL');
    assert.equal(r.body[0].weight_g, 85);
  } finally { await close(); }
});

test('T46 arp に無いスマホは 409 mac_not_found', async () => {
  const { s, call, close } = await server();
  try {
    const A = addMember(s, 'A');
    const r = await call('POST', '/api/phones/register', { member_id: A.id });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'mac_not_found');
  } finally { await close(); }
});

test('入力の誤りは 400、無い物は 404、トレイが切れていれば登録は 409', async () => {
  const { call, close } = await server();
  try {
    assert.equal((await call('POST', '/api/members', { name: '' })).status, 400);
    assert.equal((await call('PATCH', '/api/items/99', { name: 'x' })).status, 404);
    assert.equal((await call('POST', '/api/items/register', { name: '財布', code: 'WAL' })).body.error, 'tray_offline');
    assert.equal((await call('POST', '/api/device/report', { seq: 'x' })).status, 400);
    const m = await call('POST', '/api/members', { name: 'flan' });
    assert.equal(m.status, 201);
    assert.equal((await call('POST', '/api/members', { name: 'flan' })).body.error, 'name_taken');
    const st = await call('GET', '/api/state');
    assert.equal(st.status, 200);
    assert.equal(st.body.members[0].name, 'flan');
  } finally { await close(); }
});

test('時間帯と時刻の設定、開発用の扉', async () => {
  const { s, call, close } = await server();
  try {
    const A = addMember(s, 'A');
    const it = s.db.items.insert({ name: '財布', code: 'WAL', weight_g: 85, owner_member_id: A.id, created_at: 'x' });
    assert.equal((await call('PUT', `/api/items/${it.id}/carry-windows`, [{ days: '0000000', start: '07:00', end: '09:00' }])).status, 400);
    const r = await call('PUT', `/api/items/${it.id}/carry-windows`, [{ days: '1111111', start: '07:00', end: '09:00' }]);
    assert.equal(r.body.carry_windows.length, 1);
    const d = await call('POST', '/api/dev/door');
    assert.equal(d.body.result, 'notified');
    const h = await call('GET', '/api/history');
    assert.equal(h.body.door_events.length, 1);
  } finally { await close(); }
});

test('Web Push の API: 鍵、購読、テスト通知、購読の削除', async () => {
  const { s, call, close } = await server();
  try {
    let r = await call('GET', '/api/push/key');
    assert.deepEqual(r.body, { publicKey: 'BPUBLICKEY' });
    const a = addMember(s, 'A');
    const subscription = { endpoint: 'https://push.example.com/x', keys: { p256dh: 'p', auth: 'a' } };
    r = await call('POST', '/api/push/subscribe', { member_id: a.id, subscription });
    assert.equal(r.status, 200);
    assert.equal(r.body.member_id, a.id);
    r = await call('POST', '/api/push/subscribe', { member_id: a.id, subscription: { endpoint: 'nope' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'bad_subscription');
    r = await call('POST', '/api/push/test', { member_id: a.id });
    assert.deepEqual(r.body, { sent: 1, removed: 0, failed: 0 });
    assert.equal(s.webpush.sent[0].payload.kind, 'test');
    r = await call('POST', '/api/push/test', {});
    assert.equal(r.status, 400); // 未登録のスマホからは送らない
    r = await call('DELETE', '/api/push/subscribe', { endpoint: subscription.endpoint });
    assert.equal(s.db.push.all().length, 0);
  } finally { await close(); }
});

test('R4 の報告の test: true は door.reading に渡る（無ければ false）', async () => {
  const { s, call, close } = await server();
  const got = [];
  s.bus.on('door.reading', (r) => got.push(r.test));
  try {
    const door = { open: false, open_count: 0, battery: 100 };
    await call('POST', '/api/device/report', { device: 'tray-01', seq: 1, weight_g: 100, stable: true, door, test: true });
    await call('POST', '/api/device/report', { device: 'tray-01', seq: 2, weight_g: 100, stable: true, door });
    assert.deepEqual(got, [true, false]);
  } finally { await close(); }
});

test('T56 ゼロ合わせの直後でも、置いた物を登録できる', async () => {
  const { call, close } = await server();
  let seq = 0;
  const send = (weight_g) => call('POST', '/api/device/report', { device: 'tray-01', seq: ++seq, weight_g, stable: true });
  try {
    await send(56.9); await send(56.9);
    await call('POST', '/api/tare');
    const r = await send(56.9);        // この返事でゼロ合わせ
    assert.equal(r.body.tare, true);
    await send(0);                     // tray は1回の通信で2回送るので、ゼロ合わせ後の値は1回だけ
    await call('POST', '/api/items/register', { name: 'イヤホン', code: 'EAR' });
    await send(57); await send(57);
    const items = (await call('GET', '/api/items')).body;
    assert.equal(items.length, 1);
    assert.equal(items[0].weight_g, 57);
  } finally { await close(); }
});
