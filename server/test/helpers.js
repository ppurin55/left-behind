'use strict';
const clock = require('../src/core/clock');
const { buildServices } = require('../src/app');

/** 固定の時刻と、差し替えた ping/arp でサービス一式を作る */
/** web-push の偽物。送った中身を sent に貯め、fail[endpoint] の statusCode で失敗する */
function fakeWebpush() {
  const w = {
    sent: [], fail: {}, vapid: null,
    setVapidDetails: (subject, pub, priv) => { w.vapid = { subject, pub, priv }; },
    generateVAPIDKeys: () => ({ publicKey: 'BPUBLICKEY', privateKey: 'PRIVATE' }),
    sendNotification: async (sub, body, opts) => {
      const code = w.fail[sub.endpoint];
      if (code) { const e = new Error('push failed'); e.statusCode = code; throw e; }
      w.sent.push({ endpoint: sub.endpoint, payload: JSON.parse(body), opts });
    },
  };
  return w;
}

function setup(at = '2026-12-10T07:30:00+09:00') {
  clock.set(at);
  const net = { up: new Set(), macs: new Map() }; // ip → mac
  const exec = async (cmd, args) => {
    if (cmd === 'ping') return { code: net.up.has(args[args.length - 1]) ? 0 : 2, stdout: '' };
    if (cmd === 'arp' && args[0] === '-an') {
      return { code: 0, stdout: [...net.macs].map(([ip, mac]) => `? (${ip}) at ${mac} on en0 ifscope [ethernet]`).join('\n') };
    }
    if (cmd === 'arp' && args[0] === '-n') {
      const mac = net.macs.get(args[1]);
      return { code: 0, stdout: mac ? `? (${args[1]}) at ${mac} on en0 ifscope [ethernet]` : `? (${args[1]}) at (incomplete) on en0` };
    }
    return { code: 1, stdout: '' };
  };
  const webpush = fakeWebpush();
  const s = buildServices({ clock, exec, webpush });
  s.webpush = webpush;
  const events = [];
  const origEmit = s.bus.emit.bind(s.bus);
  s.bus.emit = (t, d) => { events.push({ t, d }); return origEmit(t, d); };
  let seq = 0;
  s.report = (weight_g, stable = true, door) => {
    s.bus.emit('report', { device: 'tray-01', seq: ++seq, weight_g, stable, received_at: clock.now() });
    if (door) s.bus.emit('door.reading', { source: 'r4', ts: clock.now(), ...door });
  };
  /** 安定した重さを2回送る（確定させる） */
  s.put = (w) => { s.report(w); s.report(w); };
  s.events = events;
  s.of = (t) => events.filter((e) => e.t === t).map((e) => e.d);
  s.net = net;
  s.clock = clock;
  return s;
}

/** 家族と物を作る */
function addMember(s, name) { return s.db.members.insert(name, '2026-12-01T00:00:00+09:00'); }
function addItem(s, { name, code, weight_g, owner = null, onTray = true, windows = [], schedules = [], return_by = null }) {
  const it = s.db.items.insert({ name, code, weight_g, owner_member_id: owner, on_tray: onTray ? 1 : 0, return_by, created_at: '2026-12-01T00:00:00+09:00' });
  if (windows.length) s.db.items.setCarryWindows(it.id, windows);
  if (schedules.length) s.db.items.setSchedules(it.id, schedules);
  return s.db.items.get(it.id);
}
const WEEKDAY_MORNING = { days: '1111100', start: '07:00', end: '09:00' };

module.exports = { fakeWebpush, setup, addMember, addItem, WEEKDAY_MORNING, clock };
