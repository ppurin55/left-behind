// 全画面で使う共通の処理（実装仕様書 10.1）

/** REST API。失敗したら { error, message } を投げる */
export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw { status: res.status, ...data };
  return data;
}

export const fmt = {
  time: (iso) => (iso ? iso.slice(11, 16) : ''),
  date: (iso) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : ''),
  weight: (g) => (g == null ? '—' : `${Math.round(g * 10) / 10}g`),
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(text, ms = 2500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/** 画面上部のナビ */
export function header(current) {
  const tabs = [['index.html', 'ホーム'], ['history.html', '履歴'], ['settings.html', '登録・設定']];
  const h = document.createElement('header');
  h.className = 'top';
  h.innerHTML = `<h1>忘れ物トレイ</h1><nav class="tabs">${tabs.map(([href, label]) =>
    `<a href="${href}" class="${href === current ? 'on' : ''}">${label}</a>`).join('')}</nav>`;
  document.body.prepend(h);
}

// ---- 音と振動 ----
let ctx = null;
export const sound = {
  get enabled() { return !!ctx; },
  async enable() {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume();
    sound.beep(1);
  },
  beep(times = 3) {
    if (!ctx) return;
    for (let i = 0; i < times; i++) {
      const t = ctx.currentTime + i * 0.5;
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, t); g.gain.setValueAtTime(0, t + 0.3);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.32);
    }
  },
};

/** 自分宛て（または全員宛て）で音を出す種類の警告なら鳴らす */
export function notify(alert, me) {
  if (!alert || !alert.sound) return;
  const mine = alert.member_id == null || (me && alert.member_id === me.member_id);
  if (!mine) return;
  sound.beep(3);
  if (navigator.vibrate) navigator.vibrate([300, 200, 300]);
}

/** 画面を消さない（使えるブラウザだけ） */
export async function keepAwake() {
  if (!('wakeLock' in navigator)) return;
  const req = async () => { try { await navigator.wakeLock.request('screen'); } catch { /* 何もしない */ } };
  await req();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') req(); });
}

/**
 * WebSocket につなぎ、状態が変わったら /api/state を取り直して onState(state) を呼ぶ。
 * handlers[type](data, state) も呼ぶ。切れたら3秒後につなぎ直す。
 */
export function connect(onState, handlers = {}) {
  let state = null;
  let timer = null;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { state = await api('GET', '/api/state'); onState(state); } catch { /* 次の変化で取り直す */ }
    }, 150);
  };
  const quiet = new Set(['register.progress', 'weight.live']);
  function open() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onmessage = (ev) => {
      const { type, data } = JSON.parse(ev.data);
      if (type === 'state.snapshot') { state = data; onState(state); }
      else if (!quiet.has(type)) refresh();
      if (type === 'alert.new') notify(data, state && state.me);
      if (type === 'alert.remind') notify(data.alert, state && state.me);
      if (handlers[type]) handlers[type](data, state);
    };
    ws.onclose = () => { setOnline(false); setTimeout(open, 3000); };
    ws.onopen = () => setOnline(true);
  }
  function setOnline(on) {
    let el = document.getElementById('ws-offline');
    if (!el) { el = document.createElement('div'); el.id = 'ws-offline'; el.className = 'banner warn'; el.textContent = 'サーバと通信できません。つなぎ直しています…'; document.querySelector('main').prepend(el); }
    el.classList.toggle('hidden', on);
  }
  open();
  return { refresh, get state() { return state; } };
}

/** 未登録のスマホなら案内を出す */
export function phoneNotice(state, el) {
  if (!el) return;
  if (state.me && state.me.member_id) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="banner info"><div>このスマホはまだ家族に登録されていません。</div>
    <div class="sub">登録すると、自分宛ての警告だけ音と振動で知らせます。</div>
    <div class="actions"><a class="btn" href="settings.html#members">登録・設定へ</a></div></div>`;
}

export const memberName = (state, id) => (state.members.find((m) => m.id === id) || {}).name || '不明';
export const itemName = (state, id) => (state.items.find((i) => i.id === id) || {}).name || '（削除した物）';

// ---- Web Push（実装仕様書 10.1、10.3） ----
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const b64ToBytes = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };

/** sw.js を登録する（HTTPS か localhost の時だけ） */
export async function registerSW() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try { return await navigator.serviceWorker.register('/sw.js', { scope: '/' }); } catch { return null; }
}

/** このスマホで通知を受けられるか → { ok, reason } */
export function pushSupport() {
  if (!window.isSecureContext) return { ok: false, reason: 'http' };
  if (isIOS() && !isStandalone()) return { ok: false, reason: 'ios_not_home' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  return { ok: true, reason: Notification.permission === 'granted' ? 'granted' : 'default' };
}

/** 今このスマホが購読しているか */
export async function pushSubscribed() {
  if (!pushSupport().ok) return false;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return !!(reg && await reg.pushManager.getSubscription());
}

/** ボタンを押した時に呼ぶ。通知の許可を求め、購読をサーバに送る */
export async function enablePush(memberId = null) {
  const sup = pushSupport();
  if (!sup.ok) throw { message: pushReasonText(sup.reason) };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw { message: '通知が許可されませんでした。スマホの設定でこのページの通知をオンにしてください' };
  const reg = (await registerSW()) || await navigator.serviceWorker.ready;
  await navigator.serviceWorker.ready;
  const { publicKey } = await api('GET', '/api/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // 鍵が変わっていたら取り直す
    const cur = sub.options && sub.options.applicationServerKey;
    const same = cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === publicKey.replace(/=+$/, '');
    if (cur && !same) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  return api('POST', '/api/push/subscribe', { member_id: memberId, subscription: sub.toJSON() });
}

export function pushReasonText(reason) {
  return {
    http: `通知を受けるには https://${location.hostname}:3443/ で開いてください`,
    ios_not_home: 'iPhoneは、共有ボタンから「ホーム画面に追加」し、ホーム画面のアイコンから開くと通知が届きます',
    unsupported: 'このブラウザは通知に対応していません。SafariかChromeの新しい版で開いてください',
    denied: '通知がオフになっています。スマホの設定でこのページ（トレイ）の通知をオンにしてください',
  }[reason] || '';
}

/** 通知を受けられない理由があれば el に案内を出す */
export function pushNotice(el) {
  if (!el) return;
  const sup = pushSupport();
  el.innerHTML = sup.ok ? '' : `<div class="banner warn"><div>${esc(pushReasonText(sup.reason))}</div>
    <div class="sub">ページを閉じている時や家の外でも、警告を通知で受け取れるようになります。</div></div>`;
}
