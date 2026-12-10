// config.h の見本。これを config.h という名前でコピーして値を書き換える。
// config.h は .gitignore で GitHub に上げない。
#pragma once
#define WIFI_SSID      "your-ssid"
#define WIFI_PASS      "your-password"
#define SERVER_HOST    "192.168.1.10"      // MacのIP。ルーターで固定しておく
#define SERVER_PORT    3000
#define DEVICE_ID      "tray-01"
#define DOOR_ADDRESS   "b0:e9:fe:80:42:3a" // 扉センサー（小文字）．door-sniff で調べた値（2026-12-10）
#define USE_BLE        1                   // 0 にすると扉を受けない（Macで受ける時、DOOR_SOURCE=mac）
#define SCALE_ADDR     0x26                // U177 の I2C アドレス
