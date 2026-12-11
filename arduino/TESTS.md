# テスト用スケッチ

本番の `tray` は計量ユニット U177 がつながるまで「ERR」で止まる．部品ごとに確かめるため，別のスケッチを2つ用意した．どちらも新しい部品は使わない．

## door-test（扉センサー → Mac → スマホ通知）

U177 の代わりに「にせの重さ」を Mac へ送る．R4 は Wi-Fi と Bluetooth（BLE）を同時に使えないので，扉センサーの電波は Mac の Bluetooth で受ける（`DOOR_SOURCE=mac`）．Mac への報告に `"test": true` を付けるので，Mac は持ち出す時間帯を見ずに判定する（時間帯を設定していなくても，その時刻が時間帯の外でも通知が来る）．本番の `tray` はこれを付けないので，本番の動きは変わらない．トレイに持ち出す物が残っている状態を作って扉を開け，スマホに警告が届くかを確かめる．`door.cpp`・`link.cpp`・`matrix.cpp` は `tray` からのコピー（直す時は両方直す）．

1. `arduino/tray/config.h` を `arduino/door-test/` にコピーし，`USE_BLE` を `0` にする．
2. Mac で扉センサーを受ける準備をする（最初の1回だけ）．
   ```sh
   cd server
   npm install @abandonware/noble
   ```
   `server/.env` の2行を次のようにする．
   ```
   DOOR_SOURCE=mac
   DOOR_ADDRESS=b0:e9:fe:80:42:3a
   ```
3. Mac でサーバを起動する（`npm start`）．初回は macOS がターミナルの Bluetooth 利用を確認するので許可する．ログに `扉センサー: mac` と `bluetooth poweredOn` が出ればよい．スマホは家のWi-Fiにつないでおく．
4. Arduino IDE で `door-test` を開いて書き込み，シリアルモニタを 115200bps で開く．`USE_BLE 0: door sensor is received by the Mac` と `WiFi: 192.168.x.x` が出て，LED が「NET」でなくなればMacとつながっている．
5. 扉を一度開け閉めする．センサーは操作した時しか電波を出さないので，それまで画面は「扉センサー 未受信」のままでよい．開け閉めすると「通信中」になる．
6. スマホの「物の登録」で名前（例: 鍵）・持ち主（自分）・略号（例: KEY）を入れて「登録する」を押し，10秒以内にシリアルモニタから `p` を送る（にせの重さ +50g）．
7. 扉を開ける（持ち出す時間帯の設定は要らない）．期待される動き:
   - Mac のログに `door opened #1: notified (test: 時間帯を見ない)`
   - スマホに「鍵がトレイに残っています」の通知
   - R4 の LED に `KEY` が点滅（シリアルに `LED from Mac: "KEY" (blink)`）

シリアルモニタから送れる文字: `p`=置く（+50g），`t`=取る（-50g），`w`=今の重さ．扉を触らずに試す時は，Mac の別のターミナルで `curl -X POST http://localhost:3000/api/dev/door` を実行する（`d` は `USE_BLE 1` の時だけ使える）．

通知が来ない時は Mac のログの `door opened #n:` の後ろを見る．

| 表示 | 意味 | 対処 |
| --- | --- | --- |
| `no_target` | 持ち主がいない，または持ち主のスマホが「外出中」 | 持ち主を設定する．スマホを家のWi-Fiにつなぎ画面を一度開く |
| `arrival` | 3分以内に誰かが帰宅したとみなした | 3分待ってからもう一度開ける |

ログに `(test: 時間帯を見ない)` が付いていなければ，R4 に古い `door-test` が入っている．書き込み直す．

画面が「扉センサー 未受信」のまま，扉を開け閉めしても Mac のログに何も出ない時は，`.env` の `DOOR_SOURCE=mac` と `DOOR_ADDRESS`，macOS の「システム設定 > プライバシーとセキュリティ > Bluetooth」でターミナルが許可されているかを見る．

同じ物の警告は5分に1回まで（`exit_item_cooldown_s`）．続けて試す時は5分あける（届いた警告はホーム画面の「確認」で止める）．

## scale-test（計量ユニット U177 だけ）

扉センサー・Wi-Fi・Mac は使わない．

配線（Grove⇔ジャンパメス変換ケーブル → R4 のピンヘッダ．Qwiic端子は3.3Vなので使わない）:

| ケーブルの色 | R4 のピン |
| --- | --- |
| 赤 | 5V |
| 黒 | GND |
| 黄 | SCL |
| 白 | SDA |

SDA・SCL は AREF の隣の2本．見つからない時は黄と白を入れ替えてみる（入れ替えても壊れない）．

1. Arduino IDE で `scale-test` を開いて書き込み，シリアルモニタを 115200bps で開く．
2. 期待される出力:
   ```
   I2C scan...
     found 0x26
   U177 (0x26): OK  firmware=…
   weight=0.3 g  adc=…  stable
   ```
   U177 本体の LED が薄い緑になり，R4 の LED に「OK」と出る．見つからなければ `NOT FOUND` と出て「ERR」が点滅し，3秒ごとに探し直す．
3. 何も載せずに `t` を送ると `tare: OK` と出て，重さが 0 g 付近になる．
4. 重さの分かる物（例: 1円玉は1枚 1.0g）を載せて，値が近いかを見る．ずれる時は，その比を記録しておく（サーバの `scale_factor` で直せる）．
