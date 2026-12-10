// 計量ユニット U177（M5Stack Unit Mini Scales）だけを確かめるテスト用スケッチ
// 扉センサー・Wi-Fi・Mac は使わない．tray の scale.cpp と同じレジスタを使う．
//   1. I2C をスキャンして，見つかったアドレスを全部出す（U177 は 0x26）
//   2. 0.5秒ごとに 重さ(g)・生の値(ADC)・安定かどうか を出す
//   3. シリアルモニタで t を送るとゼロ合わせ，s で再スキャン
// LED マトリクス: 見つかった → 「OK」，見つからない → 「ERR」点滅
// 配線（Grove⇔ジャンパメス変換ケーブル → R4 のピンヘッダ）:
//   赤 → 5V，黒 → GND，黄 → SCL，白 → SDA（SDA/SCL は AREF の隣のピン）
//   見つからない時は，黄と白を入れ替えてみる（入れ替えても壊れない）．
#include <Wire.h>
#include "ArduinoGraphics.h"      // Arduino_LED_Matrix より先に読む
#include "Arduino_LED_Matrix.h"

const uint8_t ADDR        = 0x26;
const uint8_t REG_ADC     = 0x00;   // 生の値（int32）
const uint8_t REG_WEIGHT  = 0x10;   // 重さ g（float）
const uint8_t REG_RGB     = 0x30;   // 本体 LED（R,G,B）
const uint8_t REG_OFFSET  = 0x50;   // 1 を書くとゼロ合わせ
const uint8_t REG_VERSION = 0xFE;   // ファームウェアの版

ArduinoLEDMatrix matrix;
bool found = false;
float hist[10];
int histN = 0, histHead = 0;
unsigned long lastReadMs = 0, lastBlinkMs = 0;
bool lit = true;

void show(const char* text) {
  matrix.beginDraw();
  matrix.clear();
  if (text[0]) {
    matrix.stroke(0xFFFFFFFF);
    matrix.textFont(Font_4x6);
    matrix.beginText(0, 1, 0xFFFFFF);
    matrix.print(text);
    matrix.endText();
  }
  matrix.endDraw();
}

bool writeReg(uint8_t reg, const uint8_t* d, size_t n) {
  Wire.beginTransmission(ADDR);
  Wire.write(reg);
  for (size_t i = 0; i < n; i++) Wire.write(d[i]);
  return Wire.endTransmission() == 0;
}

bool readReg(uint8_t reg, uint8_t* out, uint8_t n) {
  Wire.beginTransmission(ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ADDR, n) != n) return false;
  for (int i = 0; i < n; i++) out[i] = Wire.read();
  return true;
}

void scan() {
  Serial.println("I2C scan...");
  int n = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) {
      Serial.print("  found 0x");
      if (a < 16) Serial.print('0');
      Serial.println(a, HEX);
      n++;
    }
  }
  if (n == 0) Serial.println("  nothing found (check wiring: red=5V black=GND, swap yellow/white)");

  Wire.beginTransmission(ADDR);
  found = Wire.endTransmission() == 0;
  if (found) {
    uint8_t v = 0;
    Serial.print("U177 (0x26): OK  firmware=");
    if (readReg(REG_VERSION, &v, 1)) Serial.println(v); else Serial.println("?");
    const uint8_t green[3] = {0, 16, 0};
    writeReg(REG_RGB, green, 3);                 // 本体 LED を薄い緑に（通信できた印）
    show("OK");
    Serial.println("send 't' = tare (zero), 's' = rescan");
  } else {
    Serial.println("U177 (0x26): NOT FOUND");
  }
  histN = 0; histHead = 0;
}

void setup() {
  Serial.begin(115200);
  unsigned long t = millis();
  while (!Serial && millis() - t < 3000) {}
  matrix.begin();
  show("INI");
  Wire.begin();
  Wire.setClock(100000);
  scan();
}

void loop() {
  unsigned long now = millis();

  if (Serial.available()) {
    char c = Serial.read();
    if (c == 't' && found) {
      const uint8_t one = 1;
      Serial.println(writeReg(REG_OFFSET, &one, 1) ? "tare: OK (now 0 g)" : "tare: FAILED");
      histN = 0; histHead = 0;
    } else if (c == 's') {
      scan();
    }
  }

  if (!found) {                                   // 見つからない間は ERR を点滅し，3秒ごとに探し直す
    if (now - lastBlinkMs >= 500) { lastBlinkMs = now; lit = !lit; show(lit ? "ERR" : ""); }
    static unsigned long lastScanMs = 0;
    if (now - lastScanMs >= 3000) { lastScanMs = now; scan(); }
    return;
  }

  if (now - lastReadMs < 500) return;
  lastReadMs = now;

  uint8_t b[4];
  float w = NAN;
  int32_t adc = 0;
  bool okW = readReg(REG_WEIGHT, b, 4);
  if (okW) memcpy(&w, b, 4);
  bool okA = readReg(REG_ADC, b, 4);
  if (okA) memcpy(&adc, b, 4);
  if (!okW) {
    Serial.println("read failed (unplugged?)");
    found = false;
    return;
  }

  hist[histHead] = w;
  histHead = (histHead + 1) % 10;
  if (histN < 10) histN++;
  float mn = hist[0], mx = hist[0];
  for (int i = 0; i < histN; i++) { mn = min(mn, hist[i]); mx = max(mx, hist[i]); }
  bool stable = histN >= 4 && mx - mn <= 1.0;     // 直近2秒の幅が1g以内なら安定

  Serial.print("weight=");
  Serial.print(w, 1);
  Serial.print(" g  adc=");
  if (okA) Serial.print(adc); else Serial.print("?");
  Serial.println(stable ? "  stable" : "");
}
