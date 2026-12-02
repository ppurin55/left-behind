'use strict';
// 現在時刻。core の中では Date.now() を直接使わず、これを使う（実装仕様書 3.3）
let fixed = null;
module.exports = {
  now: () => (fixed !== null ? new Date(fixed) : new Date()),
  set: (d) => { fixed = new Date(d).getTime(); },
  advance: (sec) => { if (fixed === null) fixed = Date.now(); fixed += sec * 1000; },
  reset: () => { fixed = null; },
};
