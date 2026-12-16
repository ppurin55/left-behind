#pragma once
#include "types.h"
void linkBegin();                         // Wi-Fi に接続（最大30秒待つ。その後は loop で再試行）
void linkMaintain(unsigned long now);     // 切れていれば10秒ごとにつなぎ直す
// true にすると報告に "test": true を付ける（Mac は持ち出す時間帯を見ずに判定する）．door-test だけが true にする
extern bool linkTestMode;
bool linkSend(uint32_t seq, unsigned long uptime, const Reading& r, const DoorState& d, Command& out);
