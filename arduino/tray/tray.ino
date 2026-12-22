// 忘れ物トレイ（Arduino UNO R4 WiFi）
// 重さを測る・扉センサーの電波を中継する・Macへ送る・LEDを表示する。判断はしない。
// 実装仕様書 4.2
//
// R4 は Wi-Fi と BLE を同時に使えない。しかも一度 Wi-Fi を使うと、無線モジュール（ESP32）を再起動するまで
// BLE.begin() が失敗する（2026-12-11 に door-test で確認）。そこで USE_BLE 1 の時は:
//   ふだんは BLE で扉センサーを待ち、送る時だけ Wi-Fi につなぐ → 送ったら ESP32 を再起動（AT+RESET）して BLE に戻る。
//   送る時: 扉が開いた時（すぐ）、物を置いた時（すぐ）、物を取った時（扉が開くまで最大 TAKE_HOLD_MS 待ってまとめる）、
//           LED に警告を出している間は LED_REFRESH_MS ごと、それ以外も CHECKIN_MS ごと。
//   送っている間と再起動の間（10秒ほど）は扉の電波を受けられない。物を取った時にすぐ送らないのは、
//   取ってすぐ扉を開けた時にその「開」を受け損ねないため。
// USE_BLE 0 の時（扉は Mac で受ける）は、Wi-Fi につなぎっぱなしで2秒ごとに送る（前と同じ）。
#include <WiFiS3.h>
#include <ArduinoBLE.h>
#include <EEPROM.h>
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

#if USE_BLE
const unsigned long TAKE_HOLD_MS    = 15000;   // 物を取ってから、扉が開かなければ送るまでの時間
const unsigned long LED_REFRESH_MS  = 30000;   // LED に警告を出している間、Mac の表示が変わったかを聞きに行く間隔
const unsigned long CHECKIN_MS      = 600000;  // 何も無くても送る間隔（10分）．Mac の tray_offline_s はこれより長くする
const unsigned long WIFI_CONNECT_MS = 15000;
const unsigned long ESP_BOOT_MS     = 3000;
const int           SENDS_PER_WIFI  = 2;       // Mac は安定した重さが2回続くと確定する

// ESP32 の再起動につられて R4 も再起動した時に、Mac へ送り直してまた再起動…を繰り返さないための印
const int     EE_MAGIC = 0, EE_RESTARTING = 1;
const uint8_t MAGIC = 0xA5;

bool bleOn = false, lastSendOk = false, takeWaiting = false;
unsigned long takeAtMs = 0, nextTryMs = 0;

extern ModemClass modem;

bool hasIp() { return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0); }

// ESP32 を再起動して Wi-Fi を止める（BLE を使えるようにする）
void restartEsp() {
  EEPROM.write(EE_RESTARTING, 1);
  std::string res = "";
  modem.write_nowait(std::string(PROMPT(_RESET)), res, CMD(_RESET));   // AT+RESET．返事を待たずに再起動する
  unsigned long t0 = millis();
  while (millis() - t0 < ESP_BOOT_MS) { matrixTick(millis()); delay(20); }
  while (Serial2.available()) Serial2.read();   // 再起動中に ESP32 が出した文字を捨てる
  while (Serial.available()) Serial.read();     // ESP32 の起動メッセージは R4 の Serial にも流れ込む
}

// BLE.begin() とスキャン開始．失敗したら ESP32 を再起動してやり直す（最大3回）
void startBle() {
  for (int i = 0; i < 3; i++) {
    if (doorBegin(DOOR_ADDRESS)) { bleOn = true; EEPROM.write(EE_RESTARTING, 0); Serial.println("BLE: listening"); return; }
    restartEsp();
  }
  Serial.println("BLE: gave up");
}

// 送る直前に重さを測り直す．Wi-Fi につないでいる間（数秒）は重さを読んでいないので，1回だけ読むと
// 「直近1秒の値が足りない」ため必ず「不安定」になり，Mac が重さを確定できず登録できなかった（2026-12-16 実機で発覚）．
// SCALE_WINDOW 回（約1秒）続けて読んでから，安定かどうかを判定する．
Reading freshReading() {
  for (int i = 0; i < SCALE_WINDOW; i++) {
    scaleSample();
    matrixTick(millis());
    delay(SCALE_INTERVAL_MS);
  }
  return scaleCurrent();
}

// 扉の情報を付けずに送る時に使う（weight だけ先に確定させる）
const DoorState noDoor = {};

// BLE を止めて Wi-Fi で Mac へ送り、ESP32 を再起動して BLE に戻る
void sendViaWifi() {
  // 扉が開いた時は、待っている間に測ってあった安定値をそのまま使い、測り直しの約1秒×2回を省く。
  // 重さが前に送った値と同じなら、確定させる物が無いので1回で送る。
  bool quick = doorPending && reading.valid && reading.stable;
  bool same = !isnan(lastSentStable) && fabs(reading.weight_g - lastSentStable) < SEND_DELTA_G;
  const int sends = quick && same ? 1 : SENDS_PER_WIFI;

  if (bleOn) { BLE.stopScan(); BLE.end(); bleOn = false; }
  unsigned long t0 = millis();
  lastSendMs = t0;
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (!hasIp() && millis() - t0 < WIFI_CONNECT_MS) { matrixTick(millis()); delay(100); }
  Serial.print("WiFi "); Serial.print(millis() - t0); Serial.println(" ms");
  bool ok = false, doorSent = false;
  if (hasIp()) {
    for (int i = 0; i < sends; i++) {
      if (!quick) {
        Reading r = freshReading();   // 2回とも安定なら Mac が重さを確定する
        if (r.valid) reading = r;
      }
      Serial.print("weight "); Serial.print(reading.weight_g, 1); Serial.println(reading.stable ? " g stable" : " g unstable");
      // 扉は最後の回に付ける（取った物が確定してから扉を判定させるため）
      bool last = i == sends - 1;
      if (linkSend(++seq, millis(), reading, last ? door : noDoor, cmd)) {
        ok = true;
        if (last) doorSent = true;
        if (reading.stable) lastSentStable = reading.weight_g;
        if (cmd.tare) { scaleTare(); cmd.tare = false; lastSentStable = NAN; quick = false; }   // 測っておいた値はもう使えない
      }
    }
  }
  lastSendOk = ok;
  Serial.print(ok ? "sent to Mac " : "send failed "); Serial.print(millis() - t0); Serial.println(" ms");
  if (ok) {
    lastOkMs = millis(); takeWaiting = false;
    matrixShow(cmd.matrix, cmd.blink);   // BLE に戻るのを待たずに LED を変える
  }
  if (doorSent) doorPending = false;
  if (!ok || doorPending) nextTryMs = millis() + 10000;   // 扉だけ届かなかった時も送り直す
  restartEsp();
  startBle();
}
#endif

void setup() {
  Serial.begin(115200);
  matrixBegin();
  matrixShow("INI", false);
  while (!scaleBegin()) {          // 計量ユニットがつながるまで待つ
    matrixShow("ERR", true);
    for (int i = 0; i < 10; i++) { matrixTick(millis()); delay(100); }
  }
#if USE_BLE
  bool resumed = EEPROM.read(EE_MAGIC) == MAGIC && EEPROM.read(EE_RESTARTING) == 1;
  EEPROM.write(EE_MAGIC, MAGIC);
  matrixShow("", false);
  if (resumed) { lastSendOk = true; startBle(); }   // ESP32 の再起動につられて R4 も再起動した
  else sendViaWifi();                                 // 最初に一度 Mac へ送ってから BLE で待つ
#else
  linkBegin();
  matrixShow("", false);
  lastOkMs = millis();
#endif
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

#if USE_BLE
  static bool lastSeen = false;
  if (doorPoll(door)) doorPending = true;            // 閉→開 になった
  if (door.seen && !lastSeen) doorPending = true;    // 初めて電波を受けた．Mac に今の回数を覚えてもらう
  lastSeen = door.seen;

  bool put = bigChange && (isnan(lastSentStable) || reading.weight_g > lastSentStable);
  if (bigChange && !put && !takeWaiting) { takeWaiting = true; takeAtMs = now; }   // 取った．扉が開くまで少し待つ
  if (!bigChange) takeWaiting = false;                                             // 元の重さに戻った

  bool due = doorPending || put ||
             (takeWaiting && now - takeAtMs >= TAKE_HOLD_MS) ||
             (cmd.matrix[0] && now - lastSendMs >= LED_REFRESH_MS) ||
             now - lastSendMs >= CHECKIN_MS;
  if (due && (long)(now - nextTryMs) >= 0) sendViaWifi();

  if (!lastSendOk)          matrixShow("NET", false);
  else if (!reading.valid)  matrixShow("ERR", true);
  else                      matrixShow(cmd.matrix, cmd.blink);
#else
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
#endif
  matrixTick(millis());
}
