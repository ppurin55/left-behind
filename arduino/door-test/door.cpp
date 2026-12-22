// SwitchBot 開閉センサーの受信と解読（実装仕様書 4.4）
// 電波の形式は 2026-12-10 に door-sniff の実機ログで確かめた（docs/door-sensor-notes.md）．
#include <ArduinoBLE.h>
#include "door.h"

static String target;
static unsigned long lastScanMs = 0;
static bool afterGap = false;                      // BLE を止めていた後，まだ電波を受けていない
static const unsigned long REOPEN_GAP_MS = 10000;  // 1回の開閉で続く電波（数秒）を2回に数えないための間隔

static void startScan() {
  BLE.stopScan();
  BLE.scanForAddress(target, true);   // 同じ電波も毎回受け取る
  lastScanMs = millis();
}

bool doorBegin(const char* address) {
  target = String(address);
  target.toLowerCase();
  if (!BLE.begin()) {
    Serial.println("BLE.begin() failed");
    return false;
  }
  startScan();
  afterGap = true;
  return true;
}

// AD 構造（長さ, 種類, データ…）を順に見て、16bit UUID のサービスデータを探す
int findServiceData(const uint8_t* adv, int len, uint16_t uuid, const uint8_t** out) {
  int i = 0;
  while (i < len) {
    uint8_t l = adv[i];
    if (l == 0 || i + 1 + l > len) break;
    uint8_t type = adv[i + 1];
    if (type == 0x16 && l >= 3) {
      uint16_t u = adv[i + 2] | (adv[i + 3] << 8);
      if (u == uuid) { *out = &adv[i + 4]; return l - 3; }
    }
    i += l + 1;
  }
  return -1;
}

// 例（実機）: 64 60 e4 01 00 24 00 0c c1 = 閉 / 64 60 e4 03 00 2a 00 12 41 = 開
bool doorDecode(const uint8_t* sd, int len, DoorState& s) {
  if (len < 4) return false;
  if ((sd[0] & 0x7f) != 0x64) return false;          // 0x64 = 開閉センサー
  s.battery = sd[2] & 0x7f;                          // 0xe4 → 100%
  uint8_t st = (sd[3] >> 1) & 0x03;                  // バイト3の第1〜2ビット: 0=閉, 1=開（実機で確認）, 2=開いたまま（公開資料）
  s.open = st == 1 || st == 2;
  s.stuck = st == 2;
  return true;
}

bool doorPoll(DoorState& s) {
  if (millis() - lastScanMs > BLE_RESCAN_MS) startScan();   // スキャンが止まる対策
  BLE.poll();
  BLEDevice p = BLE.available();
  if (!p) return false;

  uint8_t adv[62];
  int n = p.advertisementData(adv, sizeof(adv));
  if (n <= 0) return false;
  const uint8_t* sd = nullptr;
  int sdLen = findServiceData(adv, n, 0xFD3D, &sd);
  if (sdLen < 0) return false;

  bool wasOpen = s.open;
  bool wasSeen = s.seen;
  unsigned long prevSeenMs = s.lastSeenMs;
  if (!doorDecode(sd, sdLen, s)) return false;
  s.seen = true;
  s.lastSeenMs = millis();
  int k = 0;
  for (int i = 0; i < sdLen && k < (int)sizeof(s.raw) - 2; i++) k += snprintf(s.raw + k, sizeof(s.raw) - k, "%02x", sd[i]);
  s.raw[k] = '\0';

  // 電波に開閉の回数は無い（バイト4〜5は人感の経過秒）．同じ電波が約0.1秒おきに何度も届くので，
  // 「閉→開」に変わった時だけ R4 が数える．
  // Wi-Fi で送っている間に閉まると，その「閉」は受けられない．BLE に戻って最初の電波が「開」なら，
  // その間に閉まってまた開いたとみなして数える（数えないと次の開扉を逃す）．
  bool reopened = afterGap && wasOpen && !s.stuck && s.lastSeenMs - prevSeenMs > REOPEN_GAP_MS;
  afterGap = false;
  if (wasSeen && s.open && (!wasOpen || reopened)) {
    s.openCount++;
    return true;
  }
  return false;
}
