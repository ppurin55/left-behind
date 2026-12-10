# 扉センサー（SwitchBot開閉センサー）の実機確認

2026-12-10 に `arduino/door-sniff/door-sniff.ino` を R4 に書き込み，扉を開け閉めしながらシリアルモニタで電波を記録した結果．

## 分かったこと

- センサーのアドレスは `b0:e9:fe:80:42:3a`（変わらない）．
- サービスデータ（UUID 0xFD3D）は9バイト．例: `64 60 e4 01 00 24 00 0c c1`（閉），`64 60 e4 03 00 2a 00 12 41`（開）．
- バイト3（0始まり）が `01`=閉，`03`=開．第1〜2ビット（`(バイト3 >> 1) & 3`）が 0=閉，1=開で，閉→開→閉→開→閉の操作順とログが一致した．第0ビットは明るさ．
- バイト2の下位7ビットは電池残量（`0xe4 & 0x7f` = 100%）．
- 開け閉めした時は約0.1秒おきに数秒間発信し，待っている間はほとんど発信しない．操作から約0.1秒で R4 に届く．

## 公開資料との照らし合わせ

SwitchBotの公開資料（[OpenWonderLabs/SwitchBotAPI-BLE の contactsensor.md](https://github.com/OpenWonderLabs/SwitchBotAPI-BLE/blob/latest/devicetypes/contactsensor.md)）では，バイト3の第1〜2ビットが 0=閉，1=開，2=開いたまま一定時間たった，となっている．実機の結果と合う．2（開いたまま）は今回のログには出ていないので，開いている扱いにしている．

バイト5はログでは送るたびに2ずつ増えていたが，公開資料ではバイト4〜5は「人の動きを最後に検知してからの秒数」で，開閉の回数ではない．バイト8は出入りとボタンの回数だが2〜4ビットですぐ一周する．そのため電波の回数は使わず，R4 が「閉→開」に変わった時だけ `openCount` を数える（同じ電波が何度届いても1回になる）．

## コードへの反映

- `arduino/tray/door.cpp` の `doorDecode()`，`server/src/core/doorParser.js` の `parseServiceData()`: 状態が1か2なら開，2なら開いたまま．
- `server/test/doorParser.test.js`: 実機の値で確かめるテストにした．
- `arduino/tray/config.example.h`: `DOOR_ADDRESS` を実機の値にした．
