'use strict';
// settings テーブルを数値として読む（実装仕様書 1章）
const DEFAULTS = {
  tolerance_g: 3, stable_g: 1, min_item_g: 5, min_gap_g: 5, register_timeout_s: 25,
  recent_take_s: 180, arrive_window_s: 180, ping_interval_s: 30, away_after_s: 180,
  exit_expire_s: 600, exit_item_cooldown_s: 300, remind_interval_s: 60, remind_max: 3,
  who_timeout_s: 300, unknown_after_s: 300, tray_offline_s: 1800, door_offline_s: 3600,
  battery_low: 20, door_address: '', scale_factor: 1.0, push_ttl_s: 600,
};
const STRING_KEYS = new Set(['door_address']);

function createSettings({ db }) {
  let cache = null;
  function load() {
    cache = { ...DEFAULTS };
    for (const { key, value } of db.settings.all()) {
      cache[key] = STRING_KEYS.has(key) ? value : Number(value);
    }
  }
  return {
    get(key) { if (!cache) load(); return cache[key]; },
    all() { if (!cache) load(); return { ...cache }; },
    set(patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in DEFAULTS)) { const e = new Error(`unknown setting ${k}`); e.code = 'bad_request'; throw e; }
        if (!STRING_KEYS.has(k) && !(Number.isFinite(Number(v)) && Number(v) >= 0)) {
          const e = new Error(`bad value for ${k}`); e.code = 'bad_request'; throw e;
        }
        db.settings.set(k, String(v));
      }
      load();
    },
  };
}
module.exports = { createSettings, DEFAULTS };
