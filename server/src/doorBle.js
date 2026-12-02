'use strict';
// DOOR_SOURCE=mac の時だけ、Mac の Bluetooth で扉センサーを受ける（実装仕様書 9.12）
const { parseServiceData, parseMacFromManufacturer } = require('./core/doorParser');

function start({ bus, clock, address, log }) {
  let noble;
  try { noble = require('@abandonware/noble'); } catch {
    log.error('Macで扉センサーを受けるには `npm install @abandonware/noble` を実行してください');
    process.exit(1);
  }
  if (!address) log.warn('DOOR_ADDRESS が空です。見つかった SwitchBot 開閉センサーのアドレスをログに出します');
  noble.on('stateChange', (s) => {
    log.info('bluetooth', s);
    if (s === 'poweredOn') noble.startScanning([], true);
    else noble.stopScanning();
  });
  noble.on('discover', (p) => {
    const adv = p.advertisement || {};
    const mac = parseMacFromManufacturer(adv.manufacturerData);
    const sd = (adv.serviceData || []).find((x) => x.uuid === 'fd3d');
    const r = parseServiceData(sd && sd.data);
    if (!r) return;
    if (!address) { log.info(`SwitchBot開閉センサーを発見: ${mac} (rssi ${p.rssi})`); return; }
    if (mac !== address) return;
    bus.emit('door.reading', { source: 'mac', open: r.open, battery: r.battery, open_count: null, raw: sd.data.toString('hex'), ts: clock.now() });
  });
}
module.exports = { start };
