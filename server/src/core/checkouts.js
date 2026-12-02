'use strict';
// 共用の物の持ち出し（実装仕様書 9.9 / 仕様書第2版 8章）
const { iso, secondsBetween, atTime, dateStr, addSeconds } = require('./timeUtil');

function createCheckouts({ db, clock, bus, settings, alerts, presence }) {
  function emit(c) { bus.emit('checkout.updated', { id: c.id, item_id: c.item_id, state: c.state, member_id: c.member_id, taken_at: c.taken_at }); }

  function whoAlertOf(id) { return alerts.open().find((a) => a.kind === 'checkout_who' && a.ref_id === id); }

  function onTrayEvent(ev) {
    for (const id of ev.item_ids) {
      const item = db.items.get(id);
      if (!item || item.owner_member_id != null) continue; // 共用の物だけ
      if (ev.type === 'take') {
        const c = db.checkouts.insert({ item_id: id, taken_event_id: ev.id, taken_at: ev.ts });
        alerts.create({ kind: 'checkout_who', item_ids: [id], ref_id: c.id, message: `${item.name}を持ち出したのは誰ですか？`, sound: false });
        emit(c);
      } else if (ev.type === 'return') {
        const c = db.checkouts.openByItem(id);
        if (!c) continue;
        db.checkouts.update(c.id, { state: 'returned', returned_at: ev.ts });
        alerts.clearWhere((a) => (a.kind === 'checkout_who' || a.kind === 'checkout_overdue') && a.ref_id === c.id, 'returned');
        emit(db.checkouts.get(c.id));
      }
    }
  }

  function assign(id, memberId) {
    const c = db.checkouts.get(id);
    if (!c) { const e = new Error('見つかりません'); e.code = 'not_found'; throw e; }
    if (!db.members.get(memberId)) { const e = new Error('見つかりません'); e.code = 'not_found'; throw e; }
    const patch = { member_id: memberId, assigned_at: iso(clock.now()) };
    if (c.state !== 'returned') patch.state = 'assigned';
    db.checkouts.update(id, patch);
    alerts.clearWhere((a) => a.kind === 'checkout_who' && a.ref_id === id, 'assigned');
    const row = db.checkouts.get(id);
    emit(row);
    return row;
  }

  /** 名前の候補。直前の扉イベントで出かけた人が1人だけなら先頭にする */
  function candidates(id) {
    const c = db.checkouts.get(id);
    const members = db.members.all();
    if (!c) return members;
    const door = db.raw.prepare('SELECT * FROM door_events WHERE ts <= ? ORDER BY id DESC LIMIT 1').get(addSecondsIso(c.taken_at, 600));
    if (!door) return members;
    const left = db.raw.prepare("SELECT DISTINCT member_id FROM presence_log WHERE door_event_id = ? AND state = 'away'").all(door.id);
    if (left.length !== 1) return members;
    const first = left[0].member_id;
    return [...members.filter((m) => m.id === first), ...members.filter((m) => m.id !== first)];
  }
  const addSecondsIso = (ts, s) => iso(addSeconds(ts, s));

  function tick(now) {
    const whoTimeout = settings.get('who_timeout_s');
    const unknownAfter = settings.get('unknown_after_s');
    for (const c of db.checkouts.open()) {
      const age = secondsBetween(c.taken_at, now);
      if (c.state === 'waiting' && age >= whoTimeout) {
        db.checkouts.update(c.id, { state: 'asking_all' });
        const a = whoAlertOf(c.id);
        if (a) { alerts.update(a.id, { sound: true }); alerts.remind(a.id); }
        emit(db.checkouts.get(c.id));
      } else if (c.state === 'asking_all' && age >= whoTimeout + unknownAfter) {
        db.checkouts.update(c.id, { state: 'unknown' });
        alerts.clearWhere((a) => a.kind === 'checkout_who' && a.ref_id === c.id, 'expired');
        emit(db.checkouts.get(c.id));
      }
      // 戻す時刻を過ぎた
      const item = db.items.get(c.item_id);
      if (item && item.return_by && !c.overdue_alerted) {
        let due = atTime(c.taken_at, item.return_by);
        if (due <= new Date(c.taken_at)) due = addSeconds(due, 86400); // 戻す時刻より後に持ち出したら翌日
        if (now >= due) {
          const who = c.member_id ? db.members.get(c.member_id)?.name : null;
          alerts.create({
            kind: 'checkout_overdue', item_ids: [item.id], ref_id: c.id,
            message: `${item.name}がまだ戻っていません（${who ? `${who}さんが持っています` : '持ち出した人: 不明'}）`,
          });
          db.checkouts.update(c.id, { overdue_alerted: 1 });
        }
      }
    }
  }

  function list(now) {
    return db.checkouts.recent(iso(addSeconds(now, -86400)));
  }

  bus.on('tray.event', onTrayEvent);
  return { onTrayEvent, assign, candidates, tick, list };
}
module.exports = { createCheckouts };
