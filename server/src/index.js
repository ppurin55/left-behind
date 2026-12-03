'use strict';
// 起動（実装仕様書 5章）
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const config = require('./config');
const createLog = require('./log');
const { buildServices, buildApp } = require('./app');
const { attach, wireBusToWs } = require('./ws');

const log = createLog(config.LOG_LEVEL);
const s = buildServices({ dbPath: config.DB_PATH, log, vapidPath: config.VAPID_PATH, vapidSubject: config.VAPID_SUBJECT });
if (config.DOOR_ADDRESS && !s.settings.get('door_address')) s.settings.set({ door_address: config.DOOR_ADDRESS });

const app = buildApp(s, { production: config.NODE_ENV === 'production' });

// R4 用の HTTP（3000）と、スマホ用の HTTPS（3443）。証明書が無ければ HTTP だけで動く
const server = http.createServer(app);
const haveCerts = fs.existsSync(config.CERT_PATH) && fs.existsSync(config.KEY_PATH);
const secure = haveCerts ? https.createServer({ cert: fs.readFileSync(config.CERT_PATH), key: fs.readFileSync(config.KEY_PATH) }, app) : null;

const snapshot = async (req) => {
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const p = await s.presence.phoneForIp(ip);
  return s.buildState({ member_id: p ? p.member_id : null, phone_id: p ? p.id : null });
};
const sockets = [attach(server, { path: '/ws', log, snapshot })];
if (secure) sockets.push(attach(secure, { path: '/ws', log, snapshot }));
const ws = { broadcast: (t, d) => sockets.forEach((x) => x.broadcast(t, d)), close: () => sockets.forEach((x) => x.close()) };
wireBusToWs(s.bus, ws);

if (config.DOOR_SOURCE === 'mac') require('./doorBle').start({ bus: s.bus, clock: s.clock, address: s.settings.get('door_address') || config.DOOR_ADDRESS, log });

const timer = setInterval(() => s.tick(s.clock.now()), 1000);
s.presence.start();

const ips = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
server.listen(config.PORT, '0.0.0.0', () => {
  log.info(`R4 の報告を受けます: ${ips().map((ip) => `http://${ip}:${config.PORT}/`).join(' ') || `http://localhost:${config.PORT}/`}`);
  log.info(`DB: ${config.DB_PATH}  扉センサー: ${config.DOOR_SOURCE}`);
  if (!secure) log.warn(`certs が無いので Web Push は使えません（${config.CERT_PATH}）。README の「HTTPS の準備」を見てください。画面は http で開けます`);
});
if (secure) {
  secure.listen(config.HTTPS_PORT, '0.0.0.0', () => {
    log.info(`サーバを起動しました（スマホはこちら）: ${ips().map((ip) => `https://${ip}:${config.HTTPS_PORT}/`).join(' ') || `https://localhost:${config.HTTPS_PORT}/`}`);
    log.info(`Web Push: ${s.push.available ? '使えます' : '使えません'}`);
  });
}

function shutdown() {
  log.info('終了します');
  clearInterval(timer);
  s.presence.stop();
  ws.close();
  if (secure) secure.close();
  server.close(() => { s.db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
