#pragma once
void matrixBegin();
void matrixShow(const char* text, bool blink);  // 前回と同じなら何もしない
void matrixTick(unsigned long now);             // 点滅中は 500ms ごとに点灯/消灯
