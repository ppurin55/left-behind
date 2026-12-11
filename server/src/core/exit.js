'use strict';
// 扉が開いた時の外出通知（実装仕様書 9.6 / 仕様書第2版 5章）
const { iso, inWindow, secondsBetween, addSeconds } = require('./timeUtil');

/**
 * 純粋関数。扉が開いた時に誰に何を知らせるかを決める。
 * ctx = { now, onTray, recentTakes, presenceOf, arrivalsBefore, lastItemAlertAt, settings, ignoreWindow }
 * ignoreWindow: true なら持ち出す時間帯を見ない（door-test スケッチからの報告の時だけ．本番の tray は送らない）
 * → { result, targets: [{ member_id, item_ids }] }
 */
function decide(ctx) {
  const { now, onTray, recentTakes, presenceOf, arrivalsBefore, lastItemAlertAt, settings, ignoreWindow = false } = ctx;
  if (arrivalsBefore.length) return { result: 'arrival', targets: [] };

  const cooldown = settings.get('exit_item_cooldown_s');
  const owned = onTray.filter((i) => i.owner_member_id != null);
  const inTime = ignoreWindow ? owned : owned.filter((i) => i.carry_windows.some((w) => inWindow(now, w)));
  const cand = inTime.filter((i) => {
    const last = lastItemAlertAt.get(i.id);
    return !last || secondsBetween(last, now) >= cooldown;
  });
  if (!cand.length) {
    const hasWindowed = owned.some((i) => i.carry_windows.length);
    return { result: inTime.length ? 'no_target' : (hasWindowed ? 'outside_window' : 'no_target'), targets: [] };
  }

  const leavers = [...new Set(recentTakes.flatMap((ev) => ev.items)
    .filter((i) => i.owner_member_id != null).map((i) => i.owner_member_id))];

  const group = new Map();
  for (const i of cand) {
    const m = i.owner_member_id;
    if (leavers.length ? !leavers.includes(m) : presenceOf(m) === 'away') continue;
    if (!group.has(m)) group.set(m, []);
    group.get(m).push(i.id);
  }
  const targets = [...group].map(([member_id, item_ids]) => ({ member_id, item_ids }));
  return { result: targets.length ? 'notified' : 'no_target', targets };
}

function messageFor(items) {
  return `${items.map((i) => i.name).join('、')}がトレイに残っています`;
}

function createExit({ db, clock, bus, settings, alerts, trayState, presence, log }) {
  const state = { lastOpenCount: null, lastOpen: false, lastItemAlertAt: new Map(), lastDoor: null };

  function onDoorReading(r) {
    let isNew = false;
    if (r.open_count != null) {
      if (state.lastOpenCount != null && r.open_count > state.lastOpenCount) isNew = true;
      state.lastOpenCount = r.open_count; // 減った時（R4の再起動）も覚え直すだけ
    } else if (r.open && !state.lastOpen) {
      isNew = true;
    }
    state.lastOpen = !!r.open;
    if (!isNew) return null;
    return handleDoorOpened({ source: r.source || 'r4', open_count: r.open_count ?? null, battery: r.battery ?? null, ts: r.ts || clock.now(), test: !!r.test });
  }

  function handleDoorOpened({ source, open_count = null, battery = null, ts, test = false }) {
    const now = new Date(ts);
    // 扉を Mac で受けている時（DOOR_SOURCE=mac）は扉の報告に test が無いので，最後のトレイの報告で door-test かを見る
    const last = trayState && trayState._state.lastReport;
    test = test || !!(last && last.test === true);
    const items = db.items.active();
    const byId = new Map(items.map((i) => [i.id, i]));
    const sinceTake = iso(addSeconds(now, -settings.get('recent_take_s')));
    const recentTakes = db.trayEvents.since(sinceTake)
      .filter((e) => e.type === 'take')
      .map((e) => ({ ...e, items: e.item_ids.map((id) => byId.get(id)).filter(Boolean) }));
    const sinceArr = iso(addSeconds(now, -settings.get('arrive_window_s')));
    const arrivalsBefore = db.presenceLog.range(sinceArr, iso(addSeconds(now, 1))).filter((p) => p.state === 'home');

    const d = decide({
      now, onTray: items.filter((i) => i.on_tray), recentTakes, arrivalsBefore,
      presenceOf: (m) => (presence ? presence.stateOf(m) : 'unknown'),
      lastItemAlertAt: state.lastItemAlertAt, settings, ignoreWindow: test,
    });

    const door = db.doorEvents.insert({ ts: iso(now), source, open_count, battery, result: d.result });
    state.lastDoor = door;
    const created = [];
    for (const t of d.targets) {
      const its = t.item_ids.map((id) => byId.get(id));
      created.push(alerts.create({ kind: 'exit', member_id: t.member_id, item_ids: t.item_ids, door_event_id: door.id, message: messageFor(its) }));
      for (const id of t.item_ids) state.lastItemAlertAt.set(id, now);
    }
    log && log.info(`door opened #${door.id}: ${d.result}${test ? ' (test: 時間帯を見ない)' : ''}`, d.targets);
    bus.emit('door.event', { ...door, targets: d.targets });
    return { door, ...d, alerts: created };
  }

  function exitAlertsOf(doorId) {
    return alerts.open().filter((a) => a.kind === 'exit' && (doorId == null || a.door_event_id === doorId));
  }

  function onPresenceChange(p) {
    const door = state.lastDoor;
    if (!door) return;
    if (p.state === 'home') {
      // 扉の後すぐ帰ってきた人がいれば、帰宅だったとみなす
      if (Math.abs(secondsBetween(door.ts, p.ts)) <= settings.get('arrive_window_s')) {
        const open = exitAlertsOf(door.id);
        if (open.length || door.result === 'notified') {
          for (const a of open) alerts.clear(a.id, 'arrival');
          db.doorEvents.setResult(door.id, 'arrival');
          state.lastDoor = db.doorEvents.get(door.id);
        }
      }
    } else if (p.state === 'away' && p.door_event_id) {
      for (const a of exitAlertsOf(p.door_event_id)) {
        alerts.clear(a.id, a.member_id === p.member_id ? 'left_with_item_missing' : 'other_left');
      }
    }
  }

  function onTrayEvent(ev) {
    if (ev.type !== 'take' || !ev.item_ids.length) return;
    for (const a of exitAlertsOf(null)) {
      const left = a.item_ids.filter((id) => !ev.item_ids.includes(id));
      if (left.length === a.item_ids.length) continue;
      if (!left.length) alerts.clear(a.id, 'item_taken');
      else {
        const its = left.map((id) => db.items.get(id));
        db.raw.prepare('UPDATE alerts SET item_ids = ? WHERE id = ?').run(JSON.stringify(left), a.id);
        alerts.update(a.id, { message: messageFor(its) });
      }
    }
  }

  function notLeaving(alertId) {
    const a = db.alerts.get(alertId);
    if (!a) { const e = new Error('見つかりません'); e.code = 'not_found'; throw e; }
    if (a.status === 'cleared') { const e = new Error('この警告はもう消えています'); e.code = 'already_cleared'; throw e; }
    return exitAlertsOf(a.door_event_id)
      .filter((x) => x.member_id === a.member_id)
      .map((x) => alerts.clear(x.id, 'not_leaving'));
  }

  function tick(now) {
    const exp = settings.get('exit_expire_s');
    for (const a of exitAlertsOf(null)) if (secondsBetween(a.ts, now) >= exp) alerts.clear(a.id, 'expired');
  }

  bus.on('door.reading', onDoorReading);
  bus.on('presence.changed', onPresenceChange);
  bus.on('tray.event', onTrayEvent);
  return { onDoorReading, handleDoorOpened, onPresenceChange, onTrayEvent, notLeaving, tick, lastDoor: () => state.lastDoor, _state: state };
}
module.exports = { createExit, decide };
