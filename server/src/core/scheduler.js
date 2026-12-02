'use strict';
// 時刻の通知（実装仕様書 9.8 / 仕様書第2版 8章）
const { iso, dateStr, atTime, addSeconds, hhmm } = require('./timeUtil');

function createScheduler({ db, clock, bus, alerts }) {
  const state = { date: null };

  function windowOf(s, now) {
    const t = atTime(now, s.time);
    return { from: addSeconds(t, -s.tolerance_min * 60), to: addSeconds(t, s.tolerance_min * 60), at: t };
  }

  function emit(result) { bus.emit('schedule.updated', { schedule_id: result.schedule_id, date: result.date, status: result.status, taken_at: result.taken_at }); }

  /** 今日の結果の行を作る。作った時点で締め切りを過ぎていれば、その日の記録から決める */
  function ensureToday(now) {
    const date = dateStr(now);
    for (const s of db.schedules.allActive()) {
      const r = db.scheduleResults.ensure(s.id, date);
      if (r.changes !== 1) continue;
      const w = windowOf(s, now);
      if (now <= w.to) continue;
      const took = db.trayEvents.range(iso(w.from), iso(w.to)).find((e) => e.type === 'take' && e.item_ids.includes(s.item_id));
      const row = db.scheduleResults.get(s.id, date);
      db.scheduleResults.update(row.id, took ? { status: 'done', taken_at: took.ts } : { status: 'missed' });
    }
  }

  function onTrayEvent(ev) {
    if (ev.type !== 'take') return;
    const now = new Date(ev.ts);
    ensureToday(now);
    const date = dateStr(now);
    for (const itemId of ev.item_ids) {
      const cands = db.schedules.byItem(itemId).map((s) => ({ s, w: windowOf(s, now), r: db.scheduleResults.get(s.id, date) })).filter((c) => c.r);
      // 時間帯の中の pending（近い順）
      const inWin = cands.filter((c) => c.r.status === 'pending' && now >= c.w.from && now <= c.w.to)
        .sort((a, b) => Math.abs(a.w.at - now) - Math.abs(b.w.at - now));
      if (inWin.length) {
        db.scheduleResults.update(inWin[0].r.id, { status: 'done', taken_at: iso(now) });
        emit(db.scheduleResults.get(inWin[0].s.id, date));
        continue;
      }
      // 締め切りを過ぎた missed（一番新しいもの）
      const missed = cands.filter((c) => c.r.status === 'missed' && now > c.w.to).sort((a, b) => b.w.at - a.w.at);
      if (missed.length) {
        const m = missed[0];
        db.scheduleResults.update(m.r.id, { status: 'late', taken_at: iso(now) });
        alerts.clearWhere((a) => a.kind === 'schedule' && a.ref_id === m.r.id, 'item_taken');
        emit(db.scheduleResults.get(m.s.id, date));
      }
    }
  }

  function tick(now) {
    const date = dateStr(now);
    if (state.date && state.date !== date) {
      alerts.clearWhere((a) => a.kind === 'schedule', 'expired');
    }
    state.date = date;
    ensureToday(now);
    for (const s of db.schedules.allActive()) {
      const r = db.scheduleResults.get(s.id, date);
      if (!r || r.status !== 'pending') continue;
      const w = windowOf(s, now);
      if (now > w.to) {
        const a = alerts.create({
          kind: 'schedule', member_id: s.owner_member_id ?? null, item_ids: [s.item_id], ref_id: r.id,
          message: `${s.item_name}（${hhmm(w.at)}）がまだ取られていません`,
        });
        db.scheduleResults.update(r.id, { status: 'missed', alert_id: a.id });
        emit(db.scheduleResults.get(s.id, date));
      }
    }
  }

  function today(now) {
    ensureToday(now);
    return db.scheduleResults.byDate(dateStr(now));
  }

  bus.on('tray.event', onTrayEvent);
  return { tick, onTrayEvent, today, _state: state };
}
module.exports = { createScheduler };
