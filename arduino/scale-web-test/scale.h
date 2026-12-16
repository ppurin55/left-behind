#pragma once
#include "types.h"
bool    scaleBegin();      // Wire.begin()、U177 に応答があれば true
void    scaleSample();     // 1回読む。範囲外・失敗はバッファに入れない
Reading scaleCurrent();    // 直近1秒から安定判定した結果
bool    scaleTare();       // ゼロ合わせ
float   scaleReadRaw();    // レジスタ 0x10 を float で読む（失敗は NAN）
