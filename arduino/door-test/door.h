#pragma once
#include "types.h"
bool doorBegin(const char* address);   // BLE.begin()、登録したセンサーだけを受信する。BLE.begin() に失敗したら false
bool doorPoll(DoorState& s);           // 受信を処理。新しい開扉なら true
bool doorDecode(const uint8_t* sd, int len, DoorState& s); // サービスデータ → s。機種違いは false
int  findServiceData(const uint8_t* adv, int len, uint16_t uuid, const uint8_t** out);
