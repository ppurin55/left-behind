// 計量ユニット U177 の重さを Mac の Web 画面で確かめるテスト用スケッチ（開閉センサー・通知は使わない）
// R4 は Wi-Fi につなぎっぱなしで，重さを Mac へ送る（安定した重さが 1g 以上変わったらすぐ，それ以外も2秒ごと）．
// スマホか Mac のブラウザで https://MacのIP:3443/scale-test.html（証明書が無ければ http://MacのIP:3000/scale-test.html）を開くと，
// 今の重さ・基準からの差・何g増えた／減ったかが出る．
// シリアルモニタ（115200bps）にも，送った重さと増減を出す．
// scale.cpp / link.cpp / matrix.cpp は tray からのコピー（直す時は両方直す）．
#include "config.h"
#include "types.h"
#include "scale.h"
#include "link.h"
#include "matrix.h"

Reading reading = {NAN, false, false};
Command cmd = {"", false, false};
const DoorState noDoor = {};             // 扉の情報は送らない
unsigned long lastScaleMs = 0, lastSendMs = 0, lastOkMs = 0;
float lastSentStable = NAN;
uint32_t seq = 0;

void setup() {
  Serial.begin(115200);
  unsigned long t = millis();
  while (!Serial && millis() - t < 3000) {}
  matrixBegin();
  matrixShow("INI", false);
  Serial.println("scale-web-test: U177 -> Mac");
  while (!scaleBegin()) {                // U177 がつながるまで待つ
    Serial.println("U177 (0x26) not found. check wiring (scale-test can scan I2C)");
    matrixShow("ERR", true);
    for (int i = 0; i < 20; i++) { matrixTick(millis()); delay(100); }
  }
  Serial.println("U177: OK");
  linkBegin();
  matrixShow("", false);
  lastOkMs = millis();
}

void loop() {
  unsigned long now = millis();

  if (now - lastScaleMs >= SCALE_INTERVAL_MS) {
    lastScaleMs = now;
    scaleSample();
    reading = scaleCurrent();
  }

  bool bigChange = reading.valid && reading.stable &&
                   (isnan(lastSentStable) || fabs(reading.weight_g - lastSentStable) >= SEND_DELTA_G);
  if (bigChange || now - lastSendMs >= HEARTBEAT_MS) {
    lastSendMs = now;
    if (bigChange) {
      Serial.print(now / 1000.0, 1);
      Serial.print("s  stable ");
      Serial.print(reading.weight_g, 1);
      Serial.print(" g");
      if (!isnan(lastSentStable)) {
        float d = reading.weight_g - lastSentStable;
        Serial.print("  (");
        if (d > 0) Serial.print('+');
        Serial.print(d, 1);
        Serial.print(" g)");
      }
      Serial.println();
    }
    if (linkSend(++seq, now, reading, noDoor, cmd)) {
      if (millis() - lastOkMs > NET_LOST_MS) Serial.println("Mac: connected");
      lastOkMs = millis();
      if (reading.stable) lastSentStable = reading.weight_g;
      if (cmd.tare) {
        Serial.println(scaleTare() ? "tare: OK (from web)" : "tare: FAILED");
        cmd.tare = false;
        lastSentStable = NAN;
      }
    } else if (bigChange) {
      Serial.println("send failed (Mac not reachable?)");
    }
  }

  linkMaintain(now);
  if (millis() - lastOkMs > NET_LOST_MS) matrixShow("NET", false);
  else if (!reading.valid)               matrixShow("ERR", true);
  else                                   matrixShow("OK", false);
  matrixTick(millis());
}
