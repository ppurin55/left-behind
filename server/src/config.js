'use strict';
// 環境変数を読んで定数にする（実装仕様書 2.2）
const path = require('path');

const root = path.join(__dirname, '..');
module.exports = {
  PORT: Number(process.env.PORT || 3000),
  HTTPS_PORT: Number(process.env.HTTPS_PORT || 3443),
  CERT_PATH: path.resolve(root, process.env.CERT_PATH || './certs/cert.pem'),
  KEY_PATH: path.resolve(root, process.env.KEY_PATH || './certs/key.pem'),
  VAPID_PATH: path.resolve(root, process.env.VAPID_PATH || './data/vapid.json'),
  VAPID_SUBJECT: (process.env.VAPID_SUBJECT || 'mailto:left-behind@example.com').trim(),
  DB_PATH: path.resolve(root, process.env.DB_PATH || './data/smart-tray.db'),
  DOOR_SOURCE: (process.env.DOOR_SOURCE || 'r4').trim(),
  DOOR_ADDRESS: (process.env.DOOR_ADDRESS || '').trim().toLowerCase(),
  NODE_ENV: process.env.NODE_ENV || 'development',
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
};
