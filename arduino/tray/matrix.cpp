// LED マトリクスの表示（実装仕様書 4.7）。12×8 に Font_4x6 で3文字。
#include "ArduinoGraphics.h"      // Arduino_LED_Matrix より先に読む
#include "Arduino_LED_Matrix.h"
#include "types.h"
#include "matrix.h"

static ArduinoLEDMatrix matrix;
static char shown[4] = "";
static bool blinking = false, lit = true;
static unsigned long lastBlinkMs = 0;

static void draw(const char* text) {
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

void matrixBegin() {
  matrix.begin();
  draw("");
}

void matrixShow(const char* text, bool blink) {
  if (strncmp(text, shown, 3) == 0 && blink == blinking) return;
  strncpy(shown, text, 3);
  shown[3] = '\0';
  blinking = blink;
  lit = true;
  lastBlinkMs = millis();
  draw(shown);
}

void matrixTick(unsigned long now) {
  if (!blinking || !shown[0]) return;
  if (now - lastBlinkMs < BLINK_MS) return;
  lastBlinkMs = now;
  lit = !lit;
  draw(lit ? shown : "");
}
