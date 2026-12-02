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
  const quiet = new Set(['register.progress']);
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
