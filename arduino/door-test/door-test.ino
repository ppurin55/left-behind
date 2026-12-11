// 扉センサー → Mac → スマホ通知 を確かめるテスト用スケッチ（計量ユニット U177 は使わない）
// U177 の代わりに「にせの重さ」を Mac へ送る．扉センサーの電波は本物を R4 で受ける．
// トレイに持ち出す物が残っている状態を作り，扉を開けるとスマホに警告が届くことを確かめる．
//
// R4 は Wi-Fi と BLE を同時に使えない（BLE.begin() failed になる）ので，交互に切り替える:
//   BLE で扉センサーを待つ（最長 BLE_LISTEN_MS）→ BLE を止めて Wi-Fi につなぎ Mac へ送る → Wi-Fi を切って BLE に戻る
//   扉が開いた時と p / t を送った時は，待ち時間の途中でもすぐ Wi-Fi に切り替えて送る．
//   Wi-Fi の間（数秒）は扉センサーの電波を受けられない．
//
// シリアルモニタ（115200bps，改行なしでも可）から送る文字:
//   p … 物を置く（にせの重さ +50g）．画面の「物の登録」で「登録する」を押してから送る
//   t … 物を取る（-50g）
//   d … 扉を開けたことにする（センサーを触らずに試す時）
//   w … 今のにせの重さを表示
// LED マトリクス: Mac が返した表示（例: 警告中は物の略号が点滅）．Mac の指示が空で扉が開いている時は「OPN」．
//   前回 Mac に届かなかった時は「NET」．
// Mac への報告に "test": true を付けるので，持ち出す時間帯を設定していなくても扉を開けると通知が来る．
// 本番の tray と同じ door.cpp / link.cpp / matrix.cpp を使う（tray からのコピー．直す時は両方直す）．
#include <WiFiS3.h>
#include <ArduinoBLE.h>
#include "config.h"
#include "types.h"
#include "door.h"
#include "link.h"
#include "matrix.h"

const float BASE_G = 100.0;   // 空のトレイの重さ（にせ）
const float ITEM_G = 50.0;    // p / t で増減する重さ

const unsigned long BLE_LISTEN_MS   = 15000;  // BLE で扉センサーを待つ最長の時間．過ぎたら Mac へ送りに行く
const unsigned long WIFI_CONNECT_MS = 15000;  // Wi-Fi につながるまで待つ最長の時間
const int           SENDS_PER_WIFI  = 2;      // 1回の Wi-Fi で送る回数（Mac は安定した重さが2回続くと確定する）
const unsigned long SEND_GAP_MS     = 300;

float fakeWeight = BASE_G;
DoorState door = {};
Command   cmd = {"", false, false};
bool lastOpen = false, lastSeen = false, pending = false, lastSendOk = false, bleOn = false;
unsigned long bleStartMs = 0;
uint32_t seq = 0;
char lastMatrix[8] = "?";

void printTime() { Serial.print(millis() / 1000.0, 1); Serial.print("s  "); }

void showMatrix() {
  if (!lastSendOk)          matrixShow("NET", false);
  else if (cmd.matrix[0])   matrixShow(cmd.matrix, cmd.blink);
  else if (door.open)       matrixShow("OPN", false);
  else                      matrixShow("", false);
}

void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'p')      { fakeWeight += ITEM_G; pending = true; printTime(); Serial.print("PUT  weight="); Serial.println(fakeWeight, 1); }
    else if (c == 't') { fakeWeight -= ITEM_G; pending = true; printTime(); Serial.print("TAKE weight="); Serial.println(fakeWeight, 1); }
    else if (c == 'w') { printTime(); Serial.print("weight="); Serial.println(fakeWeight, 1); }
    else if (c == 'd') {                       // 本物の扉の代わり．閉→開 を1回数える
      // Mac は open_count が増えたら「開いた」と数える．本物の扉の状態は変えない
      if (!door.seen) { door.battery = 100; door.raw[0] = '\0'; }   // まだ電波を受けていない時の仮の値
      door.seen = true; door.openCount++; door.lastSeenMs = millis();
      pending = true;
      printTime(); Serial.print("OPEN (manual)  open_count="); Serial.println(door.openCount);
    }
  }
}

// R4 の BLE.end() は無線モジュール（ESP32）側の BLE を止めないので，2回目の BLE.begin() が失敗する．
// また WiFi.end() は切断するだけで Wi-Fi 自体は動いたまま．そこで AT コマンドで直接止める．
extern ModemClass modem;

void bleOff() {
  BLE.stopScan();
  BLE.end();
  std::string res = "";
  bool ok = modem.write(std::string(PROMPT(_HCI_END)), res, CMD(_HCI_END));   // ESP32 側の BLE を止める
  if (!ok) Serial.println("HCIEND failed");
}

void wifiOff() {
  WiFi.end();
  std::string res = "";
  bool ok = modem.write(std::string(PROMPT(_MODE)), res, "%s%d\r\n", CMD_WRITE(_MODE), 0);   // Wi-Fi を止める（WIFI_MODE_NULL）
  if (!ok) Serial.println("WIFIMODE=0 failed");
}

bool hasIp() { return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0); }

void startBle() {
  doorBegin(DOOR_ADDRESS);   // BLE.begin() とスキャン開始．失敗すると "BLE.begin() failed" と出る
  bleOn = true;
  bleStartMs = millis();
  printTime(); Serial.println("BLE: listening for the door sensor");
}

// BLE を止めて Wi-Fi で Mac へ送り，Wi-Fi を切って BLE に戻る
void sendViaWifi() {
  if (bleOn) { bleOff(); bleOn = false; }
  unsigned long t0 = millis();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (!hasIp() && millis() - t0 < WIFI_CONNECT_MS) { matrixTick(millis()); delay(100); }   // IP が付くまで待つ
  printTime();
  if (!hasIp()) {
    Serial.println("WiFi: could not connect");
    lastSendOk = false;
  } else {
    Serial.print("WiFi: "); Serial.print(WiFi.localIP()); Serial.print("  ("); Serial.print(millis() - t0); Serial.println(" ms)");
    bool ok = false;
    for (int i = 0; i < SENDS_PER_WIFI; i++) {
      if (i) delay(SEND_GAP_MS);
      Reading r = {fakeWeight, true, true};
      if (linkSend(++seq, millis(), r, door, cmd)) ok = true;
    }
    lastSendOk = ok;
    printTime(); Serial.println(ok ? "sent to Mac" : "send failed (is the server running?)");
    if (ok) {
      pending = false;
      if (cmd.tare) { Serial.println("tare requested (ignored: fake weight)"); cmd.tare = false; }
      if (strcmp(cmd.matrix, lastMatrix) != 0) {
        printTime(); Serial.print("LED from Mac: \""); Serial.print(cmd.matrix); Serial.println(cmd.blink ? "\" (blink)" : "\"");
        strcpy(lastMatrix, cmd.matrix);
      }
    }
  }
  wifiOff();
  showMatrix();
  startBle();
}

void setup() {
  Serial.begin(115200);
  unsigned long t = millis();
  while (!Serial && millis() - t < 3000) {}
  matrixBegin();
  matrixShow("INI", false);
  linkTestMode = true;   // Mac に持ち出す時間帯を見ないよう伝える（テスト用）
  Serial.println("door-test: fake weight, real door sensor (switching BLE <-> WiFi)");
  Serial.println("keys: p=put +50g  t=take -50g  d=door open (manual)  w=weight");
  sendViaWifi();         // 最初に一度 Mac へ送り（重さを覚えてもらう），その後 BLE で待つ
}

void loop() {
  handleSerial();

  if (doorPoll(door)) pending = true;          // 閉→開 になった
  if (door.seen && (!lastSeen || door.open != lastOpen)) {
    printTime();
    Serial.print(door.open ? "OPEN " : "CLOSE");
    if (door.open) { Serial.print("  open_count="); Serial.print(door.openCount); }
    Serial.print("  battery="); Serial.print(door.battery); Serial.print("%");
    Serial.print("  raw="); Serial.println(door.raw);
    lastOpen = door.open;
    lastSeen = true;
  }

  // 扉が開いた時・重さを変えた時はすぐ，それ以外は BLE_LISTEN_MS ごとに送る
  if (pending || millis() - bleStartMs >= BLE_LISTEN_MS) sendViaWifi();

  showMatrix();
  matrixTick(millis());
}
