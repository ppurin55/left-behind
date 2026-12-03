// 登録・設定画面（実装仕様書 10.2）
import { api, connect, header, fmt, esc, toast, registerSW, pushSupport, pushSubscribed, enablePush, pushNotice, pushReasonText } from './app.js';

header('settings.html');
const $ = (id) => document.getElementById(id);
const DAY = ['月', '火', '水', '木', '金', '土', '日'];
let state = null;
let editing = new Set(); // 開いている物（描き直しで閉じないように）

function ownerOptions(selected) {
  return `<option value="">共用（家族みんな）</option>` +
    state.members.map((m) => `<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
}

function daysInput(days, idx) {
  return `<span class="days">${DAY.map((d, i) => `<label><input type="checkbox" data-day="${i}" ${days[i] === '1' ? 'checked' : ''}>${d}</label>`).join('')}</span>`;
}
function windowRow(w = { days: '1111100', start: '07:00', end: '09:00' }) {
  return `<div class="row win" style="margin:6px 0">${daysInput(w.days)}<input type="time" class="ws" value="${w.start}">〜<input type="time" class="we" value="${w.end}"><button type="button" class="rm">×</button></div>`;
}
function scheduleRow(s = { time: '08:00', tolerance_min: 30 }) {
  return `<div class="row sch" style="margin:6px 0"><input type="time" class="st" value="${s.time}">前後<input type="number" class="tol" min="5" max="180" value="${s.tolerance_min}" style="width:5em">分<button type="button" class="rm">×</button></div>`;
}

function renderItems() {
  if (!state.items.length) { $('items').innerHTML = '<p class="muted">まだ登録した物はありません</p>'; return; }
  $('items').innerHTML = state.items.map((i) => `
    <details class="item" data-id="${i.id}" ${editing.has(i.id) ? 'open' : ''}>
      <summary><span class="code">${esc(i.code)}</span><span class="grow" style="flex:1">${esc(i.name)}</span>
        <span class="muted">${fmt.weight(i.weight_g)}・${i.owner_member_id ? esc((state.members.find((m) => m.id === i.owner_member_id) || {}).name) : '共用'}</span></summary>
      <div class="sub-block">
        <label class="field">名前<input class="f-name" value="${esc(i.name)}" maxlength="20"></label>
        <label class="field">持ち主<select class="f-owner">${ownerOptions(i.owner_member_id)}</select></label>
        <label class="field">略号<input class="f-code" value="${esc(i.code)}" maxlength="3" style="text-transform:uppercase"></label>
        <div class="field">持ち出す時間帯（扉が開いた時、この間にトレイに残っていれば知らせる）
          <div class="wins">${i.carry_windows.map(windowRow).join('')}</div>
          <button type="button" class="add-win">時間帯を足す</button></div>
        <div class="field">通知の時刻（この間に取られなければ知らせる。薬など）
          <div class="schs">${i.schedules.map(scheduleRow).join('')}</div>
          <button type="button" class="add-sch">時刻を足す</button></div>
        ${i.owner_member_id ? '' : `<label class="field">戻す時刻（共用の物。過ぎても戻らなければ知らせる）<input type="time" class="f-return" value="${i.return_by || ''}"></label>`}
        <div class="row" style="margin-top:10px"><button type="button" class="primary save">保存</button><button type="button" class="danger del">削除</button></div>
        <p class="muted">重さを測り直す時は、削除してから登録し直してください。</p>
      </div>
    </details>`).join('');
}

function renderMembers() {
  const P = { home: '在宅', away: '外出', unknown: 'スマホ未登録' };
  $('member-list').innerHTML = state.members.map((m) => `<li><span class="grow">${esc(m.name)} <span class="muted">${P[m.presence]}</span>
      ${m.phones.map((p) => `<div class="muted">${esc(p.label || 'スマホ')} ${p.mac} <button data-unphone="${p.id}" style="min-height:28px;padding:2px 8px">外す</button></div>`).join('')}</span>
      <button class="danger" data-delmember="${m.id}">削除</button></li>`).join('') || '<li class="muted">家族を追加してください</li>';
  const mine = state.me.member_id;
  $('this-phone').innerHTML = mine
    ? `<p>このスマホは <b>${esc((state.members.find((m) => m.id === mine) || {}).name)}</b> さんのものとして登録されています。</p>`
    : state.members.length ? `<div class="row">このスマホを<select id="phone-member">${state.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>さんのものにする
        <button id="phone-register" class="primary">登録</button></div>
        <p class="muted">家のWi-Fiで、このスマホのWi-Fiのプライベートアドレスを「固定」か「オフ」にしてから押してください。</p>` : '';
  $('reg-owner').innerHTML = ownerOptions(mine);
}

function renderDevices() {
  const t = state.tray, d = state.door_sensor;
  $('devices').innerHTML = `<ul class="list">
    <li><span class="grow">トレイ</span><span class="pill ${t.online ? 'ok' : 'warn'}">${t.online ? '通信中' : '通信できません'}</span><span class="muted">${fmt.weight(t.weight_g)}</span></li>
    <li><span class="grow">扉センサー <span class="muted">${esc(settingsCache.door_address || 'アドレス未設定')}</span></span>
      <span class="pill ${d.online ? 'ok' : 'warn'}">${d.online ? '通信中' : '未受信'}</span>
      <span class="muted">${d.battery != null ? `電池${d.battery}%・` : ''}${d.last_seen ? `最後 ${fmt.time(d.last_seen)}` : ''}</span></li></ul>`;
}

const LABELS = {
  tolerance_g: '照合の誤差（g）', stable_g: '安定とみなす変動（g）', min_item_g: '登録できる最小の重さ（g）', min_gap_g: '見分けられる重さの差（g）',
  register_timeout_s: '登録で置くまでの時間（秒）', recent_take_s: '扉の何秒前までに取った人を「出かける人」にするか', arrive_window_s: '帰宅とみなす扉の前後（秒）',
  ping_interval_s: '在宅確認の間隔（秒）', away_after_s: '扉の後、何秒応答が無ければ「出かけた」か', exit_expire_s: '扉の警告を自動で消す（秒）',
  exit_item_cooldown_s: '同じ物を続けて知らせない（秒）', remind_interval_s: '鳴らし直す間隔（秒）', remind_max: '鳴らし直す回数',
  who_timeout_s: '共用: 全員に聞くまで（秒）', unknown_after_s: '共用: 「不明」にするまで（秒）', tray_offline_s: 'トレイの通信切れ（秒）',
  door_offline_s: '扉センサーの通信切れ（秒）', battery_low: '電池が少ない（%）', door_address: '扉センサーのMACアドレス', scale_factor: '重さの補正係数',
};
let settingsCache = {};
async function loadSettings() {
  settingsCache = await api('GET', '/api/settings');
  $('settings').innerHTML = Object.keys(LABELS).map((k) => `<label class="field">${LABELS[k]}<input data-key="${k}" value="${esc(settingsCache[k])}"></label>`).join('');
}

function render(st) {
  state = st;
  // 入力中の欄を壊さないよう、物の一覧は開いていない時だけ描き直す
  if (!document.activeElement || !document.activeElement.closest('#items')) renderItems();
  renderMembers();
  renderDevices();
  if (st.registration.active) showProgress(true);
}

// ---- 登録 ----
function showProgress(on) { $('reg-form').classList.toggle('hidden', on); $('reg-progress').classList.toggle('hidden', !on); }
$('reg-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await api('POST', '/api/items/register', { name: f.get('name'), code: f.get('code'), owner_member_id: f.get('owner') ? Number(f.get('owner')) : null });
    $('reg-count').textContent = '10'; $('reg-msg').textContent = 'トレイに置いてください'; showProgress(true);
  } catch (err) { toast(err.message || '登録を始められませんでした'); }
};
$('reg-cancel').onclick = () => api('POST', '/api/items/register/cancel').catch(() => {});

// ---- 物の編集 ----
$('items').addEventListener('toggle', (e) => {
  const id = Number(e.target.dataset.id);
  if (e.target.open) editing.add(id); else editing.delete(id);
}, true);
$('items').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const box = b.closest('details.item');
  const id = Number(box.dataset.id);
  if (b.classList.contains('add-win')) box.querySelector('.wins').insertAdjacentHTML('beforeend', windowRow());
  if (b.classList.contains('add-sch')) box.querySelector('.schs').insertAdjacentHTML('beforeend', scheduleRow());
  if (b.classList.contains('rm')) b.parentElement.remove();
  if (b.classList.contains('del')) {
    if (!window.confirm('この物を削除しますか？')) return;
    await api('DELETE', `/api/items/${id}`).catch((err) => toast(err.message));
    editing.delete(id); conn.refresh();
  }
  if (b.classList.contains('save')) {
    try {
      const owner = box.querySelector('.f-owner').value;
      const patch = { name: box.querySelector('.f-name').value, code: box.querySelector('.f-code').value, owner_member_id: owner ? Number(owner) : null };
      const ret = box.querySelector('.f-return'); if (ret) patch.return_by = ret.value || null;
      await api('PATCH', `/api/items/${id}`, patch);
      const wins = [...box.querySelectorAll('.win')].map((w) => ({
        days: [...w.querySelectorAll('[data-day]')].map((c) => (c.checked ? '1' : '0')).join(''),
        start: w.querySelector('.ws').value, end: w.querySelector('.we').value,
      }));
      await api('PUT', `/api/items/${id}/carry-windows`, wins);
      const schs = [...box.querySelectorAll('.sch')].map((w) => ({ time: w.querySelector('.st').value, tolerance_min: Number(w.querySelector('.tol').value) }));
      await api('PUT', `/api/items/${id}/schedules`, schs);
      toast('保存しました');
      b.blur(); conn.refresh();
    } catch (err) { toast(err.message || '保存できませんでした'); }
  }
});

// ---- 家族とスマホ ----
$('member-form').onsubmit = async (e) => {
  e.preventDefault();
  try { await api('POST', '/api/members', { name: e.target.name.value }); e.target.reset(); conn.refresh(); } catch (err) { toast(err.message); }
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.delmember && window.confirm('この家族を削除しますか？')) { await api('DELETE', `/api/members/${b.dataset.delmember}`); conn.refresh(); }
    if (b.dataset.unphone) { await api('DELETE', `/api/phones/${b.dataset.unphone}`); conn.refresh(); }
    if (b.id === 'phone-register') {
      try { await api('POST', '/api/phones/register', { member_id: Number($('phone-member').value), label: navigator.userAgent.includes('iPhone') ? 'iPhone' : 'スマホ' }); }
      catch (err) {
        if (err.error !== 'mac_taken' || !window.confirm(`${err.message}。このまま登録し直しますか？`)) throw err;
        await api('POST', '/api/phones/register', { member_id: Number($('phone-member').value), force: true });
      }
      toast('このスマホを登録しました'); conn.refresh();
    }
    if (b.id === 'tare') { await api('POST', '/api/tare'); toast('ゼロ合わせを送りました'); }
    if (b.id === 'save-settings') {
      const patch = {};
      for (const el of document.querySelectorAll('[data-key]')) if (String(settingsCache[el.dataset.key]) !== el.value) patch[el.dataset.key] = el.value;
      await api('PATCH', '/api/settings', patch); await loadSettings(); renderDevices(); toast('保存しました');
    }
  } catch (err) { toast(err.message || '失敗しました'); }
});

const conn = connect(render, {
  'register.progress': (d) => { showProgress(true); $('reg-count').textContent = d.remaining_s; $('reg-msg').textContent = d.message; },
  'register.done': (d) => { showProgress(false); $('reg-form').reset(); toast(`${d.item.name}: ${fmt.weight(d.item.weight_g)}で登録しました`, 4000); },
  'register.failed': (d) => { showProgress(false); toast(d.message, 4000); },
});
loadSettings().catch(() => {});
if (location.hash) setTimeout(() => document.querySelector(location.hash)?.scrollIntoView(), 300);

// ---- スマホへの通知 ----
async function renderPush() {
  pushNotice($('push-notice'));
  const sup = pushSupport();
  let st = { available: false, subscriptions: 0, member_id: null };
  try { st = await api('GET', '/api/push/status'); } catch { /* 古いサーバ */ }
  const here = await pushSubscribed().catch(() => false);
  let text;
  if (!st.available) text = 'このサーバでは通知を使えません（HTTPSの準備を確認してください）';
  else if (!sup.ok) text = pushReasonText(sup.reason);
  else if (here) text = `このスマホは通知を受け取ります${st.member_id ? `（この家族の通知先: ${st.subscriptions}台）` : '（家族に登録すると自分宛ての警告も届きます）'}`;
  else text = 'まだ通知を有効にしていません';
  $('push-status').textContent = text;
  $('push-enable').disabled = !st.available || !sup.ok;
  $('push-enable').textContent = here ? '通知を登録し直す' : '通知を有効にする';
  $('push-test').disabled = !here || !st.member_id;
}
registerSW().then(renderPush);
$('push-enable').onclick = async () => {
  try {
    await enablePush(conn.state && conn.state.me ? conn.state.me.member_id : null);
    toast('通知を有効にしました');
  } catch (err) { toast(err.message || '通知を有効にできませんでした', 5000); }
  renderPush();
};
$('push-test').onclick = async () => {
  try {
    const r = await api('POST', '/api/push/test', {});
    toast(r.sent ? `${r.sent}台に送りました` : '送れませんでした。もう一度「通知を登録し直す」を押してください', 4000);
  } catch (err) { toast(err.message || '送れませんでした', 4000); }
  renderPush();
};
