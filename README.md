# left-behind（服薬・忘れ物支援システム）

薬・鍵・財布などを置くトレイの重さと玄関の開閉センサーで、外出時の持ち忘れと服薬の飲み忘れをスマホに知らせる支援システム（ゼミ課題「支援システムの構築」）。

- ボード: Arduino UNO R4 WiFi
- サーバ: Mac 上の Node.js（Express＋WebSocket）
- 画面: スマホのブラウザ

仕様書などの資料は [docs/](docs/)、変更の経緯は [CHANGELOG.md](CHANGELOG.md) にあります。

```
arduino/tray/        … Arduino UNO R4 WiFi のスケッチ（重さ・扉センサー・送信・LED）
arduino/door-sniff/  … 扉センサーの電波を確かめる確認用スケッチ
server/              … Mac の Node.js サーバ（判定・記録・画面の配信）
docs/                … 仕様書（実装仕様書は docs/impl-spec.md）
```

## Mac のサーバを動かす

Node.js 20 以降が必要（`node -v` で確認。無ければ https://nodejs.org から LTS を入れる）。

```sh
cd server
npm install
cp .env.example .env      # 必要なら値を書き換える
npm start                 # 「サーバを起動しました: http://192.168.x.x:3000/」と出る
```

スマホを家のWi-Fiにつなぎ、表示されたアドレスをブラウザで開く。

1. 「登録・設定」で家族を追加し、各自のスマホで「このスマホを○○さんのものにする」を押す（Wi-Fiのプライベートアドレスは「固定」か「オフ」に）。
2. 「物の登録」で名前・持ち主・略号を入れて「登録する」を押し、10秒以内にトレイに置く。
3. 物ごとに「持ち出す時間帯」（例: 平日 7:00〜9:00）や「通知の時刻」（薬など）を設定する。
4. ホームで「通知を有効にする」を押しておく（押さないと音が出ない）。

### 実機なしで試す

```sh
npm test                                         # 自動テスト
node tools/fake-tray.js --scenario interactive   # t 30=30g取る, r 30=戻す, d=扉が開く, q=終了
node tools/fake-tray.js --scenario leave-with-key
```

`--port` でサーバのポート、`--weight` で最初の重さを変えられる。

## Arduino に書き込む

1. Arduino IDE 2 で「Arduino UNO R4 Boards」を入れる。
2. ライブラリマネージャで ArduinoBLE、ArduinoHttpClient、ArduinoJson（7.x）、ArduinoGraphics を入れる。
3. `arduino/tray/config.example.h` を `config.h` にコピーして、Wi-Fi、MacのIP、扉センサーのアドレスを書く。
4. 配線: U177 の Grove ケーブルを変換ケーブルで R4 のヘッダへ（赤→5V、黒→GND、黄→SDA、白→SCL）。Qwiic 端子は 3.3V なので使わない。
5. `arduino/tray/tray.ino` を開いて書き込む。LED は起動中 INI、Mac に届かない時 NET、計量ユニットの異常で ERR を出す。

扉センサーのアドレスと電波の形式は、先に `arduino/door-sniff/door-sniff.ino` を書き込み、シリアルモニタ（115200bps）で扉を開け閉めして確かめる。

### R4 で Wi-Fi と Bluetooth が同時に動かない時

`config.h` を `USE_BLE 0` にして書き込み、Mac で受ける。

```sh
cd server
npm install @abandonware/noble
DOOR_SOURCE=mac DOOR_ADDRESS=aa:bb:cc:dd:ee:ff npm start
```

初回は macOS がターミナルの Bluetooth 利用を確認するので許可する。
