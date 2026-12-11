// 扉センサー → Mac → スマホ通知 を確かめるテスト用スケッチ（計量ユニット U177 は使わない）
// U177 の代わりに「にせの重さ」を Mac へ送る．扉センサーの電波は本物を R4 で受ける．
// トレイに持ち出す物が残っている状態を作り，扉を開けるとスマホに警告が届くことを確かめる．
//
// R4 は Wi-Fi と BLE を同時に使えない．しかも一度 Wi-Fi を使うと，無線モジュール（ESP32）を再起動するまで
// BLE.begin() が失敗する（2026-12-11 の実機ログ）．そこで:
//   ふだんは BLE で扉センサーを待つ → 扉が開いた時・p / t / d を送った時だけ Wi-Fi につないで Mac へ送る
//   → ESP32 を再起動（AT+RESET）して BLE に戻る．
//   R4 の USB も ESP32 を通るので，再起動のたびにシリアルモニタが数秒切れる．その間と Wi-Fi の間は扉の電波を受けられない．
//   Mac へは扉・重さが変わった時しか送らないので，テスト中は設定画面の「トレイの通信切れ（秒）」を大きくしておく．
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
#include <EEPROM.h>
#include "config.h"
#include "types.h"
#include "door.h"
#include "link.h"
#include "matrix.h"

const float BASE_G = 100.0;   // 空のトレイの重さ（にせ）
const float ITEM_G = 50.0;    // p / t で増減する重さ

const unsigned long WIFI_CONNECT_MS = 15000;  // Wi-Fi につながるまで待つ最長の時間
const int           SENDS_PER_WIFI  = 2;      // 1回の Wi-Fi で送る回数（Mac は安定した重さが2回続くと確定する）
const unsigned long SEND_GAP_MS     = 300;
const unsigned long ESP_BOOT_MS     = 3000;   // ESP32 の再起動を待つ時間

// ESP32 の再起動で R4 まで再起動した時のために，にせの重さを EEPROM に残す
const int     EE_MAGIC = 0, EE_RESTARTING = 1, EE_WEIGHT = 4;
const uint8_t MAGIC = 0xD7;

float fakeWeight = BASE_G;
DoorState door = {};
Command   cmd = {"", false, false};
bool lastOpen = false, lastSeen = false, pending = false, lastSendOk = false, bleOn = false;
unsigned long nextTryMs = 0;   // 送れなかった時は10秒あけてやり直す
unsigned long lastSendMs = 0;
// LED に警告を出している間は，Mac の表示が変わったか（「出かけない」・物を取った・確認など）をこの間隔で聞きに行く
const unsigned long LED_REFRESH_MS = 30000;
// ESP32 が再起動する時の起動メッセージ（ESP-ROM:… など）が R4 の Serial に流れ込み，その中の p / t / d を
// キー入力と取り違えていた（2026-12-11 実機ログ）．再起動からしばらくの間に届いた文字は捨てる．
unsigned long ignoreSerialUntil = 0;
const unsigned long IGNORE_AFTER_BOOT_MS = 3000;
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
    if ((long)(millis() - ignoreSerialUntil) < 0) continue;   // ESP32 の起動メッセージ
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

extern ModemClass modem;

// ESP32 を再起動して Wi-Fi を止める（BLE を使えるようにする）
void restartEsp() {
  EEPROM.put(EE_WEIGHT, fakeWeight);
  EEPROM.write(EE_RESTARTING, 1);   // R4 も再起動したら setup で分かるように
  printTime(); Serial.println("ESP32 restart -> BLE (serial monitor may disconnect for a few seconds)");
  Serial.flush();
  std::string res = "";
  modem.write_nowait(std::string(PROMPT(_RESET)), res, CMD(_RESET));   // AT+RESET．返事を待たずに再起動する
  delay(ESP_BOOT_MS);
  while (Serial2.available()) Serial2.read();   // 再起動中に ESP32 が出した文字を捨てる
  while (Serial.available()) Serial.read();
  ignoreSerialUntil = millis() + IGNORE_AFTER_BOOT_MS;
}

bool hasIp() { return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0); }

// BLE.begin() とスキャン開始．失敗したら ESP32 を再起動してやり直す（最大3回）
void startBle() {
  for (int i = 0; i < 3; i++) {
    if (doorBegin(DOOR_ADDRESS)) {
      bleOn = true;
      EEPROM.write(EE_RESTARTING, 0);
      ignoreSerialUntil = millis() + IGNORE_AFTER_BOOT_MS;
      printTime(); Serial.println("BLE: listening for the door sensor (keys are ignored for 3 s)");
      return;
    }
    printTime(); Serial.println("-> restart ESP32 and retry");
    restartEsp();
  }
  printTime(); Serial.println("BLE: gave up (press the reset button)");
}

// BLE を止めて Wi-Fi で Mac へ送り，ESP32 を再起動して BLE に戻る
void sendViaWifi() {
  if (bleOn) { BLE.stopScan(); BLE.end(); bleOn = false; }
  unsigned long t0 = millis();
  lastSendMs = t0;
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (!hasIp() && millis() - t0 < WIFI_CONNECT_MS) { matrixTick(millis()); delay(100); }   // IP が付くまで待つ
  printTime();
  if (!hasIp()) {
    Serial.println("WiFi: could not connect");
    lastSendOk = false;
    nextTryMs = millis() + 10000;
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
    if (!ok) nextTryMs = millis() + 10000;
    if (ok) {
      pending = false;
      if (cmd.tare) { Serial.println("tare requested (ignored: fake weight)"); cmd.tare = false; }
      if (strcmp(cmd.matrix, lastMatrix) != 0) {
        printTime(); Serial.print("LED from Mac: \""); Serial.print(cmd.matrix); Serial.println(cmd.blink ? "\" (blink)" : "\"");
        strcpy(lastMatrix, cmd.matrix);
      }
    }
  }
  showMatrix();
  restartEsp();
  startBle();
}

void setup() {
  Serial.begin(115200);
  unsigned long t = millis();
  while (!Serial && millis() - t < 3000) {}
  matrixBegin();
  matrixShow("INI", false);
  linkTestMode = true;   // Mac に持ち出す時間帯を見ないよう伝える（テスト用）
  Serial.println("door-test: fake weight, real door sensor (BLE, WiFi only when sending)");
  Serial.println("keys: p=put +50g  t=take -50g  d=door open (manual)  w=weight");
  bool resumed = EEPROM.read(EE_MAGIC) == MAGIC && EEPROM.read(EE_RESTARTING) == 1;
  if (resumed) {
    // ESP32 の再起動につられて R4 も再起動した．重さを戻し，Mac へは送らずに BLE で待つ
    EEPROM.get(EE_WEIGHT, fakeWeight);
    lastSendOk = true;
    Serial.print("resumed after ESP32 restart  weight="); Serial.println(fakeWeight, 1);
    startBle();
  } else {
    EEPROM.write(EE_MAGIC, MAGIC);
    sendViaWifi();       // 最初に一度 Mac へ送り（重さを覚えてもらう），ESP32 を再起動して BLE で待つ
  }
}

void loop() {
  handleSerial();

  if (doorPoll(door)) pending = true;          // 閉→開 になった
  if (door.seen && !lastSeen) pending = true;  // 初めて電波を受けた．Mac に今の回数を覚えてもらう
  if (door.seen && (!lastSeen || door.open != lastOpen)) {
    printTime();
    Serial.print(door.open ? "OPEN " : "CLOSE");
    if (door.open) { Serial.print("  open_count="); Serial.print(door.openCount); }
    Serial.print("  battery="); Serial.print(door.battery); Serial.print("%");
    Serial.print("  raw="); Serial.println(door.raw);
    lastOpen = door.open;
    lastSeen = true;
  }

  // 扉が開いた時・重さを変えた時に送る．LED に警告を出している間は30秒ごとにも送り，消えたかを確かめる
  if (cmd.matrix[0] && millis() - lastSendMs >= LED_REFRESH_MS) pending = true;
  if (pending && (long)(millis() - nextTryMs) >= 0) sendViaWifi();

  showMatrix();
  matrixTick(millis());
}
