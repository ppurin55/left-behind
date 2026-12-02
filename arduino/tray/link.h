#pragma once
#include "types.h"
void linkBegin();                         // Wi-Fi に接続（最大30秒待つ。その後は loop で再試行）
void linkMaintain(unsigned long now);     // 切れていれば10秒ごとにつなぎ直す
bool linkSend(uint32_t seq, unsigned long uptime, const Reading& r, const DoorState& d, Command& out);
