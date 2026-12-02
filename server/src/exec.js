'use strict';
// 外部コマンド（ping、arp）を呼ぶ。presence に渡す。
const { execFile } = require('child_process');

module.exports = function exec(cmd, args, timeoutMs = 3000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '' });
    });
  });
};
