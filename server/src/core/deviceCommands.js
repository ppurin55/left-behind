'use strict';
// LED に出す内容の決定（実装仕様書 9.11 / コード仕様書 9.9）

function createDeviceCommands({ db, alerts, registration }) {
  let tarePending = false;

  function codesOf(alertList) {
    const ids = [...new Set(alertList.flatMap((a) => a.item_ids))];
    return ids.map((id) => db.items.get(id)).filter(Boolean).map((i) => i.code);
  }

  function pick(now) {
    if (registration.isActive()) return { matrix: 'PUT', blink: false };
    const open = alerts.open();
    const active = (k) => open.filter((a) => a.kind === k && a.status === 'active');
    const exits = active('exit');
    if (exits.length) {
      const codes = codesOf(exits);
      if (codes.length) return { matrix: codes[Math.floor(now.getTime() / 2000) % codes.length], blink: true };
    }
    const co = db.checkouts.open().filter((c) => c.state === 'waiting' || c.state === 'asking_all');
    if (co.length) return { matrix: 'WHO', blink: co.some((c) => c.state === 'asking_all') };
    const sch = active('schedule');
    if (sch.length) { const c = codesOf(sch); if (c.length) return { matrix: c[0], blink: true }; }
    const od = open.filter((a) => a.kind === 'checkout_overdue');
    if (od.length) { const c = codesOf(od); if (c.length) return { matrix: c[0], blink: false }; }
    const ds = open.filter((a) => a.kind === 'door_sensor');
    if (ds.some((a) => a.ref_id === 1)) return { matrix: 'DR?', blink: false };
    if (ds.some((a) => a.ref_id === 2)) return { matrix: 'BAT', blink: false };
    return { matrix: '', blink: false };
  }

  function forTray(now) {
    const r = pick(now);
    const tare = tarePending;
    tarePending = false;
    return { ...r, tare };
  }

  return { forTray, pick, requestTare: () => { tarePending = true; }, tarePending: () => tarePending };
}
module.exports = { createDeviceCommands };
