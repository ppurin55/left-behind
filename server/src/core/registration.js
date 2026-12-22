'use strict';
// 物の登録（実装仕様書 9.4 / 仕様書第2版 7章）
const { iso, round1, secondsBetween, addSeconds } = require('./timeUtil');

const MESSAGES = {
  timeout: '時間内に置かれませんでした',
  too_light: '軽すぎて測れません',
  decreased: '重さが減りました',
  too_close: (name) => `${name}と重さが近く見分けられません`,
  unstable: '重さが安定しませんでした',
  cancelled: '登録をやめました',
};

function createRegistration({ db, clock, bus, settings, trayState, weightTracker }) {
  let st = { active: false };

  function isActive() { return st.active; }

  function start({ name, owner_member_id = null, code }) {
    if (st.active) { const e = new Error('ほかの物を登録中です'); e.code = 'busy'; throw e; }
    if (!trayState._state.online) { const e = new Error('トレイと通信できません'); e.code = 'tray_offline'; throw e; }
    const now = clock.now();
    const base = weightTracker.confirmed() ?? weightTracker.current().weight_g; // まだ分からなければ null（最初の確定値を基準にする）
    st = { active: true, name, owner_member_id, code, base, startedAt: now, deadline: addSeconds(now, settings.get('register_timeout_s')) };
    progress(now);
    return status();
  }

  function finish(ok, payload) {
    st = { active: false };
    if (ok) bus.emit('register.done', { item: payload });
    else bus.emit('register.failed', { reason: payload.reason, message: payload.message });
  }

  function fail(reason, extra) {
    const m = MESSAGES[reason];
    finish(false, { reason, message: typeof m === 'function' ? m(extra) : m });
  }

  function cancel() { if (st.active) fail('cancelled'); }

  /** 重さが確定した時（weightTracker から、登録中だけ呼ばれる） */
  function onSettled({ weight_g, ts }) {
    if (!st.active) return;
    if (st.base == null) { st.base = weight_g; return; }
    const diff = round1(weight_g - st.base);
    const minItem = settings.get('min_item_g');
    if (diff <= -minItem) return fail('decreased');
    if (diff < minItem) return; // 待ち続ける
    const near = db.items.active().find((i) => Math.abs(i.weight_g - diff) <= settings.get('min_gap_g'));
    if (near) return fail('too_close', near.name);
    const item = db.items.insert({
      name: st.name, code: st.code, weight_g: diff, owner_member_id: st.owner_member_id,
      on_tray: 1, created_at: iso(ts || clock.now()),
    });
    db.trayEvents.insert({ ts: iso(ts || clock.now()), type: 'register', item_ids: [item.id], delta_g: diff, weight_g });
    finish(true, item);
    bus.emit('tray.updated', trayState.snapshot());
  }

  function progress(now) {
    const remaining = Math.max(0, Math.ceil(secondsBetween(now, st.deadline)));
    const cur = weightTracker.current();
    const message = cur.stable ? `${remaining}秒以内にトレイに置いてください` : '手を離してください';
    bus.emit('register.progress', { remaining_s: remaining, message, name: st.name });
  }

  function tick(now) {
    if (!st.active) return;
    if (now >= st.deadline) {
      const cur = weightTracker.current();
      if (!cur.stable) return fail('unstable');
      const diff = st.base == null || cur.weight_g == null ? 0 : cur.weight_g - st.base;
      if (diff >= settings.get('min_item_g')) { // 安定した報告が1回だけ届いていた。その値で決める
        weightTracker.accept(cur.weight_g);
        return onSettled({ weight_g: cur.weight_g, ts: now });
      }
      if (diff >= 1 && diff < settings.get('min_item_g')) return fail('too_light');
      return fail('timeout');
    }
    progress(now);
  }

  function status() {
    return st.active ? { active: true, name: st.name, deadline: iso(st.deadline) } : { active: false };
  }

  return { start, cancel, isActive, onSettled, tick, status, _state: () => st };
}
module.exports = { createRegistration };
