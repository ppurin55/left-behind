// U177（Unit Mini Scales）の読み取り（実装仕様書 4.3）
// 【実機で確認】レジスタ表は M5Stack の公開資料による仮のもの。
#include <Wire.h>
#include "config.h"
#include "scale.h"

static const uint8_t REG_WEIGHT_F = 0x10;   // 重さ g（float, little endian）
static const uint8_t REG_RGB      = 0x30;   // 本体 LED
static const uint8_t REG_OFFSET   = 0x50;   // 1 を書くとゼロ合わせ

static float buf[SCALE_WINDOW];
static unsigned long bufMs[SCALE_WINDOW];
static int head = 0, count = 0;
static float latest = NAN;

static bool writeReg(uint8_t reg, const uint8_t* data, size_t n) {
  Wire.beginTransmission(SCALE_ADDR);
  Wire.write(reg);
  for (size_t i = 0; i < n; i++) Wire.write(data[i]);
  return Wire.endTransmission() == 0;
}

bool scaleBegin() {
  Wire.begin();
  Wire.setClock(100000);
  Wire.beginTransmission(SCALE_ADDR);
  if (Wire.endTransmission() != 0) return false;
  const uint8_t off[3] = {0, 0, 0};
  writeReg(REG_RGB, off, 3);                  // 本体の LED は消す
  return true;
}

float scaleReadRaw() {
  Wire.beginTransmission(SCALE_ADDR);
  Wire.write(REG_WEIGHT_F);
  if (Wire.endTransmission(false) != 0) return NAN;
  if (Wire.requestFrom((uint8_t)SCALE_ADDR, (uint8_t)4) != 4) return NAN;
  uint8_t b[4];
  for (int i = 0; i < 4; i++) b[i] = Wire.read();
  float v;
  memcpy(&v, b, 4);
  return v;
}

void scaleSample() {
  float v = scaleReadRaw();
  if (isnan(v) || v < WEIGHT_MIN_G || v > WEIGHT_MAX_G) return;
  latest = v;
  buf[head] = v;
  bufMs[head] = millis();
  head = (head + 1) % SCALE_WINDOW;
  if (count < SCALE_WINDOW) count++;
}

Reading scaleCurrent() {
  Reading r = {latest, false, false};
  unsigned long now = millis();
  // 直近1秒に有効な値が無ければ読み取り失敗
  int fresh = 0;
  for (int i = 0; i < count; i++) if (now - bufMs[i] <= 1000) fresh++;
  if (fresh == 0) return r;
  r.valid = true;
  if (count < SCALE_WINDOW || fresh < SCALE_WINDOW) return r;
  float mn = buf[0], mx = buf[0], sum = 0;
  for (int i = 0; i < SCALE_WINDOW; i++) {
    mn = min(mn, buf[i]);
    mx = max(mx, buf[i]);
    sum += buf[i];
  }
  if (mx - mn <= STABLE_RANGE_G) {
    r.stable = true;
    r.weight_g = sum / SCALE_WINDOW;
  }
  return r;
}

bool scaleTare() {
  const uint8_t one = 1;
  bool ok = writeReg(REG_OFFSET, &one, 1);
  count = 0; head = 0;                         // 古い値は捨てる
  return ok;
}
