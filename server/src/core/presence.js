'use strict';
// スマホの在宅確認（実装仕様書 9.7 / 仕様書第2版 6章）
const { iso, secondsBetween } = require('./timeUtil');

const ARP_RE = /\(([\d.]+)\) at ([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5})/i;

/** macOS の arp は 0 を省くので 2桁にそろえる */
function normalizeMac(mac) {
  return mac.toLowerCase().split(/[:-]/).map((p) => p.padStart(2, '0')).join(':');
}

function parseArp(text) {
  const map = new Map(); // mac → ip
  for (const line of String(text).split('\n')) {
    if (/incomplete/i.test(line)) continue;
    const m = line.match(ARP_RE);
    if (m) map.set(normalizeMac(m[2]), m[1]);
  }
  return map;
}

/**
 * exec(cmd, args) → Promise<{ code, stdout }>。テストでは差し替える。
 */
function createPresence({ db, clock, bus, settings, log, exec }) {
  const state = { byMember: new Map(), lastDoor: null, timer: null, running: false };

  function entry(memberId) {
    if (!state.byMember.has(memberId)) state.byMember.set(memberId, { state: 'unknown', lastSeen: null });
    return state.byMember.get(memberId);
  }

  async function ping(ip) {
    try { const r = await exec('ping', ['-c', '1', '-t', '1', ip]); return r.code === 0; } catch { return false; }
  }
  async function arpAll() {
    try { const r = await exec('arp', ['-an']); return parseArp(r.stdout); } catch { return new Map(); }
  }
  async function arpOne(ip) {
    try { const r = await exec('arp', ['-n', ip]); return [...parseArp(r.stdout).keys()][0] || null; } catch { return null; }
  }

  function change(memberId, newState, now, doorEventId = null) {
    const e = entry(memberId);
    const prev = e.state;
    e.state = newState;
    db.presenceLog.insert({ ts: iso(now), member_id: memberId, state: newState, door_event_id: doorEventId });
    log && log.info(`presence: member ${memberId} ${prev} → ${newState}`);
    bus.emit('presence.changed', { member_id: memberId, state: newState, prev, ts: iso(now), door_event_id: doorEventId });
  }

  async function sweep() {
    if (state.running) return;
    state.running = true;
    try {
      const phones = db.phones.all();
      const results = await Promise.all(phones.map(async (p) => ({ p, ok: p.last_ip ? await ping(p.last_ip) : false })));
      const arp = await arpAll();
      const now = clock.now();
      // IP が変わっていれば直す
      for (const { p } of results) {
        const ip = arp.get(p.mac);
        if (ip && ip !== p.last_ip) { db.phones.setIp(p.id, ip); p.last_ip = ip; }
      }
      const seen = new Set();
      for (const { p, ok } of results) {
        if (ok) { seen.add(p.member_id); db.phones.touch(p.id, p.last_ip, iso(now)); }
      }
      apply(now, seen, new Set(phones.map((p) => p.member_id)));
    } finally {
      state.running = false;
    }
  }

  /** seen: 応答した家族、withPhone: スマホを登録している家族 */
  function apply(now, seen, withPhone) {
    for (const m of db.members.all()) {
      const e = entry(m.id);
      if (!withPhone.has(m.id)) { e.state = 'unknown'; continue; }
      if (seen.has(m.id)) {
        e.lastSeen = now;
        if (e.state === 'away') change(m.id, 'home', now);
        else e.state = 'home';
        continue;
      }
      const door = state.lastDoor;
      if (e.state === 'home' && door) {
        const doorTs = new Date(door.ts);
        const silentSinceDoor = !e.lastSeen || e.lastSeen <= doorTs;
        if (silentSinceDoor && secondsBetween(doorTs, now) >= settings.get('away_after_s')) {
          change(m.id, 'away', now, door.id);
        }
      }
    }
  }

  function stateOf(memberId) {
    const e = state.byMember.get(memberId);
    return e ? e.state : 'unknown';
  }

  function all() { return db.members.all().map((m) => ({ member_id: m.id, state: stateOf(m.id) })); }

  async function registerPhone(memberId, ip, label, { force = false } = {}) {
    if (!db.members.get(memberId)) { const e = new Error('見つかりません'); e.code = 'not_found'; throw e; }
    await ping(ip);
    const mac = await arpOne(ip);
    if (!mac) {
      const e = new Error('このスマホを見分けられません。Wi-Fiのプライベートアドレスを「固定」か「オフ」にしてください');
      e.code = 'mac_not_found'; throw e;
    }
    const ex = db.phones.byMac(mac);
    if (ex && ex.member_id !== memberId && !force) {
      const e = new Error('このスマホはほかの家族で登録されています'); e.code = 'mac_taken'; throw e;
    }
    const phone = db.phones.upsert({ member_id: memberId, mac, last_ip: ip, label, ts: iso(clock.now()) });
    const e = entry(memberId);
    e.state = 'home'; e.lastSeen = clock.now();
    return phone;
  }

  /** 接続元 IP から登録済みのスマホを探す */
  async function phoneForIp(ip) {
    let p = db.phones.byIp(ip);
    if (p) return p;
    const mac = await arpOne(ip);
    if (!mac) return null;
    p = db.phones.byMac(mac);
    if (p) db.phones.setIp(p.id, ip);
    return p || null;
  }

  function onDoorEvent(ev) { state.lastDoor = ev; }

  function start() {
    sweep().catch((e) => log && log.error('presence sweep', e));
    const loop = () => {
      state.timer = setTimeout(() => { sweep().catch((e) => log && log.error('presence sweep', e)).finally(loop); }, settings.get('ping_interval_s') * 1000);
    };
    loop();
  }
  function stop() { clearTimeout(state.timer); }

  bus.on('door.event', onDoorEvent);
  return { start, stop, sweep, apply, stateOf, all, registerPhone, phoneForIp, onDoorEvent, _state: state };
}
module.exports = { createPresence, parseArp, normalizeMac };
