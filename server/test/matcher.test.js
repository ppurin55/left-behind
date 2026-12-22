'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { match } = require('../src/core/matcher');
const { setup, addItem } = require('./helpers');

const key = { id: 1, name: '鍵', weight_g: 30 };
const wallet = { id: 2, name: '財布', weight_g: 85 };

test('T05 1個の照合', () => {
  const r = match(-85, [key, wallet], 3);
  assert.equal(r.type, 'take');
  assert.deepEqual(r.items.map((i) => i.id), [2]);
});

test('T06 2個の組み合わせ', () => {
  const r = match(-115, [key, wallet], 3);
  assert.deepEqual(r.items.map((i) => i.id).sort(), [1, 2]);
});

test('T07 同じ重さの物は unknown', () => {
  const r = match(-50, [{ id: 1, weight_g: 50 }, { id: 2, weight_g: 50 }], 3);
  assert.equal(r.type, 'unknown');
});

test('T08 トレイに無い物は「取った」にならない', () => {
  const s = setup();
  addItem(s, { name: '財布', code: 'WAL', weight_g: 85, onTray: false });
  s.put(200); s.put(115);
  assert.equal(s.of('tray.event')[0].type, 'unknown');
});

test('戻した物はトレイにあることになる', () => {
  const s = setup();
  const w = addItem(s, { name: '財布', code: 'WAL', weight_g: 85, onTray: false });
  s.put(100); s.put(185.5);
  const ev = s.of('tray.event')[0];
  assert.equal(ev.type, 'return');
  assert.equal(s.db.items.get(w.id).on_tray, true);
});

test('誤差の外は unknown', () => {
  assert.equal(match(-90, [key, wallet], 3).type, 'unknown');
});

const onTray = (s) => s.db.items.active().filter((i) => i.on_tray).map((i) => i.name);

test('T53 サーバが止まっている間に全部取られていたら、起動直後の空の重さで残りを消す', () => {
  const s = setup();
  addItem(s, { name: 'イヤホン', code: 'EAR', weight_g: 50 });
  addItem(s, { name: 'USB', code: 'USB', weight_g: 5.2 });
  s.put(-0.6);
  assert.deepEqual(onTray(s), []);
  assert.equal(s.of('tray.event').length, 0); // いつ取ったか分からないので履歴には残さない
  assert.deepEqual(s.of('tray.updated').at(-1).items_on_tray, []); // 画面にも伝わる
});

test('T54 減って空になったら、照合できなくても残りを全部「取った」にする', () => {
  const s = setup();
  addItem(s, { name: 'イヤホン', code: 'EAR', weight_g: 50 });
  addItem(s, { name: 'USB', code: 'USB', weight_g: 5.2 });
  s.put(20); s.put(0.5);
  assert.deepEqual(onTray(s), []);
  const ev = s.of('tray.event');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'take');
  assert.equal(ev[0].item_ids.length, 2);
});

test('T55 空でなければ、残っている記録は変えない', () => {
  const s = setup();
  addItem(s, { name: 'USB', code: 'USB', weight_g: 5.2 });
  s.put(4.6); s.put(5);
  s.report(0, false); s.report(0, false); // 安定していない値では判断しない
  assert.deepEqual(onTray(s), ['USB']);
});

test('登録中は、空の重さでも残っている記録を変えない', () => {
  const s = setup();
  addItem(s, { name: '財布', code: 'WAL', weight_g: 85 });
  s.report(0);
  s.registration.start({ name: '鍵', code: 'KEY' });
  s.report(0);
  assert.deepEqual(onTray(s), ['財布']);
});
