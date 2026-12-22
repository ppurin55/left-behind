'use strict';
// 差分と物の照合（実装仕様書 9.3）
const { iso, round1 } = require('./timeUtil');

function* combinations(arr, k, start = 0, acc = []) {
  if (acc.length === k) { yield acc.slice(); return; }
  for (let i = start; i < arr.length; i++) { acc.push(arr[i]); yield* combinations(arr, k, i + 1, acc); acc.pop(); }
}

/** 純粋関数。pool から合計が |delta| に近い組み合わせを選ぶ */
function match(delta, pool, tol) {
  const target = Math.abs(delta);
  const found = [];
  for (const k of [1, 2, 3]) {
    if (k > pool.length) break;
    for (const combo of combinations(pool, k)) {
      const err = Math.abs(combo.reduce((s, i) => s + i.weight_g, 0) - target);
      if (err <= tol) found.push({ combo, k, err });
    }
  }
  if (!found.length) return { type: 'unknown', items: [], error_g: null };
  found.sort((a, b) => a.k - b.k || a.err - b.err);
  const top = found[0];
  const tie = found.filter((f) => f.k === top.k && Math.abs(f.err - top.err) < 0.5);
  if (tie.length > 1) return { type: 'unknown', items: [], error_g: null };
  return { type: delta < 0 ? 'take' : 'return', items: top.combo, error_g: round1(top.err) };
}

function createMatcher({ db, clock, bus, settings, trayState }) {
  // 重さがほぼ 0（ゼロ点より軽い時も含む）なら、トレイには何も無い
  const isEmpty = (weight_g) => weight_g < settings.get('tolerance_g');

  function onSettled({ delta_g, weight_g, ts }) {
    const pool = delta_g < 0 ? trayState.itemsOnTray() : trayState.itemsOffTray();
    let r = match(delta_g, pool, settings.get('tolerance_g'));
    // 何も無いはずのトレイに置いた時は、合計の重さそのものでも照合する（前回値のゼロがずれていても分かるように）
    if (delta_g > 0 && r.type === 'unknown' && !trayState.itemsOnTray().length) r = match(weight_g, pool, settings.get('tolerance_g'));
    // 減って空になったら、照合の結果によらず、残っていた物は全部取られた
    if (delta_g < 0 && isEmpty(weight_g) && pool.length > r.items.length) r = { type: 'take', items: pool, error_g: null };
    const ids = r.items.map((i) => i.id);
    const row = db.trayEvents.insert({ ts: iso(ts || clock.now()), type: r.type, item_ids: ids, delta_g, weight_g, error_g: r.error_g });
    if (r.type === 'take') trayState.setOnTray(ids, false);
    if (r.type === 'return') trayState.setOnTray(ids, true);
    bus.emit('tray.event', { ...row, items: r.items });
    bus.emit('tray.updated', trayState.snapshot());
    return row;
  }
  /** 差分なしで確定した時。空なのに残っている記録だけ直す（いつ取ったか分からないので履歴には残さない） */
  function onSteady(weight_g) {
    if (!isEmpty(weight_g)) return;
    const ids = trayState.itemsOnTray().map((i) => i.id);
    if (!ids.length) return;
    trayState.setOnTray(ids, false);
    bus.emit('tray.updated', trayState.snapshot());
  }

  return { onSettled, onSteady, match };
}
module.exports = { createMatcher, match, combinations };
