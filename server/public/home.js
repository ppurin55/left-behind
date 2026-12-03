// ホーム画面（実装仕様書 10.2）
import { api, connect, sound, keepAwake, header, fmt, esc, toast, phoneNotice, memberName, itemName, registerSW, pushSupport, enablePush, pushNotice } from './app.js';

header('index.html');
const $ = (id) => document.getElementById(id);

registerSW();
pushNotice($('push-notice'));

$('enable-sound').onclick = async () => {
  await sound.enable(); keepAwake();
  $('sound-box').classList.add('hidden');
  if (!pushSupport().ok) return;
  try {
    await enablePush(conn.state && conn.state.me ? conn.state.me.member_id : null);
    toast('通知を有効にしました');
  } catch (err) { toast(err.message || '通知を有効にできませんでした', 5000); }
  pushNotice($('push-notice'));
};

const STATUS = { done: ['済', 'ok'], late: ['遅れ', 'late'], missed: ['まだ', 'warn'], pending: ['予定', ''] };
const CO_STATE = { waiting: '誰が持っているか未選択', asking_all: '誰が持っているか未選択', unknown: '持ち出した人: 不明', assigned: '', returned: '戻した' };

function render(st) {
  phoneNotice(st, $('phone-notice'));
  renderAlerts(st);

  const on = st.items.filter((i) => i.on_tray);
  const off = st.items.filter((i) => !i.on_tray);
  $('tray').innerHTML = (on.length ? on.map((i) => `<li><span class="code">${esc(i.code)}</span><span class="grow">${esc(i.name)}</span>
      <span class="muted">${i.owner_member_id ? esc(memberName(st, i.owner_member_id)) : '共用'}</span></li>`).join('')
    : '<li class="muted">何も載っていません</li>') +
    (off.length ? `<li class="muted">持ち出し中: ${off.map((i) => esc(i.name)).join('、')}</li>` : '');

  const t = st.tray, d = st.door_sensor;
  $('status').innerHTML = `<span class="pill ${t.online ? 'ok' : 'warn'}">トレイ ${t.online ? `通信中 ${fmt.weight(t.weight_g)}` : '通信できません'}</span>
    <span class="pill ${d.online ? 'ok' : 'warn'}">扉センサー ${d.online ? `通信中${d.battery != null ? `・電池${d.battery}%` : ''}` : '未受信'}</span>`;

  $('schedules').innerHTML = st.today_schedules.length ? st.today_schedules.map((r) => {
    const [label, cls] = STATUS[r.status];
    return `<li><span class="grow">${esc(itemName(st, r.item_id))} <span class="muted">${r.time}（±${r.tolerance_min}分）</span></span>
      ${r.taken_at ? `<span class="muted">${fmt.time(r.taken_at)}</span>` : ''}<span class="pill ${cls}">${label}</span></li>`;
  }).join('') : '<li class="muted">時刻を設定した物はありません</li>';

  const cos = st.checkouts.filter((c) => c.state !== 'returned');
  $('checkouts').innerHTML = cos.length ? cos.map((c) => `<li><span class="grow">${esc(itemName(st, c.item_id))}</span>
      <span>${c.member_id ? `${esc(memberName(st, c.member_id))}さんが持っています` : `<span class="muted">${CO_STATE[c.state]}</span>`}</span>
      <span class="muted">${fmt.time(c.taken_at)}〜</span></li>`).join('')
    : `<li class="muted">${st.items.some((i) => !i.owner_member_id) ? '共用の物はすべてトレイにあります' : '共用の物は登録されていません'}</li>`;

  const P = { home: ['在宅', 'ok'], away: ['外出', 'info'], unknown: ['スマホ未登録', ''] };
  $('members').innerHTML = st.members.length ? st.members.map((m) => `<li><span class="grow">${esc(m.name)}${st.me.member_id === m.id ? ' <span class="muted">（このスマホ）</span>' : ''}</span>
      <span class="pill ${P[m.presence][1]}">${P[m.presence][0]}</span></li>`).join('')
    : '<li class="muted">登録・設定の画面で家族を追加してください</li>';
}

function renderAlerts(st) {
  const me = st.me.member_id;
  const list = [...st.alerts].sort((a, b) => (b.member_id === me) - (a.member_id === me));
  $('alerts').innerHTML = list.map((a) => {
    const mine = a.member_id == null || a.member_id === me;
    const to = a.member_id == null ? '家族全員' : `${memberName(st, a.member_id)}さん`;
    const quiet = a.status === 'acked' || ['tray_offline', 'door_sensor'].includes(a.kind) || (!mine && a.kind !== 'exit');
    let actions = '';
    if (a.kind === 'exit' && mine) actions = `<button data-ack="${a.id}" class="primary">確認</button><button data-notleaving="${a.id}">出かけない</button>`;
    else if (a.kind === 'checkout_who') {
      const c = st.checkouts.find((x) => x.id === a.ref_id);
      actions = st.members.map((m) => `<button data-assign="${a.ref_id}" data-member="${m.id}">${esc(m.name)}</button>`).join('');
      if (c && c.state === 'asking_all') actions += '<span class="muted">5分たっても選ばれていません</span>';
    } else if (mine && a.status === 'active' && a.sound) actions = `<button data-ack="${a.id}">確認</button>`;
    return `<div class="banner ${quiet ? 'quiet' : 'warn'}">
      <div class="msg">${esc(a.message)}</div>
      <div class="sub">${to}宛て・${fmt.time(a.ts)}${a.status === 'acked' ? '・確認済み' : ''}</div>
      ${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
  }).join('');
}

$('alerts').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.ack) await api('POST', `/api/alerts/${b.dataset.ack}/ack`);
    if (b.dataset.notleaving) await api('POST', `/api/alerts/${b.dataset.notleaving}/not-leaving`);
    if (b.dataset.assign) { await api('POST', `/api/checkouts/${b.dataset.assign}/assign`, { member_id: Number(b.dataset.member) }); toast('記録しました'); }
    conn.refresh();
  } catch (err) { toast(err.message || '失敗しました'); }
});

const conn = connect(render);
