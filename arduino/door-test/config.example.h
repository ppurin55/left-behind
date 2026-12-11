// config.h の見本．tray/config.h をそのままこのフォルダにコピーしてもよい．
// config.h は .gitignore で GitHub に上げない．
#pragma once
#define WIFI_SSID      "your-ssid"
#define WIFI_PASS      "your-password"
#define SERVER_HOST    "192.168.1.10"      // MacのIP
#define SERVER_PORT    3000
#define DEVICE_ID      "tray-01"
#define DOOR_ADDRESS   "b0:e9:fe:80:42:3a" // 扉センサー（小文字）
#define USE_BLE        1                   // 1 のまま（扉の状態を Mac へ送る）
#define SCALE_ADDR     0x26                // このスケッチでは使わない
