// 扉センサーの電波を確かめる確認用スケッチ（実装仕様書 4.8）
// 周りの BLE のうち、SwitchBot のサービスデータ（UUID 0xFD3D）を持つものを
// 「アドレス, RSSI, サービスデータ(16進), 広告データ全体(16進)」で1行ずつ出す。
// 扉を開け閉めしながらシリアルモニタ（115200bps）を見て、変わるバイトを記録する。
#include <ArduinoBLE.h>

int findServiceData(const uint8_t* adv, int len, uint16_t uuid, const uint8_t** out) {
  int i = 0;
  while (i < len) {
    uint8_t l = adv[i];
    if (l == 0 || i + 1 + l > len) break;
    if (adv[i + 1] == 0x16 && l >= 3 && (adv[i + 2] | (adv[i + 3] << 8)) == uuid) { *out = &adv[i + 4]; return l - 3; }
    i += l + 1;
  }
  return -1;
}

void hex(const uint8_t* b, int n) { for (int i = 0; i < n; i++) { if (b[i] < 16) Serial.print('0'); Serial.print(b[i], HEX); } }

void setup() {
  Serial.begin(115200);
  while (!Serial) {}
  if (!BLE.begin()) { Serial.println("BLE.begin() failed"); while (1) {} }
  Serial.println("scanning... (address, rssi, service data, advertisement)");
  BLE.scan(true);
}

void loop() {
  BLEDevice p = BLE.available();
  if (!p) return;
  uint8_t adv[62];
  int n = p.advertisementData(adv, sizeof(adv));
  const uint8_t* sd = nullptr;
  int sl = n > 0 ? findServiceData(adv, n, 0xFD3D, &sd) : -1;
  if (sl < 0) return;
  Serial.print(millis()); Serial.print(", ");
  Serial.print(p.address()); Serial.print(", ");
  Serial.print(p.rssi()); Serial.print(", ");
  hex(sd, sl); Serial.print(", ");
  hex(adv, n); Serial.println();
}
