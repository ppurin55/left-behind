'use strict';
// SQLite の接続と、よく使う問い合わせ（実装仕様書 6.1）
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { DEFAULTS } = require('./core/settings');

const J = (v) => JSON.stringify(v ?? []);
const P = (s) => { try { return JSON.parse(s); } catch { return []; } };

function open(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new Database(file);
  if (file !== ':memory:') raw.pragma('journal_mode = WAL');
  raw.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const ins = raw.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULTS)) ins.run(k, String(v));

  const q = (sql) => raw.prepare(sql);
  const parseAlert = (r) => r && { ...r, item_ids: P(r.item_ids), sound: !!r.sound };
  const parseEvent = (r) => r && { ...r, item_ids: P(r.item_ids) };

  // 物に時間帯と時刻を付ける
  function withRelations(item) {
    if (!item) return item;
    return {
      ...item,
      on_tray: !!item.on_tray,
      active: !!item.active,
      carry_windows: q('SELECT days, start, end FROM carry_windows WHERE item_id = ? ORDER BY id').all(item.id),
      schedules: q('SELECT id, time, tolerance_min FROM schedules WHERE item_id = ? ORDER BY time').all(item.id),
    };
  }

  function update(table, id, patch, allowed) {
    const keys = Object.keys(patch).filter((k) => allowed.includes(k));
    if (!keys.length) return;
    q(`UPDATE ${table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...patch, id });
  }

  const db = {
    raw,
    tx: (fn) => raw.transaction(fn)(),
    close: () => raw.close(),

    members: {
      all: () => q('SELECT * FROM members ORDER BY id').all(),
      get: (id) => q('SELECT * FROM members WHERE id = ?').get(id),
      insert: (name, ts) => db.members.get(q('INSERT INTO members(name, created_at) VALUES (?, ?)').run(name, ts).lastInsertRowid),
      update: (id, patch) => update('members', id, patch, ['name']),
      remove: (id) => q('DELETE FROM members WHERE id = ?').run(id),
    },

    phones: {
      all: () => q('SELECT * FROM phones ORDER BY id').all(),
      get: (id) => q('SELECT * FROM phones WHERE id = ?').get(id),
      byMac: (mac) => q('SELECT * FROM phones WHERE mac = ?').get(mac),
      byIp: (ip) => q('SELECT * FROM phones WHERE last_ip = ?').get(ip),
      byMember: (id) => q('SELECT * FROM phones WHERE member_id = ? ORDER BY id').all(id),
      upsert: ({ member_id, mac, last_ip, label, ts }) => {
        const ex = db.phones.byMac(mac);
        if (ex) {
          q('UPDATE phones SET member_id = ?, last_ip = ?, label = ? WHERE id = ?').run(member_id, last_ip, label ?? ex.label, ex.id);
          return db.phones.get(ex.id);
        }
        const r = q('INSERT INTO phones(member_id, mac, last_ip, label, created_at) VALUES (?, ?, ?, ?, ?)').run(member_id, mac, last_ip, label ?? null, ts);
        return db.phones.get(r.lastInsertRowid);
      },
      touch: (id, ip, ts) => q('UPDATE phones SET last_ip = ?, last_seen_at = ? WHERE id = ?').run(ip, ts, id),
      setIp: (id, ip) => q('UPDATE phones SET last_ip = ? WHERE id = ?').run(ip, id),
      remove: (id) => q('DELETE FROM phones WHERE id = ?').run(id),
    },

    items: {
      active: () => q('SELECT * FROM items WHERE active = 1 ORDER BY id').all().map(withRelations),
      get: (id) => withRelations(q('SELECT * FROM items WHERE id = ?').get(id)),
      insert: (row) => {
        const r = q(`INSERT INTO items(name, code, weight_g, owner_member_id, return_by, on_tray, created_at)
                     VALUES (@name, @code, @weight_g, @owner_member_id, @return_by, @on_tray, @created_at)`)
          .run({ return_by: null, on_tray: 1, owner_member_id: null, ...row });
        return db.items.get(r.lastInsertRowid);
      },
      update: (id, patch) => update('items', id, patch, ['name', 'code', 'owner_member_id', 'return_by', 'active']),
      setOnTray: (ids, on) => { const s = q('UPDATE items SET on_tray = ? WHERE id = ?'); for (const id of ids) s.run(on ? 1 : 0, id); },
      setCarryWindows: (id, rows) => db.tx(() => {
        q('DELETE FROM carry_windows WHERE item_id = ?').run(id);
        const s = q('INSERT INTO carry_windows(item_id, days, start, end) VALUES (?, ?, ?, ?)');
        for (const w of rows) s.run(id, w.days, w.start, w.end);
      }),
      setSchedules: (id, rows) => db.tx(() => {
        q('DELETE FROM schedules WHERE item_id = ?').run(id);
        const s = q('INSERT INTO schedules(item_id, time, tolerance_min) VALUES (?, ?, ?)');
        for (const w of rows) s.run(id, w.time, w.tolerance_min ?? 30);
      }),
    },

    schedules: {
      allActive: () => q(`SELECT s.*, i.name AS item_name, i.owner_member_id FROM schedules s
                          JOIN items i ON i.id = s.item_id WHERE i.active = 1 ORDER BY s.time`).all(),
      byItem: (itemId) => q('SELECT * FROM schedules WHERE item_id = ?').all(itemId),
    },

    scheduleResults: {
      ensure: (scheduleId, date) => q("INSERT OR IGNORE INTO schedule_results(schedule_id, date, status) VALUES (?, ?, 'pending')").run(scheduleId, date),
      get: (scheduleId, date) => q('SELECT * FROM schedule_results WHERE schedule_id = ? AND date = ?').get(scheduleId, date),
      update: (id, patch) => update('schedule_results', id, patch, ['status', 'taken_at', 'alert_id']),
      byDate: (date) => q(`SELECT r.*, s.item_id, s.time, s.tolerance_min FROM schedule_results r
                           JOIN schedules s ON s.id = r.schedule_id WHERE r.date = ? ORDER BY s.time`).all(date),
      range: (from, to) => q(`SELECT r.*, s.item_id, s.time FROM schedule_results r
                              JOIN schedules s ON s.id = r.schedule_id WHERE r.date BETWEEN ? AND ? ORDER BY r.date, s.time`).all(from, to),
    },

    trayEvents: {
      insert: (row) => {
        const r = q(`INSERT INTO tray_events(ts, type, item_ids, delta_g, weight_g, error_g, member_id)
                     VALUES (@ts, @type, @item_ids, @delta_g, @weight_g, @error_g, @member_id)`)
          .run({ error_g: null, member_id: null, ...row, item_ids: J(row.item_ids) });
        return db.trayEvents.get(r.lastInsertRowid);
      },
      get: (id) => parseEvent(q('SELECT * FROM tray_events WHERE id = ?').get(id)),
      since: (ts) => q('SELECT * FROM tray_events WHERE ts >= ? ORDER BY ts').all(ts).map(parseEvent),
      range: (from, to) => q('SELECT * FROM tray_events WHERE ts >= ? AND ts < ? ORDER BY ts').all(from, to).map(parseEvent),
    },

    doorEvents: {
      insert: (row) => {
        const r = q('INSERT INTO door_events(ts, source, open_count, battery, result) VALUES (@ts, @source, @open_count, @battery, @result)')
          .run({ open_count: null, battery: null, result: null, ...row });
        return db.doorEvents.get(r.lastInsertRowid);
      },
      get: (id) => q('SELECT * FROM door_events WHERE id = ?').get(id),
      setResult: (id, result) => q('UPDATE door_events SET result = ? WHERE id = ?').run(result, id),
      latest: () => q('SELECT * FROM door_events ORDER BY id DESC LIMIT 1').get(),
      range: (from, to) => q('SELECT * FROM door_events WHERE ts >= ? AND ts < ? ORDER BY ts').all(from, to),
    },

    presenceLog: {
      insert: (row) => q('INSERT INTO presence_log(ts, member_id, state, door_event_id) VALUES (@ts, @member_id, @state, @door_event_id)')
        .run({ door_event_id: null, ...row }),
      range: (from, to) => q('SELECT * FROM presence_log WHERE ts >= ? AND ts < ? ORDER BY ts').all(from, to),
    },

    alerts: {
      insert: (row) => {
        const r = q(`INSERT INTO alerts(ts, kind, member_id, item_ids, door_event_id, ref_id, message, sound)
                     VALUES (@ts, @kind, @member_id, @item_ids, @door_event_id, @ref_id, @message, @sound)`)
          .run({ member_id: null, door_event_id: null, ref_id: null, ...row, item_ids: J(row.item_ids), sound: row.sound === false ? 0 : 1 });
        return db.alerts.get(r.lastInsertRowid);
      },
      get: (id) => parseAlert(q('SELECT * FROM alerts WHERE id = ?').get(id)),
      open: () => q("SELECT * FROM alerts WHERE status IN ('active','acked') ORDER BY id").all().map(parseAlert),
      update: (id, patch) => {
        if ('sound' in patch) patch = { ...patch, sound: patch.sound ? 1 : 0 };
        update('alerts', id, patch, ['status', 'cleared_at', 'cleared_reason', 'remind_count', 'last_remind_at', 'sound', 'message']);
      },
      range: (from, to) => q('SELECT * FROM alerts WHERE ts >= ? AND ts < ? ORDER BY ts').all(from, to).map(parseAlert),
    },

    checkouts: {
      insert: (row) => {
        const r = q(`INSERT INTO checkouts(item_id, taken_event_id, state, taken_at) VALUES (@item_id, @taken_event_id, 'waiting', @taken_at)`).run(row);
        return db.checkouts.get(r.lastInsertRowid);
      },
      get: (id) => q('SELECT * FROM checkouts WHERE id = ?').get(id),
      update: (id, patch) => update('checkouts', id, patch, ['state', 'member_id', 'assigned_at', 'returned_at', 'overdue_alerted']),
      openByItem: (itemId) => q("SELECT * FROM checkouts WHERE item_id = ? AND state != 'returned' ORDER BY id DESC LIMIT 1").get(itemId),
      open: () => q("SELECT * FROM checkouts WHERE state != 'returned' ORDER BY id").all(),
      recent: (since) => q("SELECT * FROM checkouts WHERE state != 'returned' OR returned_at >= ? ORDER BY id").all(since),
    },

    push: {
      all: () => q('SELECT * FROM push_subscriptions ORDER BY id').all(),
      forMember: (id) => q('SELECT * FROM push_subscriptions WHERE member_id = ? ORDER BY id').all(id),
      byEndpoint: (ep) => q('SELECT * FROM push_subscriptions WHERE endpoint = ?').get(ep),
      upsert: ({ member_id, endpoint, p256dh, auth, user_agent, ts }) => {
        q(`INSERT INTO push_subscriptions(member_id, endpoint, p256dh, auth, user_agent, created_at)
           VALUES (@member_id, @endpoint, @p256dh, @auth, @user_agent, @ts)
           ON CONFLICT(endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh,
             auth = excluded.auth, user_agent = excluded.user_agent, fail_count = 0`).run({ member_id, endpoint, p256dh, auth, user_agent, ts });
        return db.push.byEndpoint(endpoint);
      },
      removeEndpoint: (ep) => q('DELETE FROM push_subscriptions WHERE endpoint = ?').run(ep),
      ok: (id, ts) => q('UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE id = ?').run(ts, id),
      fail: (id) => q('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?').run(id),
    },

    settings: {
      all: () => q('SELECT key, value FROM settings').all(),
      set: (k, v) => q('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v),
    },
  };
  return db;
}

module.exports = { open };
