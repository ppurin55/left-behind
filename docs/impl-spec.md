# 忘れ物支援システム 実装仕様書

2026-12-02 · @flan

## 0. この文書について

[仕様書（第2版）](https://claude.ai/artifact/MHzGr6pUzEPVxqCC1AVi1v)と[コード仕様書](https://claude.ai/artifact/3xwoXPquZpbiqe2NGEenuK)をもとに，**そのままコードを書き始められる粒度**まで決めたもの．コード仕様書が「何をするか」を決めているのに対し，この文書は「どのファイルに，どの名前・引数・戻り値で，どの手順で書くか」を決める．

- 値（誤差3g，30秒ごとのpingなど）と機能番号（F1〜F6）はコード仕様書と同じ．違う所は 0.1 にまとめた．
- 実機で決める所には **【実機で確認】** と書いた．確認したらこの文書を直してからコードを直す．
- 生成AIにコードを書かせる時は，該当する章と 2章・3章（共通の約束）を一緒に渡す．

### 0.1 コード仕様書から変えた・足した所

| 項目 | コード仕様書 | この文書 |
| --- | --- | --- |
| ルートフォルダ名 | `forgetful-tray/` | GitHubリポジトリ `left-behind/` の直下に `arduino/` `server/` を置く |
| モジュールのつなぎ方 | 決めていない | 各coreモジュールを `createXxx(deps)` という関数で作り，`db`・`clock`・`bus`・`settings` を引数で渡す（テストで差し替えるため）．モジュール同士は `core/bus.js`（EventEmitter）のイベントでつなぐ |
| 足したファイル | − | `core/bus.js`，`core/settings.js`，`core/timeUtil.js`，`public/home.js` `history.js` `settings.js`（画面ごとの処理．`app.js` は共通部分だけ） |
| U177の読み方 | ライブラリ，駄目ならレジスタ | ライブラリを使わず，I2Cレジスタを直接読む（依存を減らすため）．レジスタ表は4.3 |
| BLEの電波の読み方 | サービスデータを読む | 広告データ全体を取り出し，AD構造を自分で分解してサービスデータを探す（ArduinoBLEの版による違いを避けるため） |
| 曜日の並び | `1111100` が月〜金 | 同じ．1文字目が月曜．JSの `getDay()` からの変換式を3.3に書いた |
| 日をまたぐ時間帯 | 決めていない | `start > end` なら日をまたぐ（例: 22:00〜02:00）として扱う |
| エラーコード | 一部だけ | 全部を 7.6 の表にまとめた |
| テスト | 対象の一覧 | テストケースに番号を付けた（10章） |
| スマホへの通知 | Web Push（9.10） | `core/push.js` と `public/sw.js` の関数・送る中身・購読の保存の仕方を決めた（9.13，10.3）．画面はHTTPS（2.4） |

## 1. フォルダ構成と各ファイルの中身

```
left-behind/
├── README.md
├── docs/                         … 仕様書，この文書，AIとの対話履歴
├── arduino/
│   ├── tray/                     … 本番のスケッチ
│   │   ├── tray.ino
│   │   ├── config.example.h      … config.h の見本（GitHubに上げる）
│   │   ├── config.h              … 実際の値（.gitignore で除外）
│   │   ├── types.h               … 構造体と定数
│   │   ├── scale.h / scale.cpp
│   │   ├── door.h / door.cpp
│   │   ├── link.h / link.cpp
│   │   └── matrix.h / matrix.cpp
│   └── door-sniff/door-sniff.ino … 扉センサーの電波を16進で出すだけの確認用
├── server/
│   ├── package.json
│   ├── .env.example
│   ├── src/
│   │   ├── index.js
│   │   ├── config.js
│   │   ├── db.js
│   │   ├── schema.sql
│   │   ├── ws.js
│   │   ├── doorBle.js
│   │   ├── routes/device.js
│   │   ├── routes/api.js
│   │   └── core/
│   │       ├── bus.js  clock.js  timeUtil.js  settings.js
│   │       ├── weightTracker.js  matcher.js  registration.js
│   │       ├── doorParser.js  exit.js  presence.js
│   │       ├── checkouts.js  alerts.js
│   │       ├── deviceCommands.js  trayState.js
│   │       └── push.js           … Web Pushの購読と送信
│   ├── public/
│   │   ├── index.html  history.html  settings.html
│   │   ├── app.js  home.js  history.js  settings.js
│   │   ├── style.css
│   │   ├── sw.js                 … Service Worker（通知を出す．ルートに置く）
│   │   ├── manifest.webmanifest  … ホーム画面に追加するための情報
│   │   ├── icons/icon-192.png  icon-512.png
│   │   └── vendor/chart.umd.js   … Chart.js 4 を置く（CDNを使わない）
│   ├── tools/fake-tray.js
│   ├── certs/                    … mkcert で作る cert.pem・key.pem（.gitignore で除外）
│   ├── data/                     … smart-tray.db，vapid.json（.gitignore で除外）
│   └── test/                     … *.test.js
└── .gitignore                    … arduino/tray/config.h，server/data/，server/certs/，server/.env，node_modules/
```

| ファイル | 役割（1行） |
| --- | --- |
| `tray.ino` | `setup()` で各部品を初期化し，`loop()` で順に呼ぶだけ．判断はしない |
| `types.h` | `Reading`，`DoorState`，`Command` 構造体と，時間・しきい値の定数 |
| `scale.*` | U177のI2C読み取り，1秒分の記録，安定判定，ゼロ合わせ |
| `door.*` | BLEの受信，AD構造の分解，扉の開閉・電池・回数の解読 |
| `link.*` | Wi-Fiの接続維持，MacへのPOST，レスポンスの解釈 |
| `matrix.*` | LEDマトリクスに3文字を出す，点滅 |
| `index.js` | 設定を読み，DB・bus・各モジュールを作ってつなぎ，HTTPとWSを起動し，定期処理を回す |
| `config.js` | 環境変数を読んで定数にする |
| `db.js` | SQLiteを開き，`schema.sql` を流し，よく使う問い合わせを関数にする |
| `ws.js` | WebSocketの接続管理，`broadcast(type, data)` |
| `doorBle.js` | `DOOR_SOURCE=mac` の時だけ，MacのBLEで扉センサーを受ける |
| `routes/device.js` | `POST /api/device/report` |
| `routes/api.js` | 画面用のREST API |
| `core/bus.js` | モジュール間のイベント（EventEmitterを1つ作って渡す） |
| `core/clock.js` | 現在時刻．テストでは固定できる |
| `core/timeUtil.js` | JSTのISO文字列，`HH:MM` の比較，曜日の変換 |
| `core/settings.js` | settingsテーブルを数値として読む（キャッシュ付き） |
| `core/trayState.js` | 今トレイにある物の集合と，最後の報告・扉センサーの状態を持つ |
| `core/push.js` | VAPID鍵の読み込み，購読の保存と削除，警告を Web Push で送る |
| `public/sw.js` | push を受けて通知を出し，通知が押されたらページを開く |
| `public/manifest.webmanifest` | 名前・アイコン・`display: standalone`．iPhoneでホーム画面に追加するのに要る |
| その他のcore | コード仕様書5章と同じ |

## 2. 開発環境とバージョン

| 対象 | 内容 |
| --- | --- |
| Arduino IDE | 2.3 以降．ボードパッケージ「Arduino UNO R4 Boards」 |
| Arduinoライブラリ | WiFiS3（ボード付属），ArduinoBLE 1.3 以降，ArduinoHttpClient 0.6 以降，ArduinoJson 7.x，ArduinoGraphics 1.1 以降，Arduino_LED_Matrix（ボード付属），Wire（付属） |
| Node.js | 20 LTS．CommonJS（`require`） |
| npm パッケージ | `express@^4.19`，`ws@^8.17`，`better-sqlite3@^12`，`dotenv@^16`，`web-push@^3.6`（Web Push）．Macで扉を受ける時だけ `@abandonware/noble@^1.9`（使う時だけ手で入れる．14章） |
| テスト | `node --test`（node:test と node:assert/strict） |
| スマホ | iOS Safari 17 以降（Web Push は iOS 16.4 以降で，ホーム画面に追加したページだけ），Android Chrome 最新 |
| 証明書 | mkcert（`brew install mkcert`）．画面を HTTPS で出すため（2.4） |

### 2.1 server/package.json

```json
{
  "name": "left-behind-server",
  "version": "0.1.0",
  "private": true,
  "main": "src/index.js",
  "scripts": {
    "start": "node src/index.js",
    "dev": "NODE_ENV=development node --watch src/index.js",
    "test": "node --test test/",
    "fake": "node tools/fake-tray.js"
  },
  "dependencies": {
    "better-sqlite3": "^12.4.0",
    "dotenv": "^16.4.0",
    "express": "^4.19.0",
    "web-push": "^3.6.7",
    "ws": "^8.17.0"
  }
}
```

### 2.2 server/.env.example

```
PORT=3000               # HTTP．R4 の POST /api/device/report だけに使う
HTTPS_PORT=3443         # HTTPS．スマホの画面・API・WebSocket
CERT_PATH=./certs/cert.pem
KEY_PATH=./certs/key.pem
DB_PATH=./data/smart-tray.db
VAPID_SUBJECT=mailto:you@example.com   # 通知サーバに伝える連絡先（自分のアドレスに変える）
DOOR_SOURCE=r4          # r4 か mac
DOOR_ADDRESS=           # 扉センサーのMACアドレス（小文字，コロン区切り）
NODE_ENV=development    # production にすると /api/dev/* を無効にする
LOG_LEVEL=info          # debug にすると R4 の報告を毎回出す
```

### 2.3 arduino/tray/config.example.h

```cpp
#pragma once
#define WIFI_SSID      "your-ssid"
#define WIFI_PASS      "your-password"
#define SERVER_HOST    "192.168.1.10"   // MacのIP．ルーターで固定しておく
#define SERVER_PORT    3000
#define DEVICE_ID      "tray-01"
#define DOOR_ADDRESS   "b0:e9:fe:80:42:3a" // 扉センサー（小文字）．door-sniff で調べた値（2026-12-10）
#define USE_BLE        1                // 0 にすると扉を受けない（DOOR_SOURCE=mac の時）
#define SCALE_ADDR     0x26
```

### 2.4 HTTPS の証明書（mkcert）

Service Worker と Web Push は HTTPS のページでしか使えない．家の中だけで使うので，自分で作った証明書を使う．

1. Macで `mkcert -install`（Mac に自分用の認証局を作る）．
2. `cd server && mkdir -p certs && mkcert -cert-file certs/cert.pem -key-file certs/key.pem 192.168.1.3 localhost`（MacのIPは自分のものに変える．ルーターで固定しておく）．
3. `mkcert -CAROOT` で出るフォルダの `rootCA.pem` をスマホに送って入れる．iPhone は「設定 → 一般 → VPNとデバイス管理」でプロファイルを入れ，「設定 → 一般 → 情報 → 証明書信頼設定」でオンにする．Android は「設定 → セキュリティ → 証明書をインストール」．
4. スマホで `https://192.168.1.3:3443/` を開く．iPhone は共有ボタンから「ホーム画面に追加」し，ホーム画面のアイコンから開いて設定画面の「通知を有効にする」を押す．

証明書が無い時，サーバは HTTP の 3000番だけで起動し，ログに「certs が無いので Web Push は使えません」と出す（画面は今までどおり使える）．

## 3. 共通の約束

### 3.1 単位と形式

| もの | 形式 |
| --- | --- |
| 重さ | g，小数1桁に丸めて保存・送信（`Math.round(x*10)/10`） |
| 時刻（保存・送信） | JSTのISO 8601，秒まで．例 `2026-12-10T07:42:05+09:00` |
| 時刻（設定） | `HH:MM`（24時間，0埋め） |
| 日付 | `YYYY-MM-DD`（JST） |
| 曜日 | 7文字の `0/1`．1文字目が月曜，7文字目が日曜 |
| MACアドレス | 小文字，2桁0埋め，コロン区切り `0a:1b:2c:3d:4e:5f` |
| ID | SQLiteの INTEGER PRIMARY KEY |
| 配列の列 | JSON文字列で保存（例 `item_ids = "[3,5]"`） |

### 3.2 timeUtil.js

```js
// すべて純粋関数．Date を受け取り，JST(+9h)で考える．
iso(date)            // → '2026-12-10T07:42:05+09:00'
dateStr(date)        // → '2026-12-10'
hhmm(date)           // → '07:42'
minutesOf('07:42')   // → 462
weekdayIndex(date)   // → 0(月)〜6(日)． (jstDate.getUTCDay() + 6) % 7
inWindow(date, { days, start, end })
// days[weekdayIndex] が '1' で，かつ
//   start <= end なら start <= 今 < end
//   start >  end なら 今 >= start または 今 < end（日をまたぐ．曜日は start 側の日で判定）
addSeconds(date, s)  // → 新しい Date
```

JSTへの変換は `new Date(date.getTime() + 9*3600*1000)` を作って `getUTC*()` で読む（Macのタイムゾーン設定に頼らない）．

### 3.3 clock.js

```js
let fixed = null;
module.exports = {
  now: () => (fixed ? new Date(fixed) : new Date()),
  set: (d) => { fixed = new Date(d).getTime(); },     // テスト用
  advance: (sec) => { fixed += sec * 1000; },          // テスト用
  reset: () => { fixed = null; },
};
```

`Date.now()` と `new Date()` を core の中で直接呼ばない．

### 3.4 bus.js のイベント

`const bus = new EventEmitter()` を1つだけ作り，全モジュールに渡す．

| イベント | 中身 | 出す | 受ける |
| --- | --- | --- | --- |
| `report` | R4の報告（4.6のJSON）＋ `received_at` | routes/device | weightTracker，registration，trayState，exit（扉） |
| `weight.settled` | `{ weight_g, delta_g, ts }` | weightTracker | registration（登録中），matcher（それ以外） |
| `tray.event` | tray_eventsの行 | matcher | checkouts，exit，alerts |
| `door.reading` | `{ source, open, open_count, battery, seen_ms, raw, ts }` | routes/device，doorBle | exit，trayState |
| `door.event` | door_eventsの行 | exit | presence，checkouts |
| `presence.changed` | `{ member_id, state, ts, door_event_id }` | presence | exit |
| `alert.changed` | alertsの行 | alerts | deviceCommands（表示の再計算） |

ws.js への送信は，各モジュールが `ws.broadcast()` を直接呼ぶのではなく，`index.js` で bus のイベントを WS のメッセージに変換する（8章）．

### 3.5 モジュールの作り方（共通の形）

```js
// core/xxx.js
function createXxx({ db, clock, bus, settings, alerts, log }) {
  // 内部の状態はこの中の変数に持つ
  function handleSomething(arg) { ... }
  bus.on('some.event', handleSomething);
  return { handleSomething, tick, _state };   // _state はテストで中を見る用
}
module.exports = { createXxx };
```

- `log` は `console` 互換（`info/warn/error/debug`）．
- 例外はモジュールの中で投げてよい．bus のハンドラは index.js で `try/catch` して `log.error` する（サーバを止めない）．

## 4. Arduino側

### 4.1 types.h

```cpp
#pragma once
#include <Arduino.h>

// 時間（ms）
const unsigned long SCALE_INTERVAL_MS   = 100;   // 重さを読む間隔
const unsigned long HEARTBEAT_MS        = 2000;  // 変化がなくても送る間隔
const unsigned long HTTP_TIMEOUT_MS     = 2000;
const unsigned long NET_LOST_MS         = 5000;  // これだけ届かなければ NET 表示
const unsigned long WIFI_RETRY_MS       = 10000;
const unsigned long BLINK_MS            = 500;

// 重さ
const int   SCALE_WINDOW   = 10;      // 直近1秒 = 10回
const float STABLE_RANGE_G = 1.0;     // 最大-最小がこれ以内なら安定
const float SEND_DELTA_G   = 1.0;     // 安定値がこれだけ変わったらすぐ送る
const float WEIGHT_MIN_G   = -50.0;
const float WEIGHT_MAX_G   = 6000.0;

struct Reading {          // 送る重さ
  float weight_g;         // 安定なら安定値，不安定なら最新値
  bool  stable;
  bool  valid;            // 読み取り失敗なら false
};

struct DoorState {
  bool     seen;          // 一度でも受信したか
  bool     open;
  bool     stuck;         // 開いたまま一定時間（バイト3の状態が2）
  uint8_t  battery;       // %
  uint32_t openCount;     // R4が数えた「閉→開」の回数（電波に回数は無い）
  unsigned long lastSeenMs;
  char     raw[64];       // サービスデータの16進文字列
};

struct Command {          // Macからの指示
  char matrix[4];         // 最大3文字＋終端
  bool blink;
  bool tare;
};
```

### 4.2 tray.ino

UNO R4 WiFi は Wi-Fi と BLE を同時に使えず，一度 Wi-Fi を使うと無線モジュール（ESP32）を再起動するまで `BLE.begin()` が失敗する（2026-12-11 に実機で確認）．そのため `USE_BLE 1` の時は，ふだんは BLE で扉を待ち，送る時だけ Wi-Fi につなぎ，送ったら `AT+RESET` で ESP32 を再起動して BLE に戻る（約10秒．その間は扉の電波を受けられない）．

| 送る時 | タイミング |
| --- | --- |
| 扉が開いた時，初めて扉の電波を受けた時 | すぐ |
| 物を置いた時（安定値が `SEND_DELTA_G` 以上増えた） | すぐ |
| 物を取った時（安定値が `SEND_DELTA_G` 以上減った） | 扉が開くまで最大15秒（`TAKE_HOLD_MS`）待ち，開かなければ送る．取ってすぐ扉を開けた時に「開」を受け損ねないため |
| LED に警告を出している間 | 30秒（`LED_REFRESH_MS`）ごと |
| それ以外 | 10分（`CHECKIN_MS`）ごと．Mac の `tray_offline_s`（1800秒）はこれより長くする |

1回の Wi-Fi 接続で2回送り，1回目は重さだけ，2回目に扉を付ける（取った物を確定させてから扉を判定させるため）．送る前に毎回約1秒測り直す．ただし扉が開いた時は，待っている間に測ってあった安定値を使って測り直しを省き，重さが前に送った値と変わっていなければ1回だけ送る（2026-12-22）．送り終えたら，BLE に戻るのを待たずに LED を変える．扉を付けた回が届かなかった時は，扉を10秒後に送り直す．Wi-Fi に15秒つながらない時や送信に失敗した時は，NET を出して10秒後に送り直す．ESP32 の再起動につられて R4 も再起動した時に送り直しを繰り返さないよう，EEPROM に印を残す．`USE_BLE 0`（扉を Mac で受ける）の時は，Wi-Fi につなぎっぱなしで2秒ごとに送る．

```cpp
#include <WiFiS3.h>
#include <ArduinoBLE.h>
#include <EEPROM.h>
#include "config.h"
#include "types.h"
#include "scale.h"
#include "door.h"
#include "link.h"
#include "matrix.h"

Reading   reading = {NAN, false, false};
DoorState door = {};
Command   cmd = {"", false, false};
unsigned long lastScaleMs = 0, lastSendMs = 0, lastOkMs = 0;
float    lastSentStable = NAN;
bool     doorPending = false;
uint32_t seq = 0;

#if USE_BLE
const unsigned long TAKE_HOLD_MS    = 15000;   // 物を取ってから、扉が開かなければ送るまでの時間
const unsigned long LED_REFRESH_MS  = 30000;   // LED に警告を出している間、Mac の表示が変わったかを聞きに行く間隔
const unsigned long CHECKIN_MS      = 600000;  // 何も無くても送る間隔（10分）．Mac の tray_offline_s はこれより長くする
const unsigned long WIFI_CONNECT_MS = 15000;
const unsigned long ESP_BOOT_MS     = 3000;
const int           SENDS_PER_WIFI  = 2;       // Mac は安定した重さが2回続くと確定する

// ESP32 の再起動につられて R4 も再起動した時に、Mac へ送り直してまた再起動…を繰り返さないための印
const int     EE_MAGIC = 0, EE_RESTARTING = 1;
const uint8_t MAGIC = 0xA5;

bool bleOn = false, lastSendOk = false, takeWaiting = false;
unsigned long takeAtMs = 0, nextTryMs = 0;

extern ModemClass modem;

bool hasIp() { return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0); }

// ESP32 を再起動して Wi-Fi を止める（BLE を使えるようにする）
void restartEsp() {
  EEPROM.write(EE_RESTARTING, 1);
  std::string res = "";
  modem.write_nowait(std::string(PROMPT(_RESET)), res, CMD(_RESET));   // AT+RESET．返事を待たずに再起動する
  unsigned long t0 = millis();
  while (millis() - t0 < ESP_BOOT_MS) { matrixTick(millis()); delay(20); }
  while (Serial2.available()) Serial2.read();   // 再起動中に ESP32 が出した文字を捨てる
  while (Serial.available()) Serial.read();     // ESP32 の起動メッセージは R4 の Serial にも流れ込む
}

// BLE.begin() とスキャン開始．失敗したら ESP32 を再起動してやり直す（最大3回）
void startBle() {
  for (int i = 0; i < 3; i++) {
    if (doorBegin(DOOR_ADDRESS)) { bleOn = true; EEPROM.write(EE_RESTARTING, 0); Serial.println("BLE: listening"); return; }
    restartEsp();
  }
  Serial.println("BLE: gave up");
}

// 送る直前に重さを測り直す．Wi-Fi につないでいる間（数秒）は重さを読んでいないので，1回だけ読むと
// 「直近1秒の値が足りない」ため必ず「不安定」になり，Mac が重さを確定できず登録できなかった（2026-12-16 実機で発覚）．
// SCALE_WINDOW 回（約1秒）続けて読んでから，安定かどうかを判定する．
Reading freshReading() {
  for (int i = 0; i < SCALE_WINDOW; i++) {
    scaleSample();
    matrixTick(millis());
    delay(SCALE_INTERVAL_MS);
  }
  return scaleCurrent();
}

// 扉の情報を付けずに送る時に使う（weight だけ先に確定させる）
const DoorState noDoor = {};

// BLE を止めて Wi-Fi で Mac へ送り、ESP32 を再起動して BLE に戻る
void sendViaWifi() {
  // 扉が開いた時は、待っている間に測ってあった安定値をそのまま使い、測り直しの約1秒×2回を省く。
  // 重さが前に送った値と同じなら、確定させる物が無いので1回で送る。
  bool quick = doorPending && reading.valid && reading.stable;
  bool same = !isnan(lastSentStable) && fabs(reading.weight_g - lastSentStable) < SEND_DELTA_G;
  const int sends = quick && same ? 1 : SENDS_PER_WIFI;

  if (bleOn) { BLE.stopScan(); BLE.end(); bleOn = false; }
  unsigned long t0 = millis();
  lastSendMs = t0;
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (!hasIp() && millis() - t0 < WIFI_CONNECT_MS) { matrixTick(millis()); delay(100); }
  Serial.print("WiFi "); Serial.print(millis() - t0); Serial.println(" ms");
  bool ok = false, doorSent = false;
  if (hasIp()) {
    for (int i = 0; i < sends; i++) {
      if (!quick) {
        Reading r = freshReading();   // 2回とも安定なら Mac が重さを確定する
        if (r.valid) reading = r;
      }
      Serial.print("weight "); Serial.print(reading.weight_g, 1); Serial.println(reading.stable ? " g stable" : " g unstable");
      // 扉は最後の回に付ける（取った物が確定してから扉を判定させるため）
      bool last = i == sends - 1;
      if (linkSend(++seq, millis(), reading, last ? door : noDoor, cmd)) {
        ok = true;
        if (last) doorSent = true;
        if (reading.stable) lastSentStable = reading.weight_g;
        if (cmd.tare) { scaleTare(); cmd.tare = false; lastSentStable = NAN; quick = false; }   // 測っておいた値はもう使えない
      }
    }
  }
  lastSendOk = ok;
  Serial.print(ok ? "sent to Mac " : "send failed "); Serial.print(millis() - t0); Serial.println(" ms");
  if (ok) {
    lastOkMs = millis(); takeWaiting = false;
    matrixShow(cmd.matrix, cmd.blink);   // BLE に戻るのを待たずに LED を変える
  }
  if (doorSent) doorPending = false;
  if (!ok || doorPending) nextTryMs = millis() + 10000;   // 扉だけ届かなかった時も送り直す
  restartEsp();
  startBle();
}
#endif

void setup() {
  Serial.begin(115200);
  matrixBegin();
  matrixShow("INI", false);
  while (!scaleBegin()) {          // 計量ユニットがつながるまで待つ
    matrixShow("ERR", true);
    for (int i = 0; i < 10; i++) { matrixTick(millis()); delay(100); }
  }
#if USE_BLE
  bool resumed = EEPROM.read(EE_MAGIC) == MAGIC && EEPROM.read(EE_RESTARTING) == 1;
  EEPROM.write(EE_MAGIC, MAGIC);
  matrixShow("", false);
  if (resumed) { lastSendOk = true; startBle(); }   // ESP32 の再起動につられて R4 も再起動した
  else sendViaWifi();                                 // 最初に一度 Mac へ送ってから BLE で待つ
#else
  linkBegin();
  matrixShow("", false);
  lastOkMs = millis();
#endif
}

void loop() {
  unsigned long now = millis();

  if (now - lastScaleMs >= SCALE_INTERVAL_MS) {
    lastScaleMs = now;
    scaleSample();
    reading = scaleCurrent();
  }

  bool bigChange = reading.valid && reading.stable &&
                   (isnan(lastSentStable) || fabs(reading.weight_g - lastSentStable) >= SEND_DELTA_G);

#if USE_BLE
  static bool lastSeen = false;
  if (doorPoll(door)) doorPending = true;            // 閉→開 になった
  if (door.seen && !lastSeen) doorPending = true;    // 初めて電波を受けた．Mac に今の回数を覚えてもらう
  lastSeen = door.seen;

  bool put = bigChange && (isnan(lastSentStable) || reading.weight_g > lastSentStable);
  if (bigChange && !put && !takeWaiting) { takeWaiting = true; takeAtMs = now; }   // 取った．扉が開くまで少し待つ
  if (!bigChange) takeWaiting = false;                                             // 元の重さに戻った

  bool due = doorPending || put ||
             (takeWaiting && now - takeAtMs >= TAKE_HOLD_MS) ||
             (cmd.matrix[0] && now - lastSendMs >= LED_REFRESH_MS) ||
             now - lastSendMs >= CHECKIN_MS;
  if (due && (long)(now - nextTryMs) >= 0) sendViaWifi();

  if (!lastSendOk)          matrixShow("NET", false);
  else if (!reading.valid)  matrixShow("ERR", true);
  else                      matrixShow(cmd.matrix, cmd.blink);
#else
  if (doorPending || bigChange || now - lastSendMs >= HEARTBEAT_MS) {
    lastSendMs = now;
    if (linkSend(++seq, now, reading, door, cmd)) {
      lastOkMs = millis();
      doorPending = false;                  // 届くまで毎回送る
      if (reading.stable) lastSentStable = reading.weight_g;
      if (cmd.tare) { scaleTare(); cmd.tare = false; lastSentStable = NAN; }
    }
  }

  linkMaintain(now);
  if (millis() - lastOkMs > NET_LOST_MS) matrixShow("NET", false);
  else if (!reading.valid)               matrixShow("ERR", true);
  else                                   matrixShow(cmd.matrix, cmd.blink);
#endif
  matrixTick(millis());
}
```

`delay()` は `setup()` と，Wi-Fi への切り替え・ESP32 の再起動を待つ間だけで使う（待つ間も `matrixTick()` で LED の点滅を続ける）．

### 4.3 scale.h / scale.cpp（U177）

```cpp
bool    scaleBegin();          // Wire.begin()，0x26 に応答があれば true
void    scaleSample();         // 1回読む．範囲外・失敗はバッファに入れない
Reading scaleCurrent();        // 直近10回から安定判定した結果
bool    scaleTare();           // ゼロ合わせ
float   scaleReadRaw();        // 内部用：レジスタ 0x10 を float で読む
```

**U177（Unit Mini Scales）のレジスタ**【実機で確認】M5Stackの公開資料による仮の表．

| レジスタ | 長さ | 内容 | 使い方 |
| --- | --- | --- | --- |
| 0x00 | 4 | 生のADC値（int32） | 使わない（確認用） |
| 0x10 | 4 | 重さ g（float，リトルエンディアン） | `scaleReadRaw()` で読む |
| 0x20 | 1 | 本体ボタン | 使わない |
| 0x30 | 3 | 本体RGB LED | 使わない（起動時に消す） |
| 0x50 | 1 | 1を書くとゼロ合わせ（オフセット設定） | `scaleTare()` |
| 0x80〜0x82 | 1 | フィルタ設定 | 初期値のまま |

読み方：

```cpp
float scaleReadRaw() {
  Wire.beginTransmission(SCALE_ADDR);
  Wire.write(0x10);
  if (Wire.endTransmission(false) != 0) return NAN;
  if (Wire.requestFrom(SCALE_ADDR, 4) != 4) return NAN;
  uint8_t b[4]; for (int i = 0; i < 4; i++) b[i] = Wire.read();
  float v; memcpy(&v, b, 4); return v;
}
```

`scaleCurrent()` の手順：

1. バッファが10個そろっていなければ `{最新値, stable=false}`．
2. 最大−最小 ≤ `STABLE_RANGE_G` なら `stable=true`，`weight_g = 平均`．
3. そうでなければ `stable=false`，`weight_g = 最新値`．
4. 直近1秒に有効な値が1つも無ければ `valid=false`．

校正はユニットの出荷時の値を使う．ずれる時は，まず既知の重さ（例: 500mlのペットボトル）を載せて誤差を記録し，サーバ側の設定 `scale_factor`（初期値1.0）で掛けて直す（R4は直さない）．

### 4.4 door.h / door.cpp

```cpp
void doorBegin(const char* address);   // BLE.begin()，BLE.scanForAddress(address, true)
bool doorPoll(DoorState& s);           // 受信を処理．新しい開扉なら true
bool doorDecode(const uint8_t* sd, int len, DoorState& s); // サービスデータ → s．機種違いは false
int  findServiceData(const uint8_t* adv, int len, uint16_t uuid, const uint8_t** out); // AD構造から探す
```

`doorPoll()` の手順：

1. `BLEDevice p = BLE.available();` が無効なら false．
2. `uint8_t adv[62]; int n = p.advertisementData(adv, sizeof adv);`（スキャン応答が別で来る場合もあるので，来たもの全部を見る）
3. `findServiceData(adv, n, 0xFD3D, &sd)` で，AD type `0x16` かつ先頭2バイトが `3D FD` のものを探し，その後ろをサービスデータとする．
4. `doorDecode()` で解読．前回 `open=false` → 今回 `open=true` なら true を返す（同じ電波が約0.1秒おきに何度も届くので，状態が変わった時だけ数える）．Wi-Fi で送っている間に閉まった「閉」は受けられないので，BLE に戻って最初の電波が「開」で，前の受信から10秒より長くたっていれば，また開いたとみなして true を返す（状態が2「開いたまま」の時は除く）．
5. `lastSeenMs = millis()`，`raw` に16進で入れる．
6. 電波に開閉の回数は無いので，R4が「閉→開」の回数を `openCount` に数える．
7. 5分ごとに `BLE.stopScan(); BLE.scanForAddress(...)` でスキャンをやり直す（止まってしまう対策【実機で確認】）．

`doorDecode()` の表はコード仕様書4章と同じ（バイト0の下位7ビット=0x64，バイト2の下位7ビット=電池，バイト3の第1〜2ビット=開閉）．2026-12-10 に `door-sniff` の実機ログで確かめた．結果は `docs/door-sensor-notes.md`．

### 4.5 link.h / link.cpp

```cpp
void linkBegin();                                // WiFi.begin()．つながるまで NET を出して待つ（最大30秒，その後は loop で再試行）．USE_BLE 0 の時だけ使う
void linkMaintain(unsigned long now);            // WiFi.status() != WL_CONNECTED なら 10秒ごとに WiFi.begin()
bool linkSend(uint32_t seq, unsigned long uptime, const Reading& r, const DoorState& d, Command& out);
```

`linkSend()` の手順：

1. ArduinoJson の `JsonDocument` で 4.6 のJSONを作る．`r.valid=false` の時は `weight_g` を付けず `"stable": false`．`d.seen=false` か `USE_BLE=0` なら `door` を付けない．`seen_ms = millis() - d.lastSeenMs`．
2. `WiFiClient wc; HttpClient http(wc, SERVER_HOST, SERVER_PORT); http.setHttpResponseTimeout(HTTP_TIMEOUT_MS);`
3. `http.post("/api/device/report", "application/json", body);`
4. ステータスが200でなければ false．
5. 本文を `deserializeJson` し，`matrix`（3文字に切る，英大文字と数字と `?` 以外は捨てる），`blink`，`tare` を `out` に入れて true．

### 4.6 送るJSONと返ってくるJSON

```json
{ "device": "tray-01", "seq": 1532, "uptime_ms": 3600123,
  "weight_g": 412.6, "stable": true,
  "door": { "open": true, "open_count": 238, "battery": 95, "seen_ms": 400,
            "raw": "640095020000000000" } }
```

```json
{ "matrix": "WAL", "blink": true, "tare": false }
```

### 4.7 matrix.h / matrix.cpp

```cpp
void matrixBegin();                          // ArduinoLEDMatrix の begin()
void matrixShow(const char* text, bool blink); // 前回と同じなら何もしない
void matrixTick(unsigned long now);          // 点滅中は 500ms ごとに点灯/消灯
```

描画は ArduinoGraphics の `Font_4x6` を使う（4ドット×3文字＝12列でちょうど収まる）．

```cpp
matrix.beginDraw();
matrix.clear();
matrix.stroke(0xFFFFFFFF);
matrix.textFont(Font_4x6);
matrix.beginText(0, 1, 0xFFFFFF);
matrix.print(text);
matrix.endText();
matrix.endDraw();
```

消す時は `matrix.clear()` だけ呼ぶ．

### 4.8 door-sniff.ino（確認用）

`BLE.scan(true)` で周りの全部を受け，ローカル名またはサービスデータ `0xFD3D` を持つものだけ，`アドレス, RSSI, 広告データの16進` を1行ずつシリアルに出す．扉を開け閉めしながら見て，アドレスと変わるバイトを記録する．結果は `docs/door-sensor-notes.md` に書く．

## 5. サーバの起動と全体のつなぎ方（index.js）

```js
require('dotenv').config();
const config   = require('./config');
const clock    = require('./core/clock');
const bus      = new (require('events'))();
const db       = require('./db').open(config.DB_PATH);       // schema.sql を流す
const settings = require('./core/settings').createSettings({ db });
const log      = require('./log')(config.LOG_LEVEL);          // console をラップするだけ

const deps = { db, clock, bus, settings, log };
const alerts        = createAlerts(deps);
const trayState     = createTrayState({ ...deps });
const weightTracker = createWeightTracker({ ...deps, trayState });
const registration  = createRegistration({ ...deps, trayState });
const matcher       = createMatcher({ ...deps, trayState, registration });
const presence      = createPresence({ ...deps, exec: execFileAsync });
const exit          = createExit({ ...deps, alerts, trayState, presence });
const checkouts     = createCheckouts({ ...deps, alerts, presence });
const deviceCmds    = createDeviceCommands({ ...deps, alerts, registration, checkouts, trayState });
const push          = createPush({ ...deps, webpush: require('web-push'), vapidPath: path.join(dataDir, 'vapid.json'), subject: config.VAPID_SUBJECT });

const app = express();
app.use(express.json({ limit: '32kb' }));
app.use('/api/device', require('./routes/device')({ bus, deviceCmds, clock }));
app.use('/api',        require('./routes/api')({ ...全部 }));
app.use(express.static(path.join(__dirname, '../public')));

const server = http.createServer(app);                       // R4 用（3000）
const secure = haveCerts() ? https.createServer({ cert, key }, app) : null;  // 画面用（3443）
const ws = require('./ws').attach(secure || server, { path: '/ws', snapshot: () => api.buildState() });
wireBusToWs(bus, ws);                 // 8章の対応表どおりに変換
wireBusToPush(bus, push);             // alert.new / alert.remind / alert.cleared → push（9.13）

if (config.DOOR_SOURCE === 'mac') require('./doorBle').start({ bus, clock, address: config.DOOR_ADDRESS, log });

setInterval(() => safe(() => { const now = clock.now();
  checkouts.tick(now); alerts.tick(now); exit.tick(now);
  trayState.tick(now); registration.tick(now); }), 1000);   // 1秒ごと．各tickの中で間隔を管理
presence.start();                     // ping_interval_s ごとに自分で回る

server.listen(config.PORT, '0.0.0.0');
secure?.listen(config.HTTPS_PORT, '0.0.0.0');
```

- HTTP の 3000番でも画面は出すが，スマホには HTTPS の 3443番を案内する（HTTP では通知を有効にできない）．

- 定期処理は1秒ごとに全部の `tick` を呼び，30秒ごとの処理は各モジュールが前回の時刻を覚えて間引く．
- 起動時，trayState は「最後の tray_events から今トレイにある物」を復元し，weightTracker は最初の安定値を前回値として受け入れる（差分を作らない）．
- `SIGINT` で `db.close()` してから終了する．

## 6. データベース（schema.sql）

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS phones (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  mac TEXT NOT NULL UNIQUE, last_ip TEXT, label TEXT,
  last_seen_at TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 3),
  weight_g REAL NOT NULL,
  owner_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,  -- NULL = 共用
  return_by TEXT,                       -- 'HH:MM'，共用の物だけ
  on_tray INTEGER NOT NULL DEFAULT 1,   -- 今トレイにあるか（trayStateと同期）
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS carry_windows (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  days TEXT NOT NULL CHECK (length(days) = 7),
  start TEXT NOT NULL, end TEXT NOT NULL);

-- 時刻の通知（schedules，schedule_results）は 2026-12-03 に削除した．古い DB では起動時に DROP TABLE IF EXISTS で消す

CREATE TABLE IF NOT EXISTS tray_events (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('take','return','unknown','register','tare')),
  item_ids TEXT NOT NULL DEFAULT '[]',
  delta_g REAL NOT NULL, weight_g REAL NOT NULL, error_g REAL,
  member_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_tray_events_ts ON tray_events(ts);

CREATE TABLE IF NOT EXISTS door_events (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('r4','mac','dev')),
  open_count INTEGER, battery INTEGER,
  result TEXT CHECK (result IN ('notified','no_target','arrival','outside_window')));
CREATE INDEX IF NOT EXISTS idx_door_events_ts ON door_events(ts);

CREATE TABLE IF NOT EXISTS presence_log (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('home','away')),
  door_event_id INTEGER REFERENCES door_events(id));

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('exit','checkout_who','checkout_overdue','door_sensor','tray_offline')),
  member_id INTEGER,                     -- NULL = 全員宛て
  item_ids TEXT NOT NULL DEFAULT '[]',
  door_event_id INTEGER, ref_id INTEGER, -- ref_id: checkouts.id など
  message TEXT NOT NULL,
  sound INTEGER NOT NULL DEFAULT 1,      -- 音を出す種類か
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','acked','cleared')),
  cleared_at TEXT, cleared_reason TEXT,
  remind_count INTEGER NOT NULL DEFAULT 0, last_remind_at TEXT);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);

CREATE TABLE IF NOT EXISTS checkouts (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  taken_event_id INTEGER REFERENCES tray_events(id),
  member_id INTEGER REFERENCES members(id),
  state TEXT NOT NULL CHECK (state IN ('waiting','asking_all','unknown','assigned','returned')),
  taken_at TEXT NOT NULL, assigned_at TEXT, returned_at TEXT, overdue_alerted INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY,
  member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL, last_ok_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_push_member ON push_subscriptions(member_id);
```

**設定値の初期値**（`db.js` が `INSERT OR IGNORE` で入れる）：コード仕様書6章の表に，`scale_factor = 1.0` を足す（`push_ttl_s = 600` はコード仕様書の表にある）．

### 6.1 db.js が出す関数

| 関数 | 中身 |
| --- | --- |
| `open(path)` | DBを開き，`schema.sql` と設定の初期値を流して `db` を返す |
| `db.raw` | better-sqlite3 のインスタンス（自由な問い合わせ用） |
| `db.tx(fn)` | `raw.transaction(fn)()` |
| `db.items.active()` | active=1 の物を，carry_windows を付けて返す |
| `db.items.get(id)`，`insert(row)`，`update(id, patch)`，`setOnTray(ids, bool)` | |
| `db.members.all()`，`insert(name)`，`update`，`remove` | |
| `db.phones.byMac(mac)`，`byMember(id)`，`upsert(row)`，`touch(id, ip, ts)` | |
| `db.trayEvents.insert(row)`，`since(ts)`，`range(from, to, itemId)` | |
| `db.doorEvents.insert(row)`，`setResult(id, r)`，`latest()` | |
| `db.alerts.insert(row)`，`active()`，`update(id, patch)` | |
| `db.settings.all()`，`set(key, value)` | |
| `db.push.upsert({ member_id, endpoint, p256dh, auth, user_agent })`，`forMember(id)`，`all()`，`removeEndpoint(endpoint)`，`ok(id, ts)`，`fail(id)` | endpoint が同じなら member_id と鍵を書き換える |

戻り値の JSON 列（`item_ids`，`days` 以外）は db.js で `JSON.parse` してから返す．

## 7. HTTP API の詳細

コード仕様書7章の一覧はそのまま．ここでは入力の検査と返り値の形を決める．

### 7.1 POST /api/device/report（routes/device.js）

1. 検査：`device` が文字列，`seq` が整数，`weight_g` は数（無くてもよい），`stable` が真偽．違えば400．
2. `weight_g` に `settings.scale_factor` を掛ける．−50〜6000g の外なら `weight_g` を消す．
3. `bus.emit('report', { ...body, received_at: clock.now() })`
4. `door` があれば `bus.emit('door.reading', { source: 'r4', ...door, ts })`．`raw` があれば `doorParser.checkReport(door)`．
5. `res.json(deviceCmds.forTray(clock.now()))`．`tare` を返したら次からは返さない．

報告の処理（bus のハンドラ）は同期で終わらせ，レスポンスまで 50ms 以内にする．

### 7.2 入力の検査ルール

| 項目 | ルール |
| --- | --- |
| 物の名前・家族の名前 | 1〜20文字，前後の空白を取る |
| code | `/^[A-Z0-9]{1,3}$/`（小文字は大文字にしてから検査） |
| days | `/^[01]{7}$/` かつ1文字以上 '1' |
| start / end / time / return_by | `/^([01]\d|2[0-3]):[0-5]\d$/` |
| tolerance_min | 整数 5〜180 |
| owner_member_id / member_id | 存在する members.id か null |
| 設定値（PATCH /api/settings） | コード仕様書6章のキーだけ．数値は0以上 |

### 7.3 GET /api/state の形

```json
{
  "now": "2026-12-10T07:42:05+09:00",
  "me": { "member_id": 1, "phone_id": 2 },
  "tray": { "online": true, "weight_g": 412.6, "last_report_at": "...", "items_on_tray": [3, 5] },
  "door_sensor": { "online": true, "battery": 95, "last_seen": "...", "source": "r4" },
  "items": [ { "id": 3, "name": "財布", "code": "WAL", "weight_g": 85.2, "owner_member_id": 1,
               "on_tray": true, "carry_windows": [ { "days": "1111100", "start": "07:00", "end": "09:00" } ],
               "return_by": null } ],
  "members": [ { "id": 1, "name": "flan", "presence": "home", "phones": [ { "id": 2, "label": "iPhone" } ] } ],
  "checkouts": [ { "id": 4, "item_id": 9, "state": "assigned", "member_id": 2, "taken_at": "..." } ],
  "alerts": [ { "id": 12, "kind": "exit", "member_id": 1, "item_ids": [3], "message": "財布がトレイに残っています", "status": "active", "ts": "..." } ],
  "registration": { "active": false }
}
```

### 7.4 GET /api/me と端末の見分け方

- 接続元IPは `req.socket.remoteAddress` から `::ffff:` を取ったもの．
- `phones.last_ip` が一致するものを探す．無ければ `arp -n <ip>` でMACを引いて `phones.mac` を探し，見つかれば `last_ip` を更新する．
- どちらも無ければ `{ member_id: null, phone_id: null }`．

### 7.5 GET /api/history

`from`・`to` は `YYYY-MM-DD`（省略時は今日から7日前〜今日）．返り値：

```json
{ "tray_events": [...], "door_events": [...], "presence_log": [...],
  "missed_exits": [ { "ts": "...", "member_id": 1, "item_ids": [3] } ] }
```

`missed_exits` は `cleared_reason = 'left_with_item_missing'` の alerts．

### 7.6 エラーコード一覧

| HTTP | error | message（画面に出す文） | 出る所 |
| --- | --- | --- | --- |
| 400 | `bad_request` | 入力が正しくありません（＋項目名） | すべて |
| 404 | `not_found` | 見つかりません | :id 付きのすべて |
| 409 | `busy` | ほかの物を登録中です | POST /api/items/register |
| 409 | `tray_offline` | トレイと通信できません | register，tare |
| 409 | `not_empty` | トレイの物をすべて下ろしてください | POST /api/tare |
| 409 | `mac_not_found` | このスマホを見分けられません．Wi-Fiのプライベートアドレスを「固定」か「オフ」にしてください | POST /api/phones/register |
| 409 | `mac_taken` | このスマホはほかの家族で登録されています | 同上（`force: true` で上書き） |
| 409 | `already_cleared` | この警告はもう消えています | alerts の ack / not-leaving |
| 409 | `name_taken` | 同じ名前の家族がいます | POST /api/members |
| 400 | `bad_subscription` | 通知の登録に失敗しました．もう一度押してください | POST /api/push/subscribe |
| 409 | `push_unavailable` | このサーバでは通知を使えません（HTTPSの準備を確認してください） | /api/push/*（証明書や VAPID 鍵が無い時） |
| 500 | `internal` | サーバでエラーが起きました | すべて |

## 8. WebSocket

コード仕様書8章の type 一覧と同じ．bus から WS への変換（`index.js` の `wireBusToWs`）：

| bus のイベント | WS の type |
| --- | --- |
| `weight.settled`，trayState の online 変化 | `tray.updated` |
| `tray.event` | `item.event` |
| registration の進み・結果 | `register.progress` / `register.done` / `register.failed` |
| `door.event` | `door.opened` |
| trayState の扉センサー状態変化 | `door.status` |
| `presence.changed` | `presence.updated` |
| alerts の作成・鳴らし直し・消去 | `alert.new` / `alert.remind` / `alert.cleared` |
| checkouts の変化 | `checkout.updated` |
| `report`（R4 の報告ごと），`weight.settled` | `weight.live`（`{ weight_g, stable, ts }`）/ `weight.settled`（重さの確認ページ `scale-test.html` 用．ほかの画面は `weight.live` で描き直さない） |

WS は開いている画面の描き直しのためのもので，通知は Web Push（9.13）が受け持つ．ページを開いている時は両方届くので，ビープ音は WS の `alert.new` / `alert.remind` でだけ鳴らし，sw.js は通知を出すだけにする．

ws.js：

```js
attach(server, { path, snapshot })  // 接続直後に {type:'state.snapshot', data: snapshot()} を送る
broadcast(type, data)               // 全員に JSON.stringify({type, data})
// 30秒ごとに ping フレームを送り，pong が来ない接続は閉じる
```

## 9. coreモジュールの詳細

各モジュールの「状態」「関数」「手順」．手順はコード仕様書9章と同じ内容を，変数名で書き直したもの．

### 9.1 trayState.js

```js
state = {
  lastReport: null,        // 最後の報告
  lastReportAt: null,      // Date
  online: false,
  onTray: new Set(),       // item.id
  door: { battery: null, lastSeen: null, online: false, lastOpenCount: null, lastOpen: false },
}
setOnTray(ids, bool)       // Set と db.items.setOnTray を同時に更新
itemsOnTray() / itemsOffTray()   // active な物を分ける
tick(now)                  // tray_offline_s・door_offline_s を見て online を更新し，変化したら bus に出す
```

`online` が false になったら alerts に `tray_offline`（全員宛て，sound=0）を作り，戻ったら `returned` で消す．

### 9.2 weightTracker.js

```js
state = { confirmed: null, candidate: null, candidateCount: 0 }
onReport(report)  // bus 'report'
```

1. `report.stable !== true` か `weight_g` が無ければ `candidateCount = 0` で終わる．
2. `candidate` があり `|weight_g − candidate| ≤ stable_g` なら `candidateCount++`，`candidate = (candidate + weight_g) / 2`．そうでなければ `candidate = weight_g, candidateCount = 1`．
3. `candidateCount < 2` なら終わる．
4. `confirmed === null`（起動直後・ゼロ合わせ直後）なら `confirmed = candidate` とし，登録中なら `registration.onSettled()`，そうでなければ `matcher.onSteady(candidate)` を呼んで終わる．
5. `delta = candidate − confirmed`．`|delta| < tolerance_g` なら `confirmed = candidate`（ゆっくりしたずれを吸収）とし，4 と同じ関数を呼んで終わる．
6. `confirmed = candidate`，`bus.emit('weight.settled', { weight_g: 丸め(candidate), delta_g: 丸め(delta), ts })`．
7. `candidateCount = 0` に戻す（同じ値で何度も出さない）．

### 9.3 matcher.js

```js
match(delta, candidates, tol)  // 純粋関数 → { type, items, error_g }
onSettled({ delta_g, weight_g, ts })   // bus 'weight.settled'．registration.isActive() なら何もしない
```

`match()`：

```js
const pool = delta < 0 ? onTray : offTray;   // onSettled で選んで渡す
const target = Math.abs(delta);
let best = [];
for (k of [1, 2, 3]) for (combo of combinations(pool, k)) {
  const err = Math.abs(sum(combo.map(i => i.weight_g)) - target);
  if (err <= tol) best.push({ combo, k, err });
}
if (best.length === 0) return { type: 'unknown', items: [], error_g: null };
best.sort((a, b) => a.k - b.k || a.err - b.err);
const top = best[0];
const tie = best.filter(b => b.k === top.k && Math.abs(b.err - top.err) < 0.5);
if (tie.length > 1) return { type: 'unknown', items: [], error_g: null };
return { type: delta < 0 ? 'take' : 'return', items: top.combo, error_g: round1(top.err) };
```

`onSettled()`：結果を tray_events に保存し，take なら `trayState.setOnTray(ids, false)`，return なら true．`bus.emit('tray.event', row)`．unknown の時はトレイの一覧を変えない．

ただし，確定した重さが `tolerance_g` 未満（ほぼ0．マイナスも含む）ならトレイは空とみなす：

- `onSettled()`：重さが減って空になったら，照合の結果によらず，トレイにあることになっている物を全部 take にする（照合と違う物まで含めた時は `error_g` は null）．
- `onSteady(weight_g)`：差分なしで確定した時（起動直後など）に空なら，残っている記録だけを消して `tray.updated` を出す．いつ取られたか分からないので tray_events には残さず，共用の物の「誰が持ち出したか」も聞かない．

物の数が20を超えると組み合わせが約1,350通りになるが，問題ない速さ（1ms未満）．

### 9.4 registration.js

```js
state = { active: false, name, ownerId, code, base, deadline, lastStable, unstableSince }
isActive()
start({ name, owner_member_id, code })   // busy なら例外 BUSY，tray offline なら TRAY_OFFLINE
cancel()
onReport(report)      // 安定していない報告なら「手を離してください」を出す
onSettled({ weight_g })
tick(now)             // 1秒ごとに register.progress，deadline を過ぎたら失敗
```

`base` は `start()` の時点の `weightTracker` の `confirmed`．無ければ（起動直後・ゼロ合わせ直後）最後の安定した重さ，それも無ければ最初に確定した重さを使う（`weightTracker.reset()` はゼロ合わせ前の重さも捨てる）．`tick()` で `deadline` を過ぎた時，最後の報告が安定していて `base` から `min_item_g` 以上増えていれば，2回続いていなくてもその重さで判定し，`weightTracker.accept()` で前回値にする．`onSettled` での判定と失敗の理由（`too_close`，`decreased`，`timeout`，`unstable`，`too_light`）はコード仕様書9.3と同じ．成功したら `db.items.insert({ ..., weight_g: diff, on_tray: 1 })`，tray_events に `type='register'` を残し，`trayState.setOnTray([id], true)`．

### 9.5 doorParser.js

```js
parseServiceData(buf)            // → { model, open, stuck, battery } | null
parseMacFromManufacturer(buf)    // → 'aa:bb:...' | null（会社ID 0x0969 の後ろ6バイト）
checkReport(door)                // R4の解読と食い違えば log.warn
```

```js
function parseServiceData(buf) {
  if (!buf || buf.length < 4) return null;
  if ((buf[0] & 0x7f) !== 0x64) return null;
  const st = (buf[3] >> 1) & 0x03; // 0=閉，1=開，2=開いたまま一定時間
  return { model: 'contact', battery: buf[2] & 0x7f, open: st === 1 || st === 2, stuck: st === 2 };
}
```

### 9.6 exit.js

```js
state = { lastOpenCount: null, lastOpen: false, lastItemAlertAt: new Map() }  // item_id → Date
onDoorReading(r)          // bus 'door.reading'
onPresenceChange(p)       // bus 'presence.changed'
notLeaving(alertId, memberId)
onTrayEvent(ev)           // 取られた物の exit 警告を item_taken で消す
tick(now)                 // exit_expire_s を過ぎた警告を expired で消す
decide(now, ctx)          // 純粋関数．テスト用に分けた（下）
```

**扉イベントを作るか**（`onDoorReading`）：

```js
let isNew = false;
if (r.open_count != null) {
  if (state.lastOpenCount != null && r.open_count > state.lastOpenCount) isNew = true;
  state.lastOpenCount = r.open_count;          // 減った時も覚え直すだけ
} else if (r.open && !state.lastOpen) isNew = true;
state.lastOpen = !!r.open;
if (!isNew) return;
```

最初の1回（`lastOpenCount` が null）は扉イベントにしない．

**判定 `decide(now, ctx)`**：`ctx = { items, onTray, recentTakes, presence, recentArrivals, lastItemAlertAt, settings }` を受け取り，`{ result, targets: [{ member_id, item_ids }] }` を返す．

1. `recentArrivals`（扉の前 `arrive_window_s` 秒に away→home になった人）があれば `arrival`．
2. `cand = onTray の物 ∩ 持ち主あり ∩ carry_windows のどれかに inWindow ∩ cooldown外`．
   持ち主ありで時間帯に入らない物しか無ければ `outside_window`，物が無ければ `no_target`．
3. `leavers = recentTakes（扉の前 recent_take_s 秒の take）の物の持ち主（共用は除く）`．
4. `leavers` があれば `targets = leavers それぞれに，cand のうちその人の物`（空の人は除く）．
   無ければ `targets = cand を持ち主でまとめ，presence が away の人を除く`．
5. `targets` が空なら `no_target`，あれば `notified`．

その後 `onDoorReading` が door_events を保存し，targets ごとに `alerts.create({ kind: 'exit', ... })`，`lastItemAlertAt` を更新，`bus.emit('door.event', row)`．

**扉の後に起きること**：

- `onPresenceChange` で away→home が扉の後 `arrive_window_s` 秒以内なら，その扉イベントの exit 警告を `arrival` で消し，door_events.result を `arrival` にする．
- presence が `state='away'` と `door_event_id` を付けて来たら，その人宛ての警告を `left_with_item_missing`，同じ扉イベントのほかの人宛てを `other_left` で消す．

### 9.7 presence.js

```js
state = { byMember: Map(member_id → { state, lastSeen }), lastDoor: null }
start()                    // すぐ1回と，ping_interval_s ごとに sweep()
sweep()                    // async．全スマホへ ping → arp を読む → 状態を更新
registerPhone(memberId, ip, label, { force })
stateOf(memberId)          // 'home' | 'away' | 'unknown'
onDoorEvent(ev)            // bus 'door.event'．lastDoor = ev
```

外部コマンドは引数で受けた `exec(cmd, args)` で呼ぶ（テストで差し替える）．

| 処理 | コマンド | 読み方 |
| --- | --- | --- |
| ping | `ping -c 1 -t 1 <ip>` | 終了コード0なら応答あり |
| arp一覧 | `arp -an` | 各行 `/\(([\d.]+)\) at ([0-9a-f:]+)/i`．`(incomplete)` は捨てる |
| 1件 | `arp -n <ip>` | 同じ正規表現 |

macOSの arp は `0:1a:2:...` のように0を省くので，各区切りを2桁に0埋めしてから比べる．

状態の更新（家族ごと）：

1. どれかのスマホが応答 → `lastSeen = now`．前が `away` なら `home` にして presence_log に記録し `presence.changed`．前が `unknown` なら `home` にする（記録はしない）．
2. `home` で，`lastDoor` があり，`lastSeen < lastDoor.ts` かつ `now − lastDoor.ts ≥ away_after_s` → `away`．`door_event_id = lastDoor.id` を付けて記録し `presence.changed`．
3. スマホが1台も無い家族は `unknown`．

起動時は全員を `unknown` から始め，最初の sweep で応答した人を `home` にする．

### 9.8 （削除）scheduler.js

時刻の通知は 2026-12-03 に削除した．節の番号は変えない．

### 9.9 checkouts.js

状態の移り方：

```
take ─▶ waiting ──(who_timeout_s)──▶ asking_all ──(unknown_after_s)──▶ unknown
           │                            │                                  │
           └──────── assign ────────────┴──────────── assign ──────────────┴─▶ assigned
waiting / asking_all / unknown / assigned ──(return)──▶ returned
```

```js
onTrayEvent(ev)           // 共用の物の take → waiting 行を作る / return → returned
assign(id, memberId)      // 状態に関わらず member_id を入れて assigned（returned 後の付け直しも可，状態は returned のまま）
tick(now)                 // 時間切れの移り方，return_by を過ぎたら overdue 警告（1回だけ）
candidates(id)            // 名前の候補．直前の扉イベントで away になった人が1人だけならその人を先頭
```

警告：waiting の時に `checkout_who`（全員，sound=0），asking_all で同じ警告を sound=1 にして `alert.remind` を1回出す，assigned で `assigned` で消す，unknown で `expired` で消す．

### 9.10 alerts.js

```js
create({ kind, member_id, item_ids, door_event_id, ref_id, message, sound })  // → row．alert.new を出す
clear(id, reason)         // active / acked のものを cleared に．alert.cleared
clearWhere(filter, reason) // 例: { kind: 'exit', door_event_id: 5, member_id_not: 2 }
ack(id)                   // active → acked
tick(now)                 // sound=1 かつ active で，last_remind_at から remind_interval_s たち，remind_count < remind_max なら alert.remind
```

同じ kind・member_id・ref_id の active な警告がすでにあれば，新しく作らずそれを返す（重複防止）．

### 9.11 deviceCommands.js

```js
forTray(now)  // → { matrix, blink, tare }
requestTare() // 次の1回だけ tare: true
```

コード仕様書9.9の優先順をそのまま上から if 文で書く．exit 警告の物が2つ以上ある時は `Math.floor(now / 2000) % codes.length` 番目の code を返す．

### 9.12 doorBle.js（DOOR_SOURCE=mac の時だけ）

```js
start({ bus, clock, address, log })
// noble.on('stateChange', s => s === 'poweredOn' && noble.startScanning([], true))
// noble.on('discover', p => {
//   const md = p.advertisement.manufacturerData;
//   if (parseMacFromManufacturer(md) !== address) return;
//   const sd = p.advertisement.serviceData.find(s => s.uuid === 'fd3d');
//   const r = parseServiceData(sd?.data); if (!r) return;
//   bus.emit('door.reading', { source: 'mac', open: r.open, battery: r.battery, open_count: null, ts: clock.now() });
// })
```

`require('@abandonware/noble')` は start の中で行い，入っていなければ「npm install @abandonware/noble を実行してください」と出して終了する．

### 9.13 push.js（Web Push）

```js
createPush({ db, clock, bus, settings, log, webpush, vapidPath, subject })
publicKey()                               // VAPID の公開鍵（GET /api/push/key で返す）
subscribe(memberId, sub, userAgent)       // sub = PushSubscription.toJSON()．endpoint・keys.p256dh・keys.auth が無ければ bad_subscription
unsubscribe(endpoint)
sendForAlert(alert, { remind = false })   // 宛先を選んで送る → { sent, removed, failed }
sendLeftBehind(alert)                     // left_with_item_missing で消えた時の「○○を忘れて出かけました」
sendTest(memberId)                        // 「テスト通知です」
```

**手順**

1. 作る時に `vapidPath` を読む．無ければ `webpush.generateVAPIDKeys()` で作って保存する（パーミッション 600）．`webpush.setVapidDetails(subject, publicKey, privateKey)`．
2. 宛先: `alert.member_id` があれば `db.push.forMember(member_id)`，NULL なら `db.push.all()`．
3. 中身（JSON）: `{ title: 'トレイ', body: alert.message, alert_id, kind, url: '/', silent: !alert.sound, remind }`．
4. `webpush.sendNotification(sub, JSON.stringify(payload), { TTL: settings.get('push_ttl_s'), urgency: 'high', topic: 'alert-' + alert_id })`．宛先ごとに `Promise.allSettled` で同時に送る．
5. 結果: 成功 → `db.push.ok(id, now)`．`statusCode` が 404 か 410 → `db.push.removeEndpoint(endpoint)`．それ以外 → `db.push.fail(id)` と `log.warn`．失敗しても例外は外に出さない（警告や画面は止めない）．

**bus とのつなぎ方**（`wireBusToPush`）: `alert.new` → `sendForAlert(alert)`，`alert.remind` → `sendForAlert(alert, { remind: true })`，`alert.cleared` の reason が `left_with_item_missing` → `sendLeftBehind(alert)`．

**API**（routes/api.js に足す）

| メソッドとパス | 本文 → 返り値 |
| --- | --- |
| `GET /api/push/key` | → `{ publicKey }` |
| `POST /api/push/subscribe` | `{ member_id, subscription }` → `{ id }`．member_id が無ければ接続元のスマホ（7.4）の家族 |
| `DELETE /api/push/subscribe` | `{ endpoint }` → `{ ok: true }` |
| `POST /api/push/test` | `{ member_id }` → `{ sent }` |

## 10. 画面（public/）

### 10.1 app.js（全画面で読む）

```js
export const api = (method, path, body) => fetch(path, {...}).then(r => r.ok ? r.json() : r.json().then(e => { throw e; }));
export async function whoAmI()                  // GET /api/me．未登録なら上部に案内を出す
export function connect(handlers)               // WSに接続．{ type: fn } を呼ぶ．切れたら3秒後に再接続し state.snapshot を待つ
export const sound = { enable(), beep(times=3) } // AudioContext．880Hz の矩形波 0.3秒×3回，間0.2秒
export function notify(alert, me)               // 自分宛て or 全員宛てで sound=1 なら beep() と vibrate([300,200,300])
export function keepAwake()                     // navigator.wakeLock?.request('screen')．visibilitychange で取り直す
export const fmt = { time(iso), date(iso), weight(g) }
export async function registerSW()              // navigator.serviceWorker.register('/sw.js', { scope: '/' })
export async function enablePush(memberId)      // Notification.requestPermission() → pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
                                                // → POST /api/push/subscribe．押された時（ユーザの操作の中）だけ呼ぶ
export function isStandalone()                  // matchMedia('(display-mode: standalone)').matches || navigator.standalone
```

iPhone で `isStandalone()` が false の時は，上部に「ホーム画面に追加すると通知が届きます」と出す．

各HTMLは `<script type="module" src="home.js">` のように画面ごとのファイルを読み，その中で app.js を import する．

### 10.2 画面ごとのファイル

| ファイル | 最初にすること | WSで受けて更新するもの | ボタン → API |
| --- | --- | --- | --- |
| home.js | `whoAmI()`，`connect()`，「通知を有効にする」ボタンを出す | すべての type．`state.snapshot` で全部描き直し，ほかは該当部分だけ | 確認 → `/api/alerts/:id/ack`，出かけない → `/api/alerts/:id/not-leaving`，名前ボタン → `/api/checkouts/:id/assign` |
| history.js | `GET /api/history`（7日分），Chart.js で描く | `item.event`，`door.opened` で点を足す | 期間の切り替え，「不明」の付け直し → assign |
| settings.js | `GET /api/state`，`GET /api/settings` | `register.*`，`door.status` | 登録 → `/api/items/register`，中止，物の編集，時間帯・時刻の保存（PUT），家族の追加，このスマホを登録 → `/api/phones/register`，通知を有効にする → `enablePush()`，テスト通知 → `/api/push/test`，ゼロ合わせ → `/api/tare` |

### 10.3 sw.js と manifest.webmanifest

```js
// sw.js
self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : { title: 'トレイ', body: '' };
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, tag: d.alert_id ? 'alert-' + d.alert_id : undefined, renotify: !!d.remind,
    silent: !!d.silent, icon: '/icons/icon-192.png', data: { url: d.url || '/' } }));
});  // iPhone は通知を出さない push を続けると購読を止めるので，必ず showNotification する
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(ws => ws[0] ? ws[0].focus() : clients.openWindow(e.notification.data.url)));
});
```

manifest.webmanifest: `{ "name": "忘れ物トレイ", "short_name": "トレイ", "start_url": "/", "display": "standalone", "icons": [192, 512 の png] }`．各HTMLの `<head>` に `<link rel="manifest">` と `<link rel="apple-touch-icon">` を入れる．

**履歴グラフの形**：横軸は時刻（その日の0〜24時），縦軸は物（カテゴリ軸）の散布図．取った=●，戻した=○，扉=縦の線（annotation を使わず，縦軸に「扉」の行を足して点で出す），忘れたまま出かけた=赤い×．

## 11. テスト

`test/` に `モジュール名.test.js`．時刻は `clock.set('2026-12-10T07:30:00+09:00')` で固定し，DB は `open(':memory:')`．

| No | 対象 | 内容 | 期待 |
| --- | --- | --- | --- |
| T01 | weightTracker | 安定値 100, 100 を送る | 1回目で確定，イベントなし（起動直後） |
| T02 | weightTracker | 100 確定後に 15, 15 | `delta_g = -85` を1回だけ出す |
| T03 | weightTracker | 100 確定後に 102, 102 | 出さない（3g未満） |
| T04 | weightTracker | stable=false の報告 | 何もしない |
| T05 | matcher | 鍵30g・財布85gがトレイ，delta −85 | take [財布] |
| T06 | matcher | delta −115 | take [鍵, 財布] |
| T07 | matcher | 50g と 50g の物，delta −50 | unknown（同点） |
| T08 | matcher | トレイに無い物の重さで delta − | unknown |
| T53 | matcher | 50g・5.2g がトレイにある記録のまま，起動直後に −0.6 | 一覧が空になる．tray_events には残さない |
| T54 | matcher | 同じ記録で 20 → 0.5（照合できない減り方） | take [両方] |
| T55 | matcher | 5.2g がある記録で 4.6 → 5，安定していない 0 | 一覧は変わらない |
| T56 | registration | ゼロ合わせの後に 0 が1回だけ届き，start → 57, 57（API 経由） | 成功，items に 57g |
| T57 | registration | start → +57 が1回だけ届いて時間切れ | 成功，items に 57g．後から同じ重さが届いても tray.event なし |
| T09 | registration | start → 時間内（register_timeout_s）に +85 で安定 | 成功，items に 85g |
| T10 | registration | 何も置かない | timeout |
| T11 | registration | +3g | too_light |
| T12 | registration | −30g | decreased |
| T13 | registration | 既存85g，新しく +88g | too_close |
| T14 | registration | 不安定な報告のまま10秒 | unstable |
| T15 | registration | 登録中にもう一度 start | BUSY |
| T16 | doorParser | 実機の `64 60 e4 01 00 24 00 0c c1` / `64 60 e4 03 00 2a 00 12 41` | 前者 open=false，後者 open=true，どちらも battery=100（0xe4&0x7f） |
| T17 | doorParser | 先頭 `0x54` | null |
| T18 | exit | 最初の open_count を受ける | 扉イベントにしない |
| T19 | exit | open_count 238 → 239 | 扉イベント1件 |
| T20 | exit | open_count 239 を2回 | 2件目なし |
| T21 | exit | 時間帯の外（平日10:00）に財布が残っている | outside_window，警告なし |
| T22 | exit | 7:50に鍵(A)を取って10秒後に扉．A の財布と B の定期が残る | A にだけ「財布」 |
| T23 | exit | 何も取らずに扉．A(home) の財布，B(away) の定期 | A にだけ |
| T24 | exit | 扉の1分前に B が away→home | arrival，警告なし |
| T25 | exit | 扉の1分後に B が away→home | この扉の警告を arrival で消す |
| T26 | exit | A と B に警告，その後 A が away | A は left_with_item_missing，B は other_left |
| T27 | exit | 財布で警告後，2分後にまた扉 | 財布は出さない（5分の cooldown） |
| T28 | exit | 警告中に財布が取られる | item_taken で消える |
| T29 | exit | 「出かけない」 | 同じ扉イベントの自分宛てが not_leaving で消える |
| T30 | presence | 扉なしで応答が10分ない | home のまま |
| T31 | presence | 扉の後3分応答なし | away，door_event_id 付き |
| T32 | presence | away の人が応答 | home |
| T33 | presence | arp の `0:1a:2:3b:4:5c` | `00:1a:02:3b:04:5c` と一致 |
| T38 | checkouts | take → 5分 → 5分 | waiting → asking_all → unknown |
| T39 | checkouts | waiting 中に assign | assigned，警告が消える |
| T40 | checkouts | return_by 22:00 を過ぎる | overdue 警告を1回だけ |
| T41 | deviceCommands | 登録中と exit 警告が同時 | PUT |
| T42 | deviceCommands | exit 警告の物が2つ | 2秒ごとに code が替わる |
| T43 | alerts | 60秒ごとに tick を4回 | remind は3回まで |
| T44 | timeUtil | 22:00〜02:00 で 01:00 | 時間帯の中 |
| T45 | api | code に `wal` | `WAL` として保存 |
| T46 | api | phones/register で arp に無い | 409 mac_not_found |
| T47 | push | A 宛ての警告．A に2台，B に1台の購読 | A の2台にだけ送る |
| T48 | push | member_id が NULL の警告 | 全部の購読に送る |
| T49 | push | 送信が 410 を返す | その購読が消える |
| T50 | push | 送信が 500 を返す | fail_count が1増え，例外は出ない |
| T51 | push | 同じ endpoint で2回 subscribe | 1行のまま，member_id が書き換わる |
| T52 | push | left_with_item_missing で警告が消える | 「財布を忘れて出かけました」を1回送る |

push のテストは `webpush` を差し替えた偽物（送った中身を配列に貯め，指定した statusCode で失敗する）で行う．

API のテストは `app` を `listen(0)` で立てて `fetch` で叩く．

### 11.1 tools/fake-tray.js

```
node tools/fake-tray.js [--host 127.0.0.1] [--scenario <名前>] [--speed 10]
```

R4と同じJSONを2秒ごと（`--speed` で速く）に POST し，返ってきた `matrix` を表示する．

| シナリオ | 内容 |
| --- | --- |
| `idle` | 412.6g のまま |
| `register-wallet` | 10秒後に +85g（登録の確認用．先に画面で「登録する」を押す） |
| `leave-with-key` | 鍵 −30g → 10秒後に扉（open_count+1） |
| `leave-empty` | 何も取らずに扉 |
| `delivery` | 平日10:00に扉（時間帯の外） |
| `take-car-key` | 車のキー（共用）−45g |
| `interactive` | キー入力で操作（t=取る，r=戻す，d=扉，q=終了） |

## 12. 実装の順番とできたことの確かめ方

| 期間 | 作るファイル | できたと言える状態 |
| --- | --- | --- |
| 12/3〜12/5 | `door-sniff.ino` | 扉を開けると1秒以内にシリアルに変化が出る．アドレスと変わるバイトを `docs/door-sensor-notes.md` に記録 |
| 〜12/8 | `scale.*`，`matrix.*`，`types.h` | 鍵・財布・イヤホンを10回ずつ載せて，ばらつきが±3g以内．LEDに WAL と出る |
| 〜12/10 | `link.*`，`door.*`，`tray.ino`，`index.js`（最小），`routes/device.js`，`db.js`，`weightTracker` | 扉を開けるとすぐ報告が来る．物を置くとすぐ，取ると15秒以内に報告が来る（`USE_BLE 0` の時は2秒ごと） |
| 〜12/13 | `matcher`，`registration`，`trayState`，`exit`，`presence`，`alerts`，`deviceCommands`，テスト T01〜T33，T41〜T43 | `npm test` が通る．fake-tray の `leave-with-key` で LED に WAL が点滅 |
| 〜12/16 | `public/` 一式（`sw.js`，`manifest.webmanifest` を含む），`routes/api.js`，`checkouts`，`push`，HTTPS（2.4），テスト T38〜T40，T44〜T52 | スマホで登録して，ページを閉じた状態で扉を開けると，自分のスマホにだけ通知が届く |
| 12/17〜12/19 | 結合テスト | 11.1 のシナリオを実機で行い，結果を `docs/test-results.md` に表で残す |

**Wi-FiとBLEの切り替え（4.2）がうまく動かなかった時**：`USE_BLE 0` で書き込み，`.env` を `DOOR_SOURCE=mac` にする．`door.*` は残しておく．（2026-12-11: 同時には動かないと分かり，4.2 の切り替え方式にした）

## 13. 実機で決めること（この文書を直す所）

| 項目 | 直す場所 |
| --- | --- |
| 扉センサーの電波の形式，回数のバイトの有無（12/10確認済み: 回数のバイトは無い） | 4.4，9.5，T16〜T17 |
| U177のレジスタ（特にゼロ合わせ） | 4.3 |
| BLEのスキャンが止まらないか | 4.4 の手順7 |
| 重さのばらつき（tolerance_g，stable_g） | 設定の初期値 |
| iPhoneのpingの応答 | 9.7，away_after_s |
| 帰宅の判定（前後3分） | 9.6，arrive_window_s |
| iPhoneでWeb Pushが届くまでの時間，集中モード・低電力モードでの遅れ | 9.13，push_ttl_s |

## 14. 実装して足した・変えた所（2026-12-02）

実装の途中で決めたこと．上の章より，ここを正とする．

| 項目 | 内容 |
| --- | --- |
| モジュールを作る場所 | `index.js` に全部書かず，`src/app.js` の `buildServices()`（モジュールを作ってつなぐ）と `buildApp()`（Express）に分けた．テストも同じ関数で作る |
| 足したファイル | `src/app.js`，`src/log.js`（ログの出し分け），`src/exec.js`（ping・arp を呼ぶ．テストでは差し替え） |
| 重さの渡し先 | registration と matcher の振り分けは bus ではなく `weightTracker.setHandlers({ registration, matcher })` で行う（登録が終わった直後の同じ変化を matcher に渡さないため） |
| bus のイベント | `weight.settled` などに加え，画面の描き直し用に `items.updated`・`members.updated`・`alert.changed`（WSでは `alert.updated`）を足した |
| 画面の更新 | 画面は WS のメッセージを受けたら `GET /api/state` を取り直して全部描き直す（部分更新はしない．LAN内で軽いため） |
| API | `GET /api/checkouts/:id/candidates`（名前の候補）を足した．`POST /api/items/register` は 202 を返す |
| 時刻の通知（削除） | 必須機能から外したので，`scheduler.js`，`schedules`・`schedule_results` テーブル，`PUT /api/items/:id/schedules`，ホームの「今日の時刻の通知」，履歴の折れ線グラフ，テスト T34〜T37 を削除した（2026-12-03）．古い DB のテーブルと警告は起動時に消す |
| exit 警告の物の一部が取られた時 | 警告は消さず，残りの物だけの文に書き換える．全部取られたら `item_taken` で消す |
| 扉センサーの回数 | 電波に開閉の回数は入っていない（2026-12-10 に実機で確認．バイト5は「最後に人の動きを検知してからの秒数」）ので，R4 が「閉→開」を数えた値を `open_count` として送る |
| U177 の本体LED | 起動時に消す（レジスタ 0x30 に 0,0,0） |
| テストの実行 | `node --test test/*.test.js`（Node 22 はフォルダ指定で動かないため） |
| 通知（Web Push） | 2.4，9.13，10.3 のとおり実装した（2026-12-03）．`buildServices({ webpush })` で web-push を差し替えられる（テストは偽物，`null` で通知なし）．HTTPS と HTTP の両方に WebSocket をつなぐ |
| 通知の API | `GET /api/push/status`（`{ available, member_id, subscriptions }`．設定画面の表示用）を足した．`POST /api/push/test` は家族に登録していないスマホからは 400 |
| 通知を有効にする場所 | 設定画面の「スマホへの通知」（有効にする・テスト通知）と，ホームの「通知を有効にする」（音の許可と一緒に購読もする） |
| 忘れたまま出かけた時の通知 | 押すと履歴グラフ（`/history.html`）を開く |
| テスト用スケッチの報告（2026-12-11） | `door-test` は報告に `"test": true` を付ける（`link.cpp` の `linkTestMode`．本番の `tray` は false で付けない）．Mac はこの報告の扉イベントだけ，持ち出す時間帯を見ずに判定する（時間帯を設定していない物も対象）．持ち主・在宅・5分の間隔・帰宅の判定はそのまま |
| R4 の Wi-Fi と BLE（2026-12-11） | UNO R4 WiFi は Wi-Fi と BLE を同時に使えない（アンテナが1本．`BLE.begin()` が失敗する）．一度 Wi-Fi を使うと ESP32 を再起動するまで `BLE.begin()` が失敗する（`AT+HCIEND`・`AT+WIFIMODE=0` でも戻らなかった）．そこで `tray` と `door-test` はふだん BLE で扉を待ち，送る時だけ Wi-Fi で2回送って，`AT+RESET` で ESP32 を再起動して BLE に戻る（約10秒，その間は扉の電波を受けられない）．`tray` が送るのは，扉が開いた時・初めて扉を受けた時・物を置いた時（すぐ），物を取った時（取ってすぐ扉を開けた時に「開」を受け損ねないよう，扉が開くまで最大15秒待ってまとめる），LED に警告を出している間は30秒ごと，それ以外も10分ごと．1回目は重さだけ，2回目に扉を付けて送る（取った物を確定させてから扉を判定するため）．ESP32 の起動メッセージは R4 の Serial にも流れ込むので，再起動の後は捨てる．R4 も再起動した時に送り直しを繰り返さないよう，EEPROM に印を残す．これに合わせて `tray_offline_s` の既定を 10 → 1800 秒，`register_timeout_s` を 10 → 25 秒（画面は「15秒以内に置く」）にした |
| 重さの確認ページ（2026-12-16） | U177 だけのテスト用に `arduino/scale-web-test`（Wi-Fi につなぎっぱなしで2秒ごとに送る．扉は送らない）と，画面 `public/scale-test.html` を足した．画面は WS の `weight.live` で今の重さを，`weight.settled` で確定した増減を出し，ゼロ合わせは `POST /api/tare` を使う．ナビには出さない（URL を直接開く）．使い方は `arduino/TESTS.md` |
| npm パッケージ | `@abandonware/noble` は optionalDependencies に入れない（`npm install` が止まるため）．Macで扉を受ける時だけ手で入れる．`better-sqlite3` は 12 |

**テスト**: 10章の T01〜T57（T34〜T37 は削除）に，境界の確認を足して86件（2026-12-22）．すべて通る（`npm test`）．

**まだ確かめていないこと**: Arduino のスケッチはこの環境でコンパイルできなかったので，初めて書き込む時にコンパイルエラーが出たら直す．特に ArduinoBLE の `advertisementData()`（1.3 以降にある関数）と，U177 のレジスタ表．
