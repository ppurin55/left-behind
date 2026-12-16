# left-behind（忘れ物支援システム）

鍵・財布などを置くトレイの重さと玄関の開閉センサーで，外出時の持ち忘れをスマホに知らせ，物を取った・戻した時刻を記録する支援システム（ゼミ課題「支援システムの構築」）．

- ボード: Arduino UNO R4 WiFi
- サーバ: Mac 上の Node.js（Express＋WebSocket）
- 画面: スマホのブラウザ

仕様書などの資料は [docs/](docs/)，変更の経緯は [CHANGELOG.md](CHANGELOG.md) にあります．

```
arduino/tray/        … Arduino UNO R4 WiFi のスケッチ（重さ・扉センサー・送信・LED）
arduino/door-sniff/  … 扉センサーの電波を確かめる確認用スケッチ
arduino/door-test/   … U177 なしで扉センサー→スマホ通知を確かめるテスト（arduino/TESTS.md）
arduino/scale-test/  … 計量ユニット U177 だけを確かめるテスト（arduino/TESTS.md）
arduino/scale-web-test/ … U177 の重さの増減を Web 画面（/scale-test.html）で確かめるテスト（arduino/TESTS.md）
server/              … Mac の Node.js サーバ（判定・記録・画面の配信）
docs/                … 仕様書（実装仕様書は docs/impl-spec.md）
```

## Mac のサーバを動かす

Node.js 20 以降が必要（`node -v` で確認．無ければ https://nodejs.org から LTS を入れる）．

```sh
cd server
npm install
cp .env.example .env      # VAPID_SUBJECT を mailto:自分のアドレス に書き換える
npm start                 # 「サーバを起動しました（スマホはこちら）: https://192.168.x.x:3443/」と出る
```

警告はスマホに **Web Push** で届く（ページを閉じていても，画面が消えていても，家の外でも）．画面とデータは家のWi-Fiの中だけで，ルーターのポート開放はしない．外へ出るのは Mac から Apple・Google の通知サーバへ送る通知だけなので，Mac はインターネットにつながっている必要がある．

### HTTPS の準備（最初に1回）

Web Push は HTTPS のページでしか使えないので，mkcert で家の中用の証明書を作る．

```sh
brew install mkcert
mkcert -install
cd server && mkdir -p certs
mkcert -cert-file certs/cert.pem -key-file certs/key.pem 192.168.1.3 localhost   # MacのIP（ルーターで固定しておく）
open "$(mkcert -CAROOT)"    # rootCA.pem をスマホに送る（AirDrop など）
```

- iPhone: rootCA.pem を開いて「設定 → 一般 → VPNとデバイス管理」でプロファイルを入れ，「設定 → 一般 → 情報 → 証明書信頼設定」でオンにする．iOS 16.4 以降が必要．
- Android: 「設定 → セキュリティ → 暗号化と認証情報 → 証明書をインストール → CA証明書」．

certs が無い時は HTTP（3000番）だけで起動し，通知はページを開いている時だけになる．

### スマホの準備

スマホを家のWi-Fiにつなぎ，`https://MacのIP:3443/` を開く．

1. iPhone は共有ボタンから「ホーム画面に追加」し，以後はホーム画面のアイコンから開く（そうしないと通知が届かない）．
2. 「登録・設定」で家族を追加し，各自のスマホで「このスマホを○○さんのものにする」を押す（Wi-Fiのプライベートアドレスは「固定」か「オフ」に）．
3. 同じ画面の「スマホへの通知」で「通知を有効にする」を押して許可し，「テスト通知を送る」で届くか確かめる．
4. 「物の登録」で名前・持ち主・略号を入れて「登録する」を押し，15秒以内にトレイに置く．
5. 物ごとに「持ち出す時間帯」（例: 平日 7:00〜9:00）や，共用の物の「戻す時刻」を設定する．
6. ページを開いている時の警告音を鳴らすには，ホームで「通知を有効にする」を押す（開くたびに一度）．

R4 の `config.h` の `SERVER_PORT` は 3000 のまま（R4 は HTTP で送る）．

### 実機なしで試す

```sh
npm test                                         # 自動テスト
node tools/fake-tray.js --scenario interactive   # t 30=30g取る, r 30=戻す, d=扉が開く, q=終了
node tools/fake-tray.js --scenario leave-with-key
```

`--port` でサーバのポート，`--weight` で最初の重さを変えられる．

## Arduino に書き込む

1. Arduino IDE 2 で「Arduino UNO R4 Boards」を入れる．
2. ライブラリマネージャで ArduinoBLE，ArduinoHttpClient，ArduinoJson（7.x），ArduinoGraphics を入れる．
3. `arduino/tray/config.example.h` を `config.h` にコピーして，Wi-Fi，MacのIP，扉センサーのアドレスを書く．
4. 配線: U177 の Grove ケーブルを変換ケーブルで R4 のヘッダへ（赤→5V，黒→GND，黄→SDA，白→SCL）．Qwiic 端子は 3.3V なので使わない．
5. `arduino/tray/tray.ino` を開いて書き込む．LED は起動中 INI，Mac に届かない時 NET，計量ユニットの異常で ERR を出す．

扉センサーのアドレスと電波の形式は，先に `arduino/door-sniff/door-sniff.ino` を書き込み，シリアルモニタ（115200bps）で扉を開け閉めして確かめる．

### R4 で Wi-Fi と Bluetooth が同時に動かない時

`config.h` を `USE_BLE 0` にして書き込み，Mac で受ける．

```sh
cd server
npm install @abandonware/noble
DOOR_SOURCE=mac DOOR_ADDRESS=aa:bb:cc:dd:ee:ff npm start
```

初回は macOS がターミナルの Bluetooth 利用を確認するので許可する．
