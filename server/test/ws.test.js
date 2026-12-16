'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { wireBusToWs } = require('../src/ws');

test('重さの確認ページ用に weight.live と weight.settled を送る', () => {
  const bus = new EventEmitter();
  const sent = [];
  wireBusToWs(bus, { broadcast: (type, data) => sent.push({ type, data }) });
  const ts = new Date('2026-12-16T09:00:00Z');
  bus.emit('report', { device: 'tray-01', seq: 1, weight_g: 152.3, stable: true, received_at: ts });
  bus.emit('report', { device: 'tray-01', seq: 2, stable: false, received_at: ts });
  bus.emit('weight.settled', { weight_g: 152.3, delta_g: 52.3, ts });
  assert.deepEqual(sent, [
    { type: 'weight.live', data: { weight_g: 152.3, stable: true, ts } },
    { type: 'weight.live', data: { weight_g: null, stable: false, ts } },
    { type: 'weight.settled', data: { weight_g: 152.3, delta_g: 52.3, ts } },
  ]);
});
