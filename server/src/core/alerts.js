'use strict';
// 警告の作成・再通知・消去（実装仕様書 9.10）
const { iso, secondsBetween } = require('./timeUtil');

function createAlerts({ db, clock, bus, settings }) {
  const same = (a, b) => (a ?? null) === (b ?? null);

  function create({ kind, member_id = null, item_ids = [], door_event_id = null, ref_id = null, message, sound = true }) {
    // 同じ警告がすでに出ていれば作らない
    const dup = db.alerts.open().find((a) => a.kind === kind && same(a.member_id, member_id) &&
      same(a.ref_id, ref_id) && same(a.door_event_id, door_event_id) && a.status === 'active');
    if (dup) return dup;
    const row = db.alerts.insert({ ts: iso(clock.now()), kind, member_id, item_ids, door_event_id, ref_id, message, sound });
    bus.emit('alert.new', row);
    bus.emit('alert.changed', row);
    return row;
  }

  function clear(id, reason) {
    const a = db.alerts.get(id);
    if (!a || a.status === 'cleared') return null;
    db.alerts.update(id, { status: 'cleared', cleared_at: iso(clock.now()), cleared_reason: reason });
    const row = db.alerts.get(id);
    bus.emit('alert.cleared', { id, reason, alert: row });
    bus.emit('alert.changed', row);
    return row;
  }

  /** filter(alert) が true の、出ている警告をすべて消す */
  function clearWhere(filter, reason) {
    return db.alerts.open().filter(filter).map((a) => clear(a.id, reason));
  }

  function ack(id) {
    const a = db.alerts.get(id);
    if (!a) return null;
    if (a.status !== 'active') return a;
    db.alerts.update(id, { status: 'acked' });
    const row = db.alerts.get(id);
    bus.emit('alert.changed', row);
    return row;
  }

  /** 内容を変える（例: 残りの物が減った時の文、音を出すようにする） */
  function update(id, patch) {
    db.alerts.update(id, patch);
    const row = db.alerts.get(id);
    bus.emit('alert.changed', row);
    return row;
  }

  /** 鳴らし直し（remind_interval_s ごとに最大 remind_max 回） */
  function remind(id) {
    const a = db.alerts.get(id);
    const now = iso(clock.now());
    db.alerts.update(id, { remind_count: a.remind_count + 1, last_remind_at: now });
    bus.emit('alert.remind', { id, count: a.remind_count + 1, alert: db.alerts.get(id) });
  }

  function tick(now) {
    const interval = settings.get('remind_interval_s');
    const max = settings.get('remind_max');
    for (const a of db.alerts.open()) {
      if (a.status !== 'active' || !a.sound || a.remind_count >= max) continue;
      const last = a.last_remind_at || a.ts;
      if (secondsBetween(last, now) >= interval) remind(a.id);
    }
  }

  return { create, clear, clearWhere, ack, update, remind, tick, open: () => db.alerts.open() };
}
module.exports = { createAlerts };
