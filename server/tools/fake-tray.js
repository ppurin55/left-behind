#!/usr/bin/env node
'use strict';
// R4 の代わりに重さと扉イベントを送る試験用スクリプト（実装仕様書 11.1）
//   node tools/fake-tray.js --scenario leave-with-key
//   node tools/fake-tray.js --scenario interactive
const readline = require('readline');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
const host = args.host || '127.0.0.1';
const port = Number(args.port || 3000);
const speed = Number(args.speed || 1);
const scenario = args.scenario || 'idle';

const st = { weight: Number(args.weight || 412.6), openCount: 100, open: false, battery: 95, seq: 0, lastMatrix: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms / speed));

async function send(extra = {}) {
  const body = {
    device: 'fake-tray', seq: ++st.seq, uptime_ms: Math.round(process.uptime() * 1000),
    weight_g: Math.round((st.weight + (Math.random() - 0.5) * 0.4) * 10) / 10, stable: true,
    door: { open: st.open, open_count: st.openCount, battery: st.battery, seen_ms: 300 },
    ...extra,
  };
  try {
    const res = await fetch(`http://${host}:${port}/api/device/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const cmd = await res.json();
    const show = `${cmd.matrix || '   '}${cmd.blink ? ' (点滅)' : ''}${cmd.tare ? ' [ゼロ合わせ]' : ''}`;
    if (show !== st.lastMatrix) { console.log(`LED: ${show}`); st.lastMatrix = show; }
    if (cmd.tare) st.weight = 0;
  } catch (e) {
    console.log(`送信失敗: ${e.message}`);
  }
}

/** 重さを変えて、安定した報告を2回すぐ送る */
async function change(delta, label) {
  st.weight = Math.round((st.weight + delta) * 10) / 10;
  console.log(`${label}（${delta > 0 ? '+' : ''}${delta}g → ${st.weight}g）`);
  await send({ stable: false });
  await sleep(300); await send(); await sleep(300); await send();
}
async function door(label = '扉が開いた') {
  st.openCount += 1; st.open = true;
  console.log(`${label}（open_count=${st.openCount}）`);
  await send();
  await sleep(3000);
  st.open = false; await send();
}

const scenarios = {
  idle: async () => {},
  'register-wallet': async () => { console.log('先に画面で「登録する」を押してください。10秒後に +85g を置きます'); await sleep(10000); await change(85, '財布を置く'); },
  'leave-with-key': async () => { await change(-30, '鍵を取る'); await sleep(10000); await door(); },
  'leave-empty': async () => { await door('何も取らずに扉が開いた'); },
  delivery: async () => { await door('宅配で扉を開けた（時間帯の外ならなにも起きない）'); },
  'take-medicine': async () => { await change(-20, '薬ケースを取る'); },
  'take-car-key': async () => { await change(-45, '車のキーを取る'); },
  interactive: async () => {
    console.log('t <g>=取る, r <g>=戻す, d=扉, b <%>=電池, q=終了');
    const rl = readline.createInterface({ input: process.stdin });
    for await (const line of rl) {
      const [c, v] = line.trim().split(/\s+/);
      if (c === 't') await change(-Number(v || 30), '取る');
      else if (c === 'r') await change(Number(v || 30), '戻す');
      else if (c === 'd') await door();
      else if (c === 'b') { st.battery = Number(v || 10); console.log(`電池 ${st.battery}%`); }
      else if (c === 'q') process.exit(0);
    }
  },
};

(async () => {
  if (!scenarios[scenario]) { console.log(`シナリオ: ${Object.keys(scenarios).join(', ')}`); process.exit(1); }
  console.log(`http://${host}:${port} に送ります（シナリオ: ${scenario}）`);
  setInterval(send, 2000 / speed);
  await send(); await sleep(500); await send();
  await scenarios[scenario]();
  if (scenario !== 'interactive' && scenario !== 'idle') console.log('シナリオ終了。Ctrl+C で止めるまで心拍を送り続けます');
})();
