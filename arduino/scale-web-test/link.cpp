// Mac への送信とレスポンスの解釈（実装仕様書 4.5）
#include <WiFiS3.h>
#include <ArduinoHttpClient.h>
#include <ArduinoJson.h>
#include "config.h"
#include "link.h"
#include "matrix.h"

static unsigned long lastRetryMs = 0;
bool linkTestMode = false;

void linkBegin() {
  matrixShow("NET", false);
  unsigned long start = millis();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED && millis() - start < 30000) delay(500);
  Serial.print("WiFi: ");
  Serial.println(WiFi.status() == WL_CONNECTED ? WiFi.localIP() : IPAddress(0, 0, 0, 0));
  lastRetryMs = millis();
}

void linkMaintain(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) return;
  if (now - lastRetryMs < WIFI_RETRY_MS) return;
  lastRetryMs = now;
  Serial.println("WiFi reconnect");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

// 英大文字・数字・? だけを残して3文字に切る
static void copyMatrix(const char* src, char* dst) {
  int k = 0;
  for (int i = 0; src && src[i] && k < 3; i++) {
    char c = src[i];
    if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '?') dst[k++] = c;
  }
  dst[k] = '\0';
}

bool linkSend(uint32_t seq, unsigned long uptime, const Reading& r, const DoorState& d, Command& out) {
  if (WiFi.status() != WL_CONNECTED) return false;

  JsonDocument doc;
  doc["device"] = DEVICE_ID;
  doc["seq"] = seq;
  doc["uptime_ms"] = uptime;
  if (r.valid) doc["weight_g"] = roundf(r.weight_g * 10) / 10.0;
  doc["stable"] = r.valid && r.stable;
  if (linkTestMode) doc["test"] = true;
#if USE_BLE
  if (d.seen) {
    JsonObject door = doc["door"].to<JsonObject>();
    door["open"] = d.open;
    door["open_count"] = d.openCount;
    door["battery"] = d.battery;
    door["seen_ms"] = millis() - d.lastSeenMs;
    door["raw"] = d.raw;
  }
#endif
  String body;
  serializeJson(doc, body);

  WiFiClient wc;
  HttpClient http(wc, SERVER_HOST, SERVER_PORT);
  http.setHttpResponseTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  int err = http.post("/api/device/report", "application/json", body);
  if (err != 0) { http.stop(); return false; }
  int status = http.responseStatusCode();
  String resp = http.responseBody();
  http.stop();
  if (status != 200) return false;

  JsonDocument res;
  if (deserializeJson(res, resp)) return false;
  copyMatrix(res["matrix"] | "", out.matrix);
  out.blink = res["blink"] | false;
  out.tare = res["tare"] | false;
  return true;
}
