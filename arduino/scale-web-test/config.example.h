// config.h の見本．tray/config.h をそのままこのフォルダにコピーしてもよい（DOOR_ADDRESS・USE_BLE は使わない）．
// config.h は .gitignore で GitHub に上げない．
#pragma once
#define WIFI_SSID      "your-ssid"
#define WIFI_PASS      "your-password"
#define SERVER_HOST    "192.168.1.10"      // MacのIP
#define SERVER_PORT    3000
#define DEVICE_ID      "tray-01"
#define USE_BLE        0                   // このスケッチでは扉センサーを使わない
#define SCALE_ADDR     0x26                // U177 の I2C アドレス
