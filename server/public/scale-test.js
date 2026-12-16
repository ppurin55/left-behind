// 重さの確認ページ（arduino/TESTS.md の scale-web-test 用）．開閉センサーや通知は使わない．
import { api, toast, header } from './app.js';

header('');
const $ = (id) => document.getElementById(id);
const g = (v) => `${v > 0 ? '+' : ''}${(Math.round(v * 10) / 10).toFixed(1)} g`;
const time = (ts) => new Date(ts).toLocaleTimeString('ja-JP');

let current = null;      // 今の重さ
let base = null;         // 基準
let lastAt = 0;          // 最後に受信した時刻（ms）
let logCount = 0;

function showNow() {
  $('now').textContent = current == null ? '—' : `${current.toFixed(1)} g`;
  if (base == null || current == null) { $('diff').textContent = '—'; $('diff').className = 'diff'; return; }
  const d = current - base;
  $('diff').textContent = g(d);
  $('diff').className = `diff ${d >= 0.05 ? 'plus' : d <= -0.05 ? 'minus' : ''}`;
}

function onLive({ weight_g, stable, ts }) {
  lastAt = ts ? new Date(ts).getTime() : Date.now();
  current = weight_g;
  $('stable').textContent = weight_g == null ? '読み取れません' : stable ? '安定' : '揺れています';
  $('stable').className = `pill ${weight_g == null ? 'warn' : stable ? 'ok' : 'late'}`;
  showNow();
}

function onSettled({ weight_g, delta_g, ts }) {
  if (!logCount) $('log').innerHTML = '';
  logCount++;
  const li = document.createElement('li');
  li.innerHTML = `<span class="muted">${time(ts)}</span><b class="grow ${delta_g > 0 ? 'plus' : 'minus'}">${delta_g > 0 ? '増えた' : '減った'} ${g(delta_g)}</b><span class="muted">合計 ${weight_g.toFixed(1)} g</span>`;
  $('log').prepend(li);
}

// 受信が途切れたか（R4 は2秒ごとに送る）
setInterval(() => {
  const on = Date.now() - lastAt < 6000;
  $('link').textContent = lastAt ? (on ? 'トレイから受信中' : 'トレイから届いていません') : 'トレイから受信していません';
  $('link').className = `pill ${on ? 'ok' : 'warn'}`;
}, 1000);

$('set-base').onclick = () => {
  if (current == null) return toast('まだ重さが届いていません');
  base = current;
  $('base-note').textContent = `基準: ${base.toFixed(1)} g（${new Date().toLocaleTimeString('ja-JP')}）`;
  showNow();
};

$('tare').onclick = async () => {
  try {
    await api('POST', '/api/tare');
    toast('ゼロ合わせを頼みました（次の送信で R4 が行います）');
    base = null; $('base-note').textContent = 'ゼロ合わせ後は，基準をもう一度決めてください．'; showNow();
  } catch (e) { toast(e.message || 'ゼロ合わせできませんでした'); }
};

function open() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onmessage = (ev) => {
    const { type, data } = JSON.parse(ev.data);
    if (type === 'state.snapshot' && data.tray && data.tray.last_report_at) onLive({ weight_g: data.tray.weight_g, stable: data.tray.stable, ts: data.tray.last_report_at });
    if (type === 'weight.live') onLive(data);
    if (type === 'weight.settled') onSettled(data);
  };
  ws.onclose = () => setTimeout(open, 3000);
}
open();
