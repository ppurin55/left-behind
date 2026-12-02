'use strict';
// console をラップするだけのロガー
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

function createLog(level = 'info') {
  const min = LEVELS[level] ?? 20;
  const out = (lv, fn) => (...a) => { if (LEVELS[lv] >= min) fn(`[${lv}]`, ...a); };
  return {
    debug: out('debug', console.log),
    info: out('info', console.log),
    warn: out('warn', console.warn),
    error: out('error', console.error),
  };
}
module.exports = createLog;
