'use strict';
// Web Push の購読と送信（実装仕様書 9.13）
// 外から入る接続は作らない。Mac から Apple・Google の通知サーバへ送り出すだけ。
const fs = require('fs');
const path = require('path');
const { iso } = require('./timeUtil');

function bad(code, message) { const e = new Error(message); e.code = code; return e; }

/**
 * @param webpush   web-push モジュール（テストでは偽物に差し替える）。null なら通知は使えない
 * @param vapidPath VAPID 鍵を置くファイル。無ければ作る。null ならメモリの中だけで作る
 */
function createPush({ db, clock, bus, settings, log, webpush, vapidPath = null, subject = 'mailto:admin@example.com' }) {
  let keys = null;
  let available = false;

  if (webpush) {
    try {
      keys = loadKeys();
      webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
      available = true;
    } catch (e) {
      log.error('Web Push を準備できませんでした', e);
    }
  }

  function loadKeys() {
    if (vapidPath && fs.existsSync(vapidPath)) {
      const k = JSON.parse(fs.readFileSync(vapidPath, 'utf8'));
      if (k.publicKey && k.privateKey) return k;
    }
    const k = webpush.generateVAPIDKeys();
    if (vapidPath) {
      fs.mkdirSync(path.dirname(vapidPath), { recursive: true });
      fs.writeFileSync(vapidPath, JSON.stringify(k, null, 2), { mode: 0o600 });
      log.info(`VAPID 鍵を作りました: ${vapidPath}`);
    }
    return k;
  }

  function need() {
    if (!available) throw bad('push_unavailable', 'このサーバでは通知を使えません（HTTPSの準備を確認してください）');
  }

  function publicKey() { need(); return keys.publicKey; }

  function subscribe(memberId, sub, userAgent = null) {
    need();
    const endpoint = sub && sub.endpoint;
    const p256dh = sub && sub.keys && sub.keys.p256dh;
    const auth = sub && sub.keys && sub.keys.auth;
    if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') {
      throw bad('bad_subscription', '通知の登録に失敗しました。もう一度押してください');
    }
    return db.push.upsert({ member_id: memberId, endpoint, p256dh, auth, user_agent: userAgent ? String(userAgent).slice(0, 200) : null, ts: iso(clock.now()) });
  }

  function unsubscribe(endpoint) { db.push.removeEndpoint(String(endpoint || '')); }

  function targets(memberId) {
    return memberId == null ? db.push.all() : db.push.forMember(memberId);
  }

  /** subs に payload を送る → { sent, removed, failed } */
  async function sendTo(subs, payload, topic) {
    const out = { sent: 0, removed: 0, failed: 0 };
    if (!available || !subs.length) return out;
    const body = JSON.stringify(payload);
    const opts = { TTL: settings.get('push_ttl_s'), urgency: 'high' };
    if (topic) opts.topic = topic;
    const results = await Promise.allSettled(subs.map((s) =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, opts)));
    const now = iso(clock.now());
    results.forEach((r, i) => {
      const s = subs[i];
      if (r.status === 'fulfilled') { db.push.ok(s.id, now); out.sent++; return; }
      const code = r.reason && r.reason.statusCode;
      if (code === 404 || code === 410) { db.push.removeEndpoint(s.endpoint); out.removed++; log.info(`通知の宛先を消しました（${code}）: ${s.id}`); return; }
      db.push.fail(s.id); out.failed++;
      log.warn(`通知を送れませんでした（${code || (r.reason && r.reason.message) || '不明'}）: ${s.id}`);
    });
    return out;
  }

  function itemNames(ids) {
    return (ids || []).map((id) => { const it = db.items.get(id); return it ? it.name : null; }).filter(Boolean);
  }

  const TITLES = { exit: '忘れ物', schedule: '時刻の通知', checkout_who: '共用の物', checkout_overdue: '共用の物', door_sensor: '扉センサー', tray_offline: 'トレイ' };

  function sendForAlert(alert, { remind = false } = {}) {
    if (!alert) return Promise.resolve({ sent: 0, removed: 0, failed: 0 });
    const payload = {
      title: TITLES[alert.kind] || 'トレイ', body: alert.message, alert_id: alert.id, kind: alert.kind,
      url: '/', silent: !alert.sound, remind,
    };
    return sendTo(targets(alert.member_id), payload, `alert-${alert.id}`);
  }

  /** 忘れたまま出かけた人に、家の外でもう一度知らせる */
  function sendLeftBehind(alert) {
    if (!alert || alert.member_id == null) return Promise.resolve({ sent: 0, removed: 0, failed: 0 });
    const names = itemNames(alert.item_ids);
    const what = names.length ? names.join('と') : '物';
    return sendTo(targets(alert.member_id), {
      title: '忘れ物', body: `${what}を忘れて出かけました`, alert_id: alert.id, kind: 'left_behind', url: '/history.html', silent: false, remind: false,
    }, `left-${alert.id}`);
  }

  function sendTest(memberId) {
    need();
    return sendTo(targets(memberId), { title: 'トレイ', body: 'テスト通知です。この通知が見えれば準備はできています', kind: 'test', url: '/', silent: false }, 'test');
  }

  /** bus の警告イベントを通知にする */
  function wire() {
    const fire = (p) => p.catch((e) => log.error('push', e));
    bus.on('alert.new', (a) => fire(sendForAlert(a)));
    bus.on('alert.remind', (r) => fire(sendForAlert(r.alert, { remind: true })));
    bus.on('alert.cleared', (c) => { if (c.reason === 'left_with_item_missing') fire(sendLeftBehind(c.alert)); });
  }

  return {
    get available() { return available; },
    publicKey, subscribe, unsubscribe, sendForAlert, sendLeftBehind, sendTest, wire,
    count: (memberId) => targets(memberId).length,
  };
}

module.exports = { createPush };
