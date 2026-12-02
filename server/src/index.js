'use strict';
// 起動（実装仕様書 5章）
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const http = require('http');
const os = require('os');
const config = require('./config');
const createLog = require('./log');
const { buildServices, buildApp } = require('./app');
const { attach, wireBusToWs } = require('./ws');

const log = createLog(config.LOG_LEVEL);
const s = buildServices({ dbPath: config.DB_PATH, log });
if (config.DOOR_ADDRESS && !s.settings.get('door_address')) s.settings.set({ door_address: config.DOOR_ADDRESS });

const app = buildApp(s, { production: config.NODE_ENV === 'production' });
const server = http.createServer(app);
const ws = attach(server, {
  path: '/ws', log,
  snapshot: async (req) => {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const p = await s.presence.phoneForIp(ip);
    return s.buildState({ member_id: p ? p.member_id : null, phone_id: p ? p.id : null });
  },
});
wireBusToWs(s.bus, ws);

if (config.DOOR_SOURCE === 'mac') require('./doorBle').start({ bus: s.bus, clock: s.clock, address: s.settings.get('door_address') || config.DOOR_ADDRESS, log });

const timer = setInterval(() => s.tick(s.clock.now()), 1000);
s.presence.start();

server.listen(config.PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  log.info(`サーバを起動しました: ${ips.map((ip) => `http://${ip}:${config.PORT}/`).join(' ') || `http://localhost:${config.PORT}/`}`);
  log.info(`DB: ${config.DB_PATH}  扉センサー: ${config.DOOR_SOURCE}`);
});

function shutdown() {
  log.info('終了します');
  clearInterval(timer);
  s.presence.stop();
  ws.close();
  server.close(() => { s.db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
