// 忘れ物トレイ（Arduino UNO R4 WiFi）
// 重さを測る・扉センサーの電波を中継する・Macへ送る・LEDを表示する。判断はしない。
// 実装仕様書 4.2
#include "config.h"
#include "types.h"
#include "scale.h"
#include "door.h"
#include "link.h"
#include "matrix.h"

Reading   reading = {NAN, false, false};
DoorState door = {};
Command   cmd = {"", false, false};
unsigned long lastScaleMs = 0, lastSendMs = 0, lastOkMs = 0;
float    lastSentStable = NAN;
bool     doorPending = false;
uint32_t seq = 0;

void setup() {
  Serial.begin(115200);
  matrixBegin();
  matrixShow("INI", false);
  while (!scaleBegin()) {          // 計量ユニットがつながるまで待つ
    matrixShow("ERR", true);
    for (int i = 0; i < 10; i++) { matrixTick(millis()); delay(100); }
  }
  linkBegin();
#if USE_BLE
  doorBegin(DOOR_ADDRESS);
#endif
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

#if USE_BLE
  if (doorPoll(door)) doorPending = true;   // 閉→開 になった
#endif

  bool bigChange = reading.valid && reading.stable &&
                   (isnan(lastSentStable) || fabs(reading.weight_g - lastSentStable) >= SEND_DELTA_G);
  if (doorPending || bigChange || now - lastSendMs >= HEARTBEAT_MS) {
    lastSendMs = now;
    if (linkSend(++seq, now, reading, door, cmd)) {
      lastOkMs = millis();
      doorPending = false;                  // 届くまで毎回送る
      if (reading.stable) lastSentStable = reading.weight_g;
      if (cmd.tare) { scaleTare(); cmd.tare = false; lastSentStable = NAN; }
    }
  }

  linkMaintain(now);
  if (millis() - lastOkMs > NET_LOST_MS) matrixShow("NET", false);
  else if (!reading.valid)               matrixShow("ERR", true);
  else                                   matrixShow(cmd.matrix, cmd.blink);
  matrixTick(millis());
}
