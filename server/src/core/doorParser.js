'use strict';
// SwitchBot 開閉センサーの電波の解読（実装仕様書 9.5）
// 【実機で確認】公開されている解析をもとにした仮の表。door-sniff の結果で直す。

/** サービスデータ（UUID 0xFD3D）→ { model, open, stuck, battery } | null */
function parseServiceData(buf) {
  if (!buf) return null;
  if (typeof buf === 'string') buf = Buffer.from(buf, 'hex');
  if (buf.length < 4) return null;
  if ((buf[0] & 0x7f) !== 0x64) return null;
  const st = (buf[3] >> 1) & 0x03;
  return { model: 'contact', battery: buf[2] & 0x7f, open: st !== 0, stuck: st === 3 };
}

/** メーカーデータ（会社ID 0x0969）→ 'aa:bb:cc:dd:ee:ff' | null */
function parseMacFromManufacturer(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf.readUInt16LE(0) !== 0x0969) return null;
  return [...buf.subarray(2, 8)].map((b) => b.toString(16).padStart(2, '0')).join(':');
}

/** R4 が送った door の値と、raw を解読し直した値を比べる */
function checkReport(door, log) {
  if (!door || !door.raw) return true;
  const p = parseServiceData(door.raw);
  if (!p) { log && log.warn('door raw: unknown model', door.raw); return false; }
  const ok = p.open === !!door.open && (door.battery == null || p.battery === door.battery);
  if (!ok && log) log.warn('door decode mismatch', { r4: door, mac: p });
  return ok;
}

module.exports = { parseServiceData, parseMacFromManufacturer, checkReport };
