// 構造体と定数（実装仕様書 4.1）
#pragma once
#include <Arduino.h>

// 時間（ms）
const unsigned long SCALE_INTERVAL_MS = 100;    // 重さを読む間隔
const unsigned long HEARTBEAT_MS      = 2000;   // 変化がなくても送る間隔
const unsigned long HTTP_TIMEOUT_MS   = 2000;
const unsigned long NET_LOST_MS       = 5000;   // これだけ届かなければ NET 表示
const unsigned long WIFI_RETRY_MS     = 10000;
const unsigned long BLINK_MS          = 500;
const unsigned long BLE_RESCAN_MS     = 300000; // 5分ごとにスキャンをやり直す

// 重さ
const int   SCALE_WINDOW   = 10;     // 直近1秒 = 10回
const float STABLE_RANGE_G = 1.0;    // 最大-最小がこれ以内なら安定
const float SEND_DELTA_G   = 1.0;    // 安定値がこれだけ変わったらすぐ送る
const float WEIGHT_MIN_G   = -50.0;
const float WEIGHT_MAX_G   = 6000.0;

struct Reading {        // 送る重さ
  float weight_g;       // 安定なら安定値、不安定なら最新値
  bool  stable;
  bool  valid;          // 読み取り失敗なら false
};

struct DoorState {
  bool     seen;        // 一度でも受信したか
  bool     open;
  bool     stuck;       // 開いたまま一定時間（バイト3の状態が2）
  uint8_t  battery;     // %
  uint32_t openCount;   // R4 が数えた「閉→開」の回数（電波に回数は無い）
  unsigned long lastSeenMs;
  char     raw[64];     // サービスデータの16進文字列
};

struct Command {        // Mac からの指示
  char matrix[4];       // 最大3文字＋終端
  bool blink;
  bool tare;
};
