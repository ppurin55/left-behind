'use strict';
// 今トレイにある物と、トレイ・扉センサーの通信状態（実装仕様書 9.1）
const { iso, dateStr, secondsBetween } = require('./timeUtil');

function createTrayState({ db, clock, bus, settings, alerts }) {
  const state = {
    lastReport: null,
    lastReportAt: null,
    online: false,
    everOnline: false,
    door: { battery: null, lastSeen: null, online: false, source: null, batteryAlertDate: null },
  };

  function setOnTray(ids, on) { if (ids.length) db.items.setOnTray(ids, on); }
  function itemsOnTray() { return db.items.active().filter((i) => i.on_tray); }
  function itemsOffTray() { return db.items.active().filter((i) => !i.on_tray); }

  function onReport(r) {
    state.lastReport = r;
    state.lastReportAt = r.received_at;
    if (!state.online) {
      state.online = true;
      state.everOnline = true;
      alerts.clearWhere((a) => a.kind === 'tray_offline', 'returned');
      bus.emit('tray.updated', snapshot());
    }
  }

  function onDoorReading(r) {
    const d = state.door;
    d.lastSeen = r.ts;
    d.source = r.source;
    if (r.battery != null) d.battery = r.battery;
    let changed = false;
    if (!d.online) {
      d.online = true; changed = true;
      alerts.clearWhere((a) => a.kind === 'door_sensor' && a.ref_id === 1, 'returned');
    }
    // 電池が少ない（1日1回まで）
    const low = settings.get('battery_low');
    const today = dateStr(r.ts);
    if (d.battery != null && d.battery <= low && d.batteryAlertDate !== today) {
      d.batteryAlertDate = today; changed = true;
      alerts.create({ kind: 'door_sensor', ref_id: 2, message: `扉センサーの電池が少なくなっています（${d.battery}%）`, sound: false });
    }
    if (changed) bus.emit('door.status', doorStatus());
  }

  function tick(now) {
    if (state.online && secondsBetween(state.lastReportAt, now) >= settings.get('tray_offline_s')) {
      state.online = false;
      alerts.create({ kind: 'tray_offline', message: 'トレイと通信できません', sound: false });
      bus.emit('tray.updated', snapshot());
    }
    const d = state.door;
    if (d.online && secondsBetween(d.lastSeen, now) >= settings.get('door_offline_s')) {
      d.online = false;
      alerts.create({ kind: 'door_sensor', ref_id: 1, message: '扉センサーと通信できません', sound: false });
      bus.emit('door.status', doorStatus());
    }
  }

  function snapshot() {
    const r = state.lastReport;
    return {
      online: state.online,
      weight_g: r && r.weight_g != null ? r.weight_g : null,
      stable: r ? !!r.stable : false,
      last_report_at: state.lastReportAt ? iso(state.lastReportAt) : null,
      items_on_tray: itemsOnTray().map((i) => i.id),
    };
  }

  function doorStatus() {
    const d = state.door;
    return { online: d.online, battery: d.battery, last_seen: d.lastSeen ? iso(d.lastSeen) : null, source: d.source };
  }

  bus.on('report', onReport);
  bus.on('door.reading', onDoorReading);
  return { setOnTray, itemsOnTray, itemsOffTray, tick, snapshot, doorStatus, onReport, onDoorReading, _state: state };
}
module.exports = { createTrayState };
