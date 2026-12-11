// 扉センサー → Mac → スマホ通知 を確かめるテスト用スケッチ（計量ユニット U177 は使わない）
// U177 の代わりに「にせの重さ」を Mac へ送る．扉センサーの電波は本物を R4 で受ける．
// トレイに持ち出す物が残っている状態を作り，扉を開けるとスマホに警告が届くことを確かめる．
//
// シリアルモニタ（115200bps，改行なしでも可）から送る文字:
//   p … 物を置く（にせの重さ +50g）．画面の「物の登録」で「登録する」を押してから10秒以内に送る
//   t … 物を取る（-50g）
//   d … 扉を開けたことにする（センサーを触らずに試す時．USE_BLE 1 の時だけ）
//   w … 今のにせの重さを表示
// LED マトリクス: Mac が返した表示（例: 警告中は物の略号が点滅）．Mac の指示が空で扉が開いている時は「OPN」．
//   Mac に届かない時は「NET」．
// Mac への報告に "test": true を付けるので，持ち出す時間帯を設定していなくても扉を開けると通知が来る．
// R4 は Wi-Fi と BLE を同時に使えないので，ふつうは config.h を USE_BLE 0 にし，扉センサーは Mac で受ける（TESTS.md）．
// 本番の tray と同じ door.cpp / link.cpp / matrix.cpp を使う（tray からのコピー．直す時は両方直す）．
#include "config.h"
#include "types.h"
#include "door.h"
#include "link.h"
#include "matrix.h"

const float BASE_G = 100.0;   // 空のトレイの重さ（にせ）
const float ITEM_G = 50.0;    // p / t で増減する重さ

float fakeWeight = BASE_G;
DoorState door = {};
Command   cmd = {"", false, false};
bool lastOpen = false, lastSeen = false, pending = false;
unsigned long lastSendMs = 0, lastOkMs = 0;
uint32_t seq = 0;
char lastMatrix[8] = "?";

void printTime() { Serial.print(millis() / 1000.0, 1); Serial.print("s  "); }

void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'p')      { fakeWeight += ITEM_G; pending = true; printTime(); Serial.print("PUT  weight="); Serial.println(fakeWeight, 1); }
    else if (c == 't') { fakeWeight -= ITEM_G; pending = true; printTime(); Serial.print("TAKE weight="); Serial.println(fakeWeight, 1); }
    else if (c == 'w') { printTime(); Serial.print("weight="); Serial.println(fakeWeight, 1); }
    else if (c == 'd') {                       // 本物の扉の代わり．閉→開 を1回数える
#if !USE_BLE
      printTime(); Serial.println("d: USE_BLE 0 (Mac receives the door) -> use curl -X POST http://localhost:3000/api/dev/door on the Mac");
      continue;
#endif
      // Mac は open_count が増えたら「開いた」と数える．本物の扉の状態は変えない
      if (!door.seen) { door.battery = 100; door.raw[0] = '\0'; }   // まだ電波を受けていない時の仮の値
      door.seen = true; door.openCount++; door.lastSeenMs = millis();
      pending = true;
      printTime(); Serial.print("OPEN (manual)  open_count="); Serial.println(door.openCount);
    }
  }
}

void setup() {
  Serial.begin(115200);
  unsigned long t = millis();
  while (!Serial && millis() - t < 3000) {}
  matrixBegin();
  matrixShow("INI", false);
  linkTestMode = true;   // Mac に持ち出す時間帯を見ないよう伝える（テスト用）
  Serial.println("door-test: fake weight, real door sensor");
  linkBegin();
#if USE_BLE
  doorBegin(DOOR_ADDRESS);
#else
  Serial.println("USE_BLE 0: door sensor is received by the Mac (DOOR_SOURCE=mac)");
#endif
  matrixShow("", false);
  lastOkMs = millis();
  Serial.println("keys: p=put +50g  t=take -50g  d=door open (manual)  w=weight");
}

void loop() {
  unsigned long now = millis();
  handleSerial();

#if USE_BLE
  if (doorPoll(door)) pending = true;          // 閉→開 になった
#endif
  if (door.seen && (!lastSeen || door.open != lastOpen)) {
    printTime();
    Serial.print(door.open ? "OPEN " : "CLOSE");
    if (door.open) { Serial.print("  open_count="); Serial.print(door.openCount); }
    Serial.print("  battery="); Serial.print(door.battery); Serial.print("%");
    Serial.print("  raw="); Serial.println(door.raw);
    lastOpen = door.open;
    lastSeen = true;
  }

  // 重さの増減・扉が開いた時はすぐ，それ以外は2秒ごとに送る（本番と同じ）
  if (pending || now - lastSendMs >= HEARTBEAT_MS) {
    lastSendMs = now;
    Reading r = {fakeWeight, true, true};
    if (linkSend(++seq, now, r, door, cmd)) {
      lastOkMs = millis();
      if (pending) { printTime(); Serial.println("sent to Mac"); }
      pending = false;
      if (cmd.tare) { Serial.println("tare requested (ignored: fake weight)"); cmd.tare = false; }
      if (strcmp(cmd.matrix, lastMatrix) != 0) {
        printTime(); Serial.print("LED from Mac: \""); Serial.print(cmd.matrix); Serial.println(cmd.blink ? "\" (blink)" : "\"");
        strcpy(lastMatrix, cmd.matrix);
      }
    }
  }

  linkMaintain(now);
  if (millis() - lastOkMs > NET_LOST_MS) matrixShow("NET", false);
  else if (cmd.matrix[0])                matrixShow(cmd.matrix, cmd.blink);
  else if (door.open)                    matrixShow("OPN", false);
  else                                   matrixShow("", false);
  matrixTick(millis());
}
