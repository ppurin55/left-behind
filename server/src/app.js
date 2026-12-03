'use strict';
// 各モジュールを作ってつなぐ（実装仕様書 5章）。index.js とテストの両方から使う。
const path = require('path');
const express = require('express');
const clockDefault = require('./core/clock');
const { createBus } = require('./core/bus');
const { createSettings } = require('./core/settings');
const { createAlerts } = require('./core/alerts');
const { createTrayState } = require('./core/trayState');
const { createWeightTracker } = require('./core/weightTracker');
const { createRegistration } = require('./core/registration');
const { createMatcher } = require('./core/matcher');
const { createPresence } = require('./core/presence');
const { createExit } = require('./core/exit');
const { createScheduler } = require('./core/scheduler');
const { createCheckouts } = require('./core/checkouts');
const { createDeviceCommands } = require('./core/deviceCommands');
const { createPush } = require('./core/push');
const dbm = require('./db');

/**
 * @param webpush  web-push モジュール。省略すると require('web-push')、null なら通知を使わない
 */
function buildServices({ dbPath = ':memory:', clock = clockDefault, log, exec, webpush, vapidPath = null, vapidSubject } = {}) {
  log = log || require('./log')('silent');
  const db = dbm.open(dbPath);
  const bus = createBus(log);
  const settings = createSettings({ db });
  const deps = { db, clock, bus, settings, log };

  const alerts = createAlerts(deps);
  const trayState = createTrayState({ ...deps, alerts });
  const weightTracker = createWeightTracker(deps);
  const registration = createRegistration({ ...deps, trayState, weightTracker });
  const matcher = createMatcher({ ...deps, trayState });
  weightTracker.setHandlers({ registration, matcher });
  const presence = createPresence({ ...deps, exec: exec || require('./exec') });
  const exit = createExit({ ...deps, alerts, trayState, presence });
  const scheduler = createScheduler({ ...deps, alerts });
  const checkouts = createCheckouts({ ...deps, alerts, presence });
  const deviceCmds = createDeviceCommands({ ...deps, alerts, registration });
  const push = createPush({ ...deps, webpush: webpush === undefined ? require('web-push') : webpush, vapidPath, subject: vapidSubject });
  push.wire();

  function tick(now = clock.now()) {
    for (const f of [registration.tick, trayState.tick, exit.tick, scheduler.tick, checkouts.tick, alerts.tick]) {
      try { f(now); } catch (e) { log.error('tick', e); }
    }
  }

  return { db, bus, clock, settings, log, alerts, trayState, weightTracker, registration, matcher, presence, exit, scheduler, checkouts, deviceCmds, push, tick };
}

function buildApp(services, { production = false } = {}) {
  const app = express();
  app.use(express.json({ limit: '32kb' }));
  app.use('/api/device', require('./routes/device')(services));
  app.use('/api', require('./routes/api')(services, { production }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  // エラーは { error, message } の形で返す（実装仕様書 7.6）
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_request', message: '入力が正しくありません' });
    const status = { bad_request: 400, not_found: 404, busy: 409, tray_offline: 409, not_empty: 409, mac_not_found: 409, mac_taken: 409, already_cleared: 409, name_taken: 409, bad_subscription: 400, push_unavailable: 409 }[err.code] || 500;
    if (status === 500) services.log.error(err);
    res.status(status).json({ error: status === 500 ? 'internal' : err.code, message: status === 500 ? 'サーバでエラーが起きました' : err.message });
  });
  return app;
}

module.exports = { buildServices, buildApp };
