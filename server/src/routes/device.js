'use strict';
// R4 からの報告（実装仕様書 7.1）
const express = require('express');
const { checkReport } = require('../core/doorParser');

module.exports = function deviceRoutes({ bus, clock, settings, deviceCmds, weightTracker, log }) {
  const r = express.Router();

  r.post('/report', (req, res) => {
    const b = req.body || {};
    if (typeof b.device !== 'string' || !Number.isInteger(b.seq) || typeof b.stable !== 'boolean' ||
        (b.weight_g != null && typeof b.weight_g !== 'number')) {
      return res.status(400).json({ error: 'bad_request', message: '入力が正しくありません' });
    }
    const now = clock.now();
    const report = { ...b, received_at: now };
    if (typeof b.weight_g === 'number') {
      const w = b.weight_g * settings.get('scale_factor');
      if (w < -50 || w > 6000) { delete report.weight_g; report.stable = false; } else report.weight_g = Math.round(w * 10) / 10;
    }
    log.debug('report', report);
    bus.emit('report', report);
    if (b.door && typeof b.door === 'object') {
      if (b.door.raw) checkReport(b.door, log);
      bus.emit('door.reading', {
        source: 'r4', open: !!b.door.open, open_count: Number.isInteger(b.door.open_count) ? b.door.open_count : null,
        battery: Number.isInteger(b.door.battery) ? b.door.battery : null, seen_ms: b.door.seen_ms ?? null, raw: b.door.raw ?? null, ts: now,
        test: b.test === true, // door-test スケッチだけが送る．持ち出す時間帯を見ずに判定する
      });
    }
    const cmd = deviceCmds.forTray(now);
    if (cmd.tare) weightTracker.reset(); // ゼロ合わせの後は最初の安定値を前回値にする
    res.json(cmd);
  });

  return r;
};
