'use strict';
// モジュール間のイベント（実装仕様書 3.4）
const { EventEmitter } = require('events');

function createBus(log) {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  // ハンドラで例外が出てもサーバを止めない
  const origOn = bus.on.bind(bus);
  bus.on = (ev, fn) => origOn(ev, (...a) => {
    try { fn(...a); } catch (e) { (log || console).error(`bus handler error (${ev}):`, e); }
  });
  return bus;
}
module.exports = { createBus };
