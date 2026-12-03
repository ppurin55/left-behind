'use strict';
// スマホ画面用の REST API（コード仕様書 7章 / 実装仕様書 7章）
const express = require('express');
const { iso, dateStr, addSeconds } = require('../core/timeUtil');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bad(message) { const e = new Error(message); e.code = 'bad_request'; return e; }
function notFound() { const e = new Error('見つかりません'); e.code = 'not_found'; return e; }
function conflict(code, message) { const e = new Error(message); e.code = code; return e; }

function name(v, label = '名前') {
  if (typeof v !== 'string') throw bad(`入力が正しくありません（${label}）`);
  const s = v.trim();
  if (s.length < 1 || s.length > 20) throw bad(`入力が正しくありません（${label}は1〜20文字）`);
  return s;
}
function code(v) {
  const s = String(v ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,3}$/.test(s)) throw bad('入力が正しくありません（略号は英数字3文字まで）');
  return s;
}
function time(v, label) { if (!TIME_RE.test(v)) throw bad(`入力が正しくありません（${label}）`); return v; }
function idParam(v) { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw notFound(); return n; }
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const clientIp = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

module.exports = function apiRoutes(s, { production = false } = {}) {
  const { db, clock, settings, alerts, trayState, registration, presence, exit, scheduler, checkouts, deviceCmds, bus } = s;
  const r = express.Router();

  function memberOrNull(v, label = '持ち主') {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || !db.members.get(n)) throw bad(`入力が正しくありません（${label}）`);
    return n;
  }

  function memberView(m) {
    return { id: m.id, name: m.name, presence: presence.stateOf(m.id), phones: db.phones.byMember(m.id).map((p) => ({ id: p.id, label: p.label, mac: p.mac, last_ip: p.last_ip, last_seen_at: p.last_seen_at })) };
  }

  async function me(req) {
    const p = await presence.phoneForIp(clientIp(req));
    return { member_id: p ? p.member_id : null, phone_id: p ? p.id : null, ip: clientIp(req) };
  }

  function buildState(meInfo = { member_id: null, phone_id: null }) {
    const now = clock.now();
    return {
      now: iso(now),
      me: meInfo,
      tray: trayState.snapshot(),
      door_sensor: trayState.doorStatus(),
      items: db.items.active(),
      members: db.members.all().map(memberView),
      today_schedules: scheduler.today(now),
      checkouts: checkouts.list(now),
      alerts: alerts.open(),
      registration: registration.status(),
    };
  }
  s.buildState = buildState;

  // ---- 状態 ----
  r.get('/state', wrap(async (req, res) => res.json(buildState(await me(req)))));
  r.get('/me', wrap(async (req, res) => res.json(await me(req))));

  // ---- 家族とスマホ ----
  r.get('/members', (req, res) => res.json(db.members.all().map(memberView)));
  r.post('/members', (req, res) => {
    const n = name(req.body.name);
    if (db.members.all().some((m) => m.name === n)) throw conflict('name_taken', '同じ名前の家族がいます');
    const m = db.members.insert(n, iso(clock.now()));
    bus.emit('members.updated', {});
    res.status(201).json(memberView(m));
  });
  r.patch('/members/:id', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.members.get(id)) throw notFound();
    const n = name(req.body.name);
    if (db.members.all().some((m) => m.name === n && m.id !== id)) throw conflict('name_taken', '同じ名前の家族がいます');
    db.members.update(id, { name: n });
    bus.emit('members.updated', {});
    res.json(memberView(db.members.get(id)));
  });
  r.delete('/members/:id', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.members.get(id)) throw notFound();
    db.members.remove(id);
    bus.emit('members.updated', {});
    res.json({ ok: true });
  });
  r.post('/phones/register', wrap(async (req, res) => {
    const memberId = memberOrNull(req.body.member_id, '家族');
    if (memberId == null) throw bad('入力が正しくありません（家族）');
    const label = req.body.label ? String(req.body.label).slice(0, 20) : null;
    const p = await presence.registerPhone(memberId, clientIp(req), label, { force: !!req.body.force });
    bus.emit('members.updated', {});
    res.status(201).json(p);
  }));
  r.delete('/phones/:id', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.phones.get(id)) throw notFound();
    db.phones.remove(id);
    bus.emit('members.updated', {});
    res.json({ ok: true });
  });

  // ---- 物 ----
  r.get('/items', (req, res) => res.json(db.items.active()));
  r.post('/items/register', (req, res) => {
    const st = registration.start({ name: name(req.body.name), owner_member_id: memberOrNull(req.body.owner_member_id), code: code(req.body.code) });
    res.status(202).json(st);
  });
  r.post('/items/register/cancel', (req, res) => { registration.cancel(); res.json({ ok: true }); });
  r.patch('/items/:id', (req, res) => {
    const id = idParam(req.params.id);
    const item = db.items.get(id);
    if (!item || !item.active) throw notFound();
    const b = req.body || {};
    const patch = {};
    if ('name' in b) patch.name = name(b.name);
    if ('code' in b) patch.code = code(b.code);
    if ('owner_member_id' in b) patch.owner_member_id = memberOrNull(b.owner_member_id);
    if ('return_by' in b) patch.return_by = b.return_by ? time(b.return_by, '戻す時刻') : null;
    db.items.update(id, patch);
    bus.emit('items.updated', {});
    res.json(db.items.get(id));
  });
  r.delete('/items/:id', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.items.get(id)) throw notFound();
    db.items.update(id, { active: 0 });
    bus.emit('items.updated', {});
    res.json({ ok: true });
  });
  r.put('/items/:id/carry-windows', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.items.get(id)) throw notFound();
    if (!Array.isArray(req.body)) throw bad('入力が正しくありません');
    const rows = req.body.map((w) => {
      if (!/^[01]{7}$/.test(w.days || '') || !w.days.includes('1')) throw bad('入力が正しくありません（曜日）');
      return { days: w.days, start: time(w.start, '開始'), end: time(w.end, '終了') };
    });
    db.items.setCarryWindows(id, rows);
    bus.emit('items.updated', {});
    res.json(db.items.get(id));
  });
  r.put('/items/:id/schedules', (req, res) => {
    const id = idParam(req.params.id);
    if (!db.items.get(id)) throw notFound();
    if (!Array.isArray(req.body)) throw bad('入力が正しくありません');
    const rows = req.body.map((w) => {
      const tol = Number(w.tolerance_min ?? 30);
      if (!Number.isInteger(tol) || tol < 5 || tol > 180) throw bad('入力が正しくありません（許容時間は5〜180分）');
      return { time: time(w.time, '時刻'), tolerance_min: tol };
    });
    db.items.setSchedules(id, rows);
    bus.emit('items.updated', {});
    res.json(db.items.get(id));
  });

  // ---- 設定 ----
  r.get('/settings', (req, res) => res.json(settings.all()));
  r.patch('/settings', (req, res) => { settings.set(req.body || {}); res.json(settings.all()); });
  r.post('/tare', (req, res) => {
    if (!trayState._state.online) throw conflict('tray_offline', 'トレイと通信できません');
    if (trayState.itemsOnTray().length) throw conflict('not_empty', 'トレイの物をすべて下ろしてください');
    deviceCmds.requestTare();
    res.json({ ok: true });
  });

  // ---- 警告・共用の物 ----
  r.post('/alerts/:id/ack', (req, res) => {
    const id = idParam(req.params.id);
    const a = db.alerts.get(id);
    if (!a) throw notFound();
    if (a.status === 'cleared') throw conflict('already_cleared', 'この警告はもう消えています');
    res.json(alerts.ack(id));
  });
  r.post('/alerts/:id/not-leaving', (req, res) => {
    const id = idParam(req.params.id);
    res.json({ cleared: exit.notLeaving(id).map((a) => a.id) });
  });
  r.get('/checkouts/:id/candidates', (req, res) => res.json(checkouts.candidates(idParam(req.params.id))));
  r.post('/checkouts/:id/assign', (req, res) => {
    const memberId = memberOrNull(req.body.member_id, '家族');
    if (memberId == null) throw bad('入力が正しくありません（家族）');
    res.json(checkouts.assign(idParam(req.params.id), memberId));
  });

  // ---- 履歴 ----
  r.get('/history', (req, res) => {
    const now = clock.now();
    const to = req.query.to || dateStr(now);
    const from = req.query.from || dateStr(addSeconds(now, -6 * 86400));
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw bad('入力が正しくありません（日付）');
    const fromTs = `${from}T00:00:00+09:00`;
    const toTs = iso(addSeconds(new Date(`${to}T00:00:00+09:00`), 86400));
    const itemId = req.query.item_id ? Number(req.query.item_id) : null;
    let tray = db.trayEvents.range(fromTs, toTs);
    if (itemId) tray = tray.filter((e) => e.item_ids.includes(itemId));
    const al = db.alerts.range(fromTs, toTs);
    res.json({
      from, to,
      tray_events: tray,
      door_events: db.doorEvents.range(fromTs, toTs),
      presence_log: db.presenceLog.range(fromTs, toTs),
      missed_exits: al.filter((a) => a.cleared_reason === 'left_with_item_missing').map((a) => ({ ts: a.cleared_at, member_id: a.member_id, item_ids: a.item_ids })),
      schedule_results: db.scheduleResults.range(from, to),
      checkouts: db.raw.prepare('SELECT * FROM checkouts WHERE taken_at >= ? AND taken_at < ? ORDER BY id').all(fromTs, toTs),
      items: db.raw.prepare('SELECT id, name, code, owner_member_id, active FROM items ORDER BY id').all(),
    });
  });

  r.get('/door-sensor', (req, res) => res.json({ address: settings.get('door_address'), ...trayState.doorStatus() }));

  // ---- Web Push（実装仕様書 9.13） ----
  r.get('/push/key', (req, res) => res.json({ publicKey: s.push.publicKey() }));
  r.post('/push/subscribe', wrap(async (req, res) => {
    const body = req.body || {};
    let memberId = memberOrNull(body.member_id, '家族');
    if (memberId == null) memberId = (await me(req)).member_id;
    const row = s.push.subscribe(memberId, body.subscription, req.get('user-agent'));
    res.json({ id: row.id, member_id: row.member_id });
  }));
  r.delete('/push/subscribe', (req, res) => {
    s.push.unsubscribe((req.body || {}).endpoint);
    res.json({ ok: true });
  });
  r.post('/push/test', wrap(async (req, res) => {
    const body = req.body || {};
    let memberId = memberOrNull(body.member_id, '家族');
    if (memberId == null) memberId = (await me(req)).member_id;
    if (memberId == null) throw bad('先にこのスマホを家族に登録してください');
    res.json(await s.push.sendTest(memberId));
  }));
  r.get('/push/status', wrap(async (req, res) => {
    const m = await me(req);
    res.json({ available: s.push.available, member_id: m.member_id, subscriptions: m.member_id == null ? 0 : s.push.count(m.member_id) });
  }));

  // ---- 開発用 ----
  r.post('/dev/door', (req, res) => {
    if (production) throw notFound();
    const out = exit.handleDoorOpened({ source: 'dev', ts: clock.now() });
    res.json({ door_event_id: out.door.id, result: out.result, targets: out.targets });
  });

  return r;
};
