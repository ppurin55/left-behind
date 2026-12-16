'use strict';
// WebSocket の接続管理と送信（実装仕様書 8章）
const { WebSocketServer } = require('ws');

function attach(server, { path = '/ws', snapshot, log }) {
  const wss = new WebSocketServer({ server, path });
  wss.on('connection', async (sock, req) => {
    sock.isAlive = true;
    sock.on('pong', () => { sock.isAlive = true; });
    try { sock.send(JSON.stringify({ type: 'state.snapshot', data: await snapshot(req) })); } catch (e) { log && log.error('snapshot', e); }
  });
  const timer = setInterval(() => {
    for (const s of wss.clients) {
      if (!s.isAlive) { s.terminate(); continue; }
      s.isAlive = false; s.ping();
    }
  }, 30000);
  wss.on('close', () => clearInterval(timer));

  function broadcast(type, data) {
    const msg = JSON.stringify({ type, data });
    for (const s of wss.clients) if (s.readyState === 1) s.send(msg);
  }
  return { broadcast, wss, close: () => { clearInterval(timer); wss.close(); } };
}

const strip = (a) => a && { id: a.id, kind: a.kind, member_id: a.member_id, item_ids: a.item_ids, message: a.message, sound: a.sound, status: a.status, ts: a.ts, door_event_id: a.door_event_id, ref_id: a.ref_id };

/** bus のイベントを WS のメッセージに変える */
function wireBusToWs(bus, ws) {
  const pass = ['tray.updated', 'register.progress', 'register.done', 'register.failed', 'door.status',
    'presence.updated', 'checkout.updated', 'items.updated', 'members.updated'];
  for (const t of pass) bus.on(t, (d) => ws.broadcast(t, d));
  bus.on('tray.event', (e) => ws.broadcast('item.event', { id: e.id, type: e.type, items: (e.items || []).map((i) => ({ id: i.id, name: i.name })), item_ids: e.item_ids, delta_g: e.delta_g, ts: e.ts }));
  bus.on('door.event', (d) => ws.broadcast('door.opened', { door_event_id: d.id, ts: d.ts, result: d.result, targets: d.targets }));
  bus.on('presence.changed', (p) => ws.broadcast('presence.updated', p));
  // 重さの確認ページ（scale-test.html）用．報告ごとの今の重さと，確定した増減
  bus.on('report', (r) => ws.broadcast('weight.live', { weight_g: r.weight_g ?? null, stable: !!r.stable, ts: r.received_at }));
  bus.on('weight.settled', (e) => ws.broadcast('weight.settled', e));
  bus.on('alert.new', (a) => ws.broadcast('alert.new', strip(a)));
  bus.on('alert.remind', (r) => ws.broadcast('alert.remind', { id: r.id, count: r.count, alert: strip(r.alert) }));
  bus.on('alert.cleared', (c) => ws.broadcast('alert.cleared', { id: c.id, reason: c.reason }));
  bus.on('alert.changed', (a) => ws.broadcast('alert.updated', strip(a)));
}

module.exports = { attach, wireBusToWs };
