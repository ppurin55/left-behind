// 履歴グラフ（実装仕様書 10.2）
import { api, connect, header, fmt, esc, toast } from './app.js';

header('history.html');
const $ = (id) => document.getElementById(id);
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const hours = (iso) => Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;
const dayStr = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

let day = dayStr(new Date());
let data = null, members = [], dayChart = null, medChart = null;

async function load() {
  const to = day;
  const from = dayStr(new Date(new Date(`${day}T00:00:00+09:00`).getTime() - 6 * 86400e3));
  [data, members] = await Promise.all([api('GET', `/api/history?from=${from}&to=${to}`), api('GET', '/api/members')]);
  render();
}

function render() {
  $('day').textContent = `${fmt.date(day)}（${'日月火水木金土'[new Date(`${day}T12:00:00+09:00`).getDay()]}）`;
  const items = data.items;
  const name = (id) => (items.find((i) => i.id === id) || {}).name || '?';
  const mname = (id) => (members.find((m) => m.id === id) || {}).name || '不明';
  const onDay = (ts) => ts && ts.startsWith(day);
  const ev = data.tray_events.filter((e) => onDay(e.ts) && (e.type === 'take' || e.type === 'return'));
  const used = [...new Set(ev.flatMap((e) => e.item_ids))].map(name);
  const labels = ['扉', ...new Set(used)];

  const pts = (type) => ev.filter((e) => e.type === type).flatMap((e) => e.item_ids.map((id) => ({ x: hours(e.ts), y: name(id), ts: e.ts })));
  const ds = [
    { label: '取った', data: pts('take'), pointStyle: 'circle', backgroundColor: css('--accent'), borderColor: css('--accent'), pointRadius: 6 },
    { label: '戻した', data: pts('return'), pointStyle: 'circle', backgroundColor: 'transparent', borderColor: css('--accent'), borderWidth: 2, pointRadius: 6 },
    { label: '扉', data: data.door_events.filter((d) => onDay(d.ts)).map((d) => ({ x: hours(d.ts), y: '扉', ts: d.ts })), pointStyle: 'triangle', backgroundColor: css('--muted'), borderColor: css('--muted'), pointRadius: 7 },
    { label: '忘れたまま出かけた', data: data.missed_exits.filter((m) => onDay(m.ts)).flatMap((m) => m.item_ids.map((id) => ({ x: hours(m.ts), y: name(id), ts: m.ts }))), pointStyle: 'crossRot', borderColor: css('--warn'), borderWidth: 3, pointRadius: 9 },
  ];
  for (const d of ds) for (const p of d.data) if (!labels.includes(p.y)) labels.push(p.y);

  dayChart?.destroy();
  dayChart = new Chart($('day-chart'), {
    type: 'scatter',
    data: { datasets: ds },
    options: {
      maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} ${c.raw.y} ${fmt.time(c.raw.ts)}` } } },
      scales: {
        x: { min: 0, max: 24, ticks: { stepSize: 3, callback: (v) => `${v}時`, color: css('--muted') }, grid: { color: css('--line') } },
        y: { type: 'category', labels, offset: true, ticks: { color: css('--text') }, grid: { color: css('--line') } },
      },
    },
  });

  // この日の記録（新しい順）
  const rows = [
    ...ev.map((e) => ({ ts: e.ts, text: `${e.item_ids.map(name).join('、')}を${e.type === 'take' ? '取った' : '戻した'}` })),
    ...data.tray_events.filter((e) => onDay(e.ts) && e.type === 'unknown').map((e) => ({ ts: e.ts, text: `見分けられない変化（${e.delta_g}g）`, muted: true })),
    ...data.door_events.filter((d) => onDay(d.ts)).map((d) => ({ ts: d.ts, text: `扉が開いた${{ notified: '（忘れ物を知らせた）', arrival: '（帰宅）', outside_window: '', no_target: '' }[d.result] || ''}` })),
    ...data.presence_log.filter((p) => onDay(p.ts)).map((p) => ({ ts: p.ts, text: `${mname(p.member_id)}さんが${p.state === 'away' ? '出かけた' : '帰宅した'}` })),
    ...data.missed_exits.filter((m) => onDay(m.ts)).map((m) => ({ ts: m.ts, text: `${mname(m.member_id)}さんが${m.item_ids.map(name).join('、')}を忘れて出かけました`, warn: true })),
  ].sort((a, b) => b.ts.localeCompare(a.ts));
  $('log').innerHTML = rows.map((r) => `<li><span class="muted">${fmt.time(r.ts)}</span><span class="grow ${r.muted ? 'muted' : ''}" ${r.warn ? `style="color:${css('--warn')}"` : ''}>${esc(r.text)}</span></li>`).join('') || '<li class="muted">記録はありません</li>';

  // 薬（時刻の通知がある物）を取った時刻の推移
  const byItem = new Map();
  for (const r of data.schedule_results) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    if (r.taken_at) byItem.get(r.item_id).push({ x: r.date, y: hours(r.taken_at), status: r.status });
  }
  const dates = [];
  for (let i = 6; i >= 0; i--) dates.push(dayStr(new Date(new Date(`${day}T00:00:00+09:00`).getTime() - i * 86400e3)));
  const palette = [css('--accent'), css('--ok'), css('--late'), css('--warn')];
  medChart?.destroy();
  medChart = new Chart($('med-chart'), {
    type: 'line',
    data: { labels: dates, datasets: [...byItem].map(([id, d], k) => ({ label: name(id), data: d, borderColor: palette[k % 4], backgroundColor: palette[k % 4], spanGaps: true })) },
    options: {
      maintainAspectRatio: false, animation: false, parsing: { xAxisKey: 'x', yAxisKey: 'y' },
      plugins: { legend: { labels: { color: css('--text') } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} ${Math.floor(c.raw.y)}:${String(Math.round((c.raw.y % 1) * 60)).padStart(2, '0')}（${{ done: '済', late: '遅れ' }[c.raw.status] || ''}）` } } },
      scales: {
        x: { ticks: { callback: function (v) { return fmt.date(this.getLabelForValue(v)); }, color: css('--muted') }, grid: { color: css('--line') } },
        y: { reverse: true, suggestedMin: 6, suggestedMax: 10, ticks: { stepSize: 1, callback: (v) => (Number.isInteger(v) ? `${v}時` : ''), color: css('--muted') }, grid: { color: css('--line') } },
      },
    },
  });

  // 共用の物（「不明」はここで付け直せる）
  $('checkouts').innerHTML = data.checkouts.slice().reverse().map((c) => `<li><span class="muted">${fmt.date(c.taken_at)} ${fmt.time(c.taken_at)}</span>
      <span class="grow">${esc(name(c.item_id))}</span>
      <select data-fix="${c.id}"><option value="">${c.member_id ? '' : '不明'}</option>${members.map((m) => `<option value="${m.id}" ${m.id === c.member_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></li>`).join('')
    || '<li class="muted">記録はありません</li>';
}

$('checkouts').addEventListener('change', async (e) => {
  const id = e.target.dataset.fix;
  if (!id || !e.target.value) return;
  try { await api('POST', `/api/checkouts/${id}/assign`, { member_id: Number(e.target.value) }); toast('付け直しました'); load(); } catch (err) { toast(err.message); }
});
$('prev').onclick = () => { day = dayStr(new Date(new Date(`${day}T12:00:00+09:00`).getTime() - 86400e3)); load(); };
$('next').onclick = () => { day = dayStr(new Date(new Date(`${day}T12:00:00+09:00`).getTime() + 86400e3)); load(); };

load().catch((e) => toast(e.message || '読み込めませんでした'));
let t = null;
connect(() => {}, {
  'item.event': () => { clearTimeout(t); t = setTimeout(load, 500); },
  'door.opened': () => { clearTimeout(t); t = setTimeout(load, 500); },
  'presence.updated': () => { clearTimeout(t); t = setTimeout(load, 500); },
});
