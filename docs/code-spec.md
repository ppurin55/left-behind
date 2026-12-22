# 忘れ物支援システム コード仕様書

> 元の文書: https://claude.ai/artifact/3xwoXPquZpbiqe2NGEenuK

Dec 2, 2026 · @flan

## 1. 概要と第2版での変更点

この文書は[仕様書（第2版）](spec/v2.md)の必須機能F1〜F6を実装するための，ファイル構成・関数の責務・通信の形式・判定の手順を決めたものである．コードを書く人（生成AIを含む）はこの文書を見て実装する．機能番号は第2版に合わせる．

**基本方針**

- Arduinoは「重さを測る・扉センサーの電波を中継する・Macへ送る・LEDを表示する」だけを行い，判断はしない．
- 物の判別，外出の判定，誰に知らせるか，在宅の確認，データの保存はすべてMacのNode.jsサーバで行う．
- スマホ画面はサーバから受け取った状態を表示するだけで，操作はREST APIで送る．音と振動はスマホだけで出す（トレイにブザーは無い）．警告はWeb Pushで通知し，ページを開いている時は画面にも出す．
- 画面とデータは家のWi-Fi（LAN）の中だけで扱う．インターネットには公開せず，ログインも無い．外へ出るのは，MacからWeb Pushの通知サーバ（Apple・Google）へ送り出す通知だけで，外から入る接続は作らない．
- 時刻はすべてMacの時計（日本時間）を基準にする．

**第1版のコード仕様からの主な変更**

| 項目 | 前の版 | 第2版 |
| --- | --- | --- |
| 重さの計測 | ロードセル＋HX711を配線 | 計量ユニットU177をI2Cで読む（5kgレンジ） |
| 外出のきっかけ | 人感センサー／合図の物を取った時 | SwitchBot開閉センサーで扉が開いた時（R4がBLEで受信．駄目ならMacが受信） |
| 誰に知らせるか | ページを開いている全員 | 残っている物の持ち主．扉が開く直前に物を取った人を優先．出かけている人は除く |
| 出かけた人 | 記録しない | Macが家族のスマホにpingを送り，家のWi-Fiから外れた人を「出かけた」と記録．その人以外の警告を消す |
| 物の情報 | 持ち出す物かどうか | 持ち主，持ち出す時間帯（曜日と時刻），共用の物を戻す時刻を持つ |
| 物の登録 | 登録モードで60秒待つ | 「登録する」を押して15秒以内に置く．安定を待って差分を保存．重さが近すぎる物は登録しない |
| 画面に出す警告 | 全員に同じ警告 | 警告ごとに宛先の家族を持ち，そのスマホだけで音と振動を出す |
| スマホへの通知 | ページを開いている時だけ（WebSocket） | Web Push（Service Worker）．ページを閉じていても，家の外でも届く．WebSocketは画面の更新に使う |

**用語**

| 用語 | 意味 |
| --- | --- |
| 安定値 | 1秒間の変動が1g以内に収まった時の重さ（g） |
| 差分 | 今回の安定値 − 前回の安定値．マイナスは「取った」，プラスは「戻した」 |
| 持ち主 | 物の持ち主の家族（メンバー）．持ち主が無い物は「共用の物」 |
| 持ち出す時間帯 | 扉が開いた時に，その物がトレイに残っていたら知らせる曜日と時刻の範囲（例: 平日7:00〜9:00） |
| 在宅状態 | Macが確かめた家族ごとの状態．`home`（家のWi-Fiにいる），`away`（出かけた），`unknown`（スマホ未登録など） |
| 扉イベント | R4が数えた「開いた回数」（閉→開の回数）が増えたこと．1回の開扉を1件として記録する |

## 2. 開発環境とディレクトリ構成

| 対象 | 環境・ライブラリ |
| --- | --- |
| Arduino | Arduino IDE 2，ボード「Arduino UNO R4 WiFi」．WiFiS3（Wi-Fi），ArduinoBLE（扉センサーの受信），ArduinoHttpClient（HTTP POST），ArduinoJson 7，Arduino\_LED\_Matrix＋ArduinoGraphics（文字表示），Wire（I2C）．計量ユニットはM5Stackが公開しているU177用ライブラリを使い，合わなければI2Cのレジスタを直接読む（3章） |
| Mac | Node.js 20，CommonJS．express 4，ws 8，better-sqlite3 12，web-push 3（Web Pushの送信）．扉センサーをMacで受ける場合だけ @abandonware/noble を入れる（4章）．テストは node:test |
| スマホ | Safari／Chromeの最新版（iPhoneはiOS 16.4以降で，ページをホーム画面に追加して開く）．素のHTML＋JavaScript（ビルドなし），グラフは Chart.js 4 をサーバから配信する（外部CDNに頼らない） |
| 共通 | 画面はHTTPSのポート3443（mkcertで作った証明書），R4からの報告だけHTTPのポート3000．時刻はISO 8601の日本時間（例: `2026-12-10T07:42:05+09:00`）．重さはg単位の小数1桁 |

```
forgetful-tray/
├── arduino/tray/
│   ├── tray.ino            … setup()とloop()．各部品を順に呼ぶだけ
│   ├── config.h            … Wi-FiのSSID，MacのIP，扉センサーのアドレス，USE_BLE（config.example.h を用意し，config.h はGitHubに上げない）
│   ├── scale.h / scale.cpp … U177の読み取り，安定判定，ゼロ合わせ
│   ├── door.h / door.cpp   … BLEの受信と扉センサーの解読
│   ├── link.h / link.cpp   … Macへの送信とレスポンスの解釈
│   └── matrix.h / matrix.cpp … LEDマトリクスの表示と点滅
├── server/
│   ├── package.json
│   ├── src/
│   │   ├── index.js        … 起動．Express・WebSocket・定期処理をつなぐ
│   │   ├── config.js       … 環境変数（PORT，HTTPS_PORT，CERT_PATH，KEY_PATH，DB_PATH，DOOR_SOURCE=r4|mac，DOOR_ADDRESS，VAPID_SUBJECT）
│   │   ├── db.js           … SQLiteの接続，テーブル作成，設定値の読み書き
│   │   ├── ws.js           … WebSocketの接続管理と送信
│   │   ├── routes/device.js … R4からのPOSTを受ける
│   │   ├── routes/api.js   … スマホ画面用のREST API
│   │   ├── core/weightTracker.js … 重さの確定と差分
│   │   ├── core/matcher.js       … 差分と物の照合
│   │   ├── core/registration.js  … 物の登録
│   │   ├── core/doorParser.js    … 扉センサーの電波の解読（R4とMacの両方の経路で使う）
│   │   ├── core/exit.js          … 扉が開いた時の外出通知
│   │   ├── core/presence.js      … スマホの在宅確認（ping，arp）
│   │   ├── core/checkouts.js     … 共用の物の持ち出し
│   │   ├── core/alerts.js        … 警告の作成・再通知・消去
│   │   ├── core/push.js          … Web Pushの購読の管理と送信（web-push，VAPID鍵）
│   │   ├── core/deviceCommands.js … LEDに出す内容の決定
│   │   ├── core/clock.js         … 現在時刻（テストで差し替える）
│   │   └── doorBle.js      … DOOR_SOURCE=mac の時だけ使うMacのBLE受信
│   ├── public/             … index.html（ホーム），history.html，settings.html，app.js，style.css，chart.umd.js
│   │   ├── sw.js           … Service Worker．push を受けて通知を出し，押されたらページを開く
│   │   ├── manifest.webmanifest … ホーム画面に追加するための情報（名前，アイコン，display: standalone）
│   │   └── icons/          … 通知とホーム画面のアイコン
│   ├── certs/              … mkcertで作ったHTTPS用の証明書と鍵（GitHubに上げない）
│   ├── data/               … smart-tray.db と vapid.json（VAPID鍵．GitHubに上げない）
│   ├── tools/fake-tray.js  … R4の代わりに重さと扉イベントを送る試験用スクリプト
│   └── test/               … 各coreモジュールのテスト
└── docs/                   … 仕様書へのリンク，AIとの対話履歴
```

第1版のコード仕様から，`departure.js` を `exit.js` に置き換え，`doorParser.js`・`presence.js`・`doorBle.js` を足した．人感センサーとブザーの処理は無い．Web Pushのために core/push.js，public/sw.js，public/manifest.webmanifest を足した（9.10，10章）．

## 3. Arduino側

**配線**: U177のGroveケーブルを変換ケーブルでR4のヘッダに挿す（赤→5V，黒→GND，黄→SDA，白→SCL）．I2Cアドレスは0x26．Qwiic端子は3.3Vなので使わない．扉センサーは配線しない．

**loop()の流れ**（`delay()`で止めず，`millis()`で時間を管理する）

1. 100msごとに `scaleRead()` で重さを読み，直近1秒（10回）を保存する．
2. 10回の最大と最小の差が1g以内なら `stable=true`，その平均を安定値とする．
3. `doorPoll()` でBLEの受信を処理する．扉が「閉→開」になったら `doorPending=true` にする．
4. 次のどれかの時に，BLEを止めてWi-Fiにつなぎ，`sendReport()` でMacへPOSTする（R4はWi-FiとBLEを同時に使えないため．2026-12-11に実機で確認）．
   - `doorPending` が立った時，初めて扉の電波を受けた時（待たずにすぐ）
   - 安定値が前回送った安定値から1g以上増えた時（物を置いた．すぐ）
   - 安定値が1g以上減った時（物を取った）．取ってすぐ扉を開けた時に「開」を受け損ねないよう，扉が開くまで最大15秒待ち，開かなければ送る
   - LEDに警告を出している間は，前回の送信から30秒たった時（LEDの表示を更新するため）
   - それ以外も，前回の送信から10分たった時
5. 1回のWi-Fi接続で2回送る．1回目は重さだけ，2回目に扉を付ける（取った物を確定させてから扉を判定させるため）．扉が開いた時は，測ってあった安定値を使って測り直しを省き，重さが変わっていなければ1回だけ送る．
6. レスポンスの `matrix` と `blink` をLEDに反映し，`tare` が true ならゼロ合わせをする．
7. 送り終えたら，ATコマンド `AT+RESET` で無線モジュール（ESP32）を再起動し，BLEの受信に戻る（一度Wi-Fiを使うと，再起動するまで `BLE.begin()` が失敗するため）．送信と再起動の間（約10秒）は扉の電波を受けられない．ESP32の再起動につられてR4も再起動した時に送り直しを繰り返さないよう，EEPROMに印を残す．

`USE_BLE=0`（扉をMacで受ける）の時は，Wi-Fiにつなぎっぱなしで，扉・重さの変化はすぐ，変化がなくても2秒ごとに送る（心拍）．

**計量ユニット（scale.cpp）**

| 関数 | 役割 |
| --- | --- |
| `scaleBegin()` | `Wire.begin()`，0x26に応答があるか確かめる．無ければLEDに ERR を出して1秒ごとに再試行 |
| `scaleRead()` | 重さ（g，float）を返す．ライブラリの値を使い，−50〜6000gの外は読み取り失敗として捨てる |
| `scaleTare()` | ユニットのゼロ合わせを呼ぶ．トレイに何も載っていない時に，設定画面から指示する |
| `scaleStable()` | 直近1秒の安定判定と安定値 |

校正はユニットの出荷時の値を使い，ずれが大きければ設定画面に係数を入れて直す（実機で確かめる）．

**扉センサーの受信（door.cpp）**

- `BLE.begin()` の後，`BLE.scanForAddress(DOOR_ADDRESS, true)` で登録したセンサーだけを受信し続ける（同じ電波も毎回受け取る）．
- 受け取ったらサービスデータ（UUID 0xFD3D）のバイト列を `doorDecode()` で解読し，`open`，`battery` を取り出す．解読の表は4章．
- 開いた回数 `open_count` は，R4が「閉→開」の変化を自分で数えた値を使う（2026-12-10の実機確認で，電波に回数は入っていないと分かった．バイト5は回数ではなく「最後に人の動きを検知してからの秒数」）．電源を入れ直すと0に戻るので，Macは減った時も開扉として扱わない．送信中に閉まった「閉」は受けられないので，BLEに戻って最初の電波が「開」なら，また開いたとみなして数える．
- 最後に受け取った時刻から `seen_ms` を計算する．
- `config.h` の `USE_BLE` を0にすると，BLEを使わず `door` を送らない（Macで受ける場合，4章）．

**Macへ送るJSON**（`POST http://<MacのIP>:3000/api/device/report`）

```json
{
  "device": "tray-01",
  "seq": 1532,
  "uptime_ms": 3600123,
  "weight_g": 412.6,
  "stable": true,
  "door": { "open": true, "open_count": 238, "battery": 95, "seen_ms": 400, "raw": "640095020000000000" }
}
```

`seq` は送るたびに1増やす．`door` は一度も受信していない時と `USE_BLE=0` の時は付けない．`raw` は受け取ったサービスデータの16進文字列で，Macで解読を確かめるために送る．テスト用スケッチ `door-test` だけは `"test": true` を付け，Macはその報告の扉イベントでは持ち出す時間帯を見ずに判定する（時間帯を設定しなくても通知が来る．本番の `tray` は付けない）．

**Macからのレスポンス**

```json
{ "matrix": "WAL", "blink": true, "tare": false }
```

**LEDマトリクス（matrix.cpp）**: 英大文字・数字の3文字までを左詰めで固定表示する（スクロールしない）．`blink` が true なら0.5秒ごとに点灯と消灯を繰り返す．`matrix` が空文字なら消す．Macへの送信に失敗したら NET を出す（`USE_BLE=0` の時は，Macに5秒つながらなければ NET）．

**通信の約束**: POSTのタイムアウトは2秒．Wi-Fiに15秒つながらない時や送信に失敗した時は，BLEに戻って10秒後に送り直す（扉イベントは `doorPending` を残し，成功するまで送る）．`USE_BLE=0` の時は，失敗したら次の心拍で送り直し，Wi-Fiが切れたら10秒ごとに `WiFi.begin()` をやり直す．

## 4. 扉センサー（SwitchBot開閉センサー）の解読と，Macで受ける代替

以下はSwitchBotの公開資料（OpenWonderLabs/SwitchBotAPI-BLE）の表で，開閉の読み方は2026-12-10に実機で確かめた（`docs/door-sensor-notes.md`）．

| 場所 | バイト | 中身 |
| --- | --- | --- |
| サービスデータ（UUID 0xFD3D） | 0 | 下位7ビットが機種．`0x64`（文字の d）なら開閉センサー．違えば無視する |
| 〃 | 1 | 第6ビット: 人の動きを検知（このシステムでは使わない） |
| 〃 | 2 | 下位7ビット: 電池残量（%） |
| 〃 | 3 | 第1〜2ビット: 扉の状態．0=閉，1=開，2=開いたまま一定時間たった．第0ビット: 明るさ（使わない）．実機ではバイト3が `01`=閉，`03`=開 |
| 〃 | 4〜8 | 4〜5: 人の動きからの経過秒，6〜7: 開閉からの経過秒，8: 出入りとボタンの回数（2〜4ビットですぐ一周する）．このシステムでは使わず，開いた回数はR4が数える |
| メーカーデータ（会社ID 0x0969） | 0〜5 | センサーのMACアドレス．Macで受ける時はこれでセンサーを見分ける |

**確かめる手順**（12/3〜12/5）

1. R4に確認用スケッチ（`arduino/door-sniff/`）を書き込み，受け取ったサービスデータを16進でシリアルモニタに出す．
2. 扉を10回開け閉めし，バイト3が開閉で変わること，回数のバイトがあるかを記録する（2026-12-10に実施．バイト3が `01`=閉，`03`=開．回数のバイトは無い）．
3. 扉を開けてから受信するまでの時間を10回測る（1秒以内なら問題ない．数秒かかるなら発表で説明する）．
4. 結果に合わせて上の表，`door.cpp` の `doorDecode()`，`doorParser.js` を直す．

**doorParser.js**（R4経由でもMac経由でも同じ関数を使う）

| 関数 | 入力 → 出力 |
| --- | --- |
| `parseServiceData(buf)` | Buffer → `{ open, stuck, battery }`．機種が違えば `null` |
| `parseMacFromManufacturer(buf)` | Buffer → `"aa:bb:cc:dd:ee:ff"` |
| `checkReport(door)` | R4が送った `door`（`raw` 付き）を解読し直し，R4の解読と食い違えばログに出す |

**扉イベントの決め方**（`routes/device.js` と `doorBle.js` のどちらからも `exit.onDoorReading(reading)` を呼ぶ）

- `open_count` が前回より増えた時に，扉イベントを1件作る．前回より減った時（R4の再起動など）は値を覚え直すだけにする．
- `open_count` が無い時は，`open` が false から true に変わった時を扉イベントとする．
- 同じ扉イベントの電波を何度受け取っても，2件目は作らない．

**Macで受ける代替（DOOR\_SOURCE=mac）**: R4でWi-FiとBLEを切り替える方式（3章）がうまく動かない場合に使う．

- R4は `USE_BLE=0` にして重さだけを送る．
- Macで `DOOR_SOURCE=mac npm start` と起動すると，`doorBle.js` が @abandonware/noble で受信を始める．
- macOSでは相手のMACアドレスが見えない（ランダムなIDになる）ため，メーカーデータに入っているMACアドレスで `DOOR_ADDRESS` と一致するものを選ぶ．
- 初回はmacOSがターミナルのBluetooth利用を確認するので許可する．
- Macは玄関から電波が届く位置に置く（届く距離は実機で測る）．

## 5. Mac側サーバのモジュール構成

サーバは「受け口（routes，doorBle）」「判定（core）」「保存（db）」「配信（ws）」に分ける．coreの関数はHTTPやWebSocketを直接触らず，受け口から呼ばれ，結果をdbに保存してws.jsで配信する．

> 図「サーバのモジュール構成」は元の文書（https://claude.ai/artifact/3xwoXPquZpbiqe2NGEenuK）を参照．

| モジュール | 主な関数 | 呼ばれる時 |
| --- | --- | --- |
| weightTracker | `onReport(report)` → 変化があれば `{ delta_g, weight_g }` | R4の報告ごと |
| matcher | `match(delta_g, itemsOnTray, itemsOffTray)` → `{ type, items, error_g }` | 重さの変化が確定した時 |
| registration | `start({ name, ownerId, code })`，`onStable(weight)`，`tick()` | 「登録する」を押した時，報告ごと |
| doorParser | `parseServiceData(buf)` ほか（4章） | 扉の電波を受けた時 |
| exit | `onDoorReading(reading)`，`onPresenceChange(memberId, state)`，`notLeaving(alertId)` | 扉イベント，在宅の変化，「出かけない」 |
| presence | `start()`，`registerPhone(memberId, ip)`，`stateOf(memberId)` | 起動時と30秒ごと |
| checkouts | `onTake(item)`，`onReturn(item)`，`assign(id, memberId)`，`tick(now)` | 共用の物が取られた・戻された時，30秒ごと |
| alerts | `create(alert)`，`clear(id, reason)`，`tick(now)`（再通知） | 各判定から |
| deviceCommands | `forTray(now)` → `{ matrix, blink, tare }` | R4への応答ごと |
| clock | `now()` | どこでも．テストでは固定の時刻を返す |
| push | subscribe(memberId, subscription, userAgent)，unsubscribe(endpoint)，sendForAlert(alert)，sendTest(memberId) | スマホが通知を許可した時，警告の作成と再通知の時，設定画面のテストボタン |

どのモジュールも `require('./clock')` で時刻を取り，`Date.now()` を直接呼ばない（テストで時刻を進められるようにするため）．

## 6. データ構造（SQLite）

ファイルは `server/data/smart-tray.db`．起動時に `db.js` が `CREATE TABLE IF NOT EXISTS` で作る．時刻の列はすべてISO 8601の文字列．

| テーブル | 主な列 | 説明 |
| --- | --- | --- |
| members | id, name, created\_at | 家族 |
| phones | id, member\_id, mac, last\_ip, label, created\_at | 家族のスマホ．MACアドレスで見分け，IPは最新のものを入れ直す．1人が複数台持ってもよい |
| items | id, name, code, weight\_g, owner\_member\_id, return\_by, active, created\_at | 物．`code` はLEDの略号（英数字3文字まで）．`owner_member_id` がNULLなら共用の物．`return_by` は共用の物を戻す時刻（例: 22:00）．削除は `active=0` |
| carry\_windows | id, item\_id, days, start, end | 持ち出す時間帯．`days` は曜日の並び（`1111100` なら月〜金），`start`・`end` は `HH:MM` |
| tray\_events | id, ts, type, item\_ids, delta\_g, weight\_g, member\_id | 取った・戻した．`type` は take / return / unknown．`item_ids` はJSON配列 |
| door\_events | id, ts, source, open\_count, battery, result | 扉イベント．`source` は r4 / mac．`result` は notified / no\_target / arrival / outside\_window |
| presence\_log | id, ts, member\_id, state, door\_event\_id | 在宅の変化．`state` は home / away．出かけた時は元になった扉イベントを入れる |
| alerts | id, ts, kind, member\_id, item\_ids, door\_event\_id, message, status, cleared\_at, cleared\_reason, remind\_count | 警告．`member_id` がNULLなら全員宛て |
| checkouts | id, item\_id, taken\_event\_id, member\_id, state, taken\_at, assigned\_at, returned\_at | 共用の物の持ち出し |
| settings | key, value | 設定値（下の表） |
| push\_subscriptions | id, member\_id, endpoint, p256dh, auth, user\_agent, created\_at, last\_ok\_at, fail\_count | Web Pushの宛先．endpoint は重複させない（UNIQUE）．送信が404・410で返ったら行を消す |

**alerts.kind と status**

- `kind`: exit（扉が開いた時の忘れ物），checkout\_who（共用の物を誰が持ったか），checkout\_overdue（共用の物が戻らない），door\_sensor（扉センサーと通信できない・電池が少ない），tray\_offline（トレイと通信できない）
- `status`: active（出ている），acked（確認を押した），cleared（条件が解けて消えた）
- `cleared_reason`: item\_taken，not\_leaving，other\_left（別の人が出かけた），left\_with\_item\_missing（宛先の人が忘れたまま出かけた），arrival，returned，assigned，expired

**設定値（settings）の初期値**

| キー | 初期値 | 意味 |
| --- | --- | --- |
| tolerance\_g | 3 | 照合で許す誤差（g） |
| stable\_g | 1 | 安定とみなす変動幅（g） |
| min\_item\_g | 5 | 登録できる最小の重さ（g） |
| min\_gap\_g | 5 | 登録済みの物とこれ以上離れていないと登録しない（g） |
| register\_timeout\_s | 25 | 登録で置くまでの待ち時間（画面の表記は「15秒以内に置く」．R4の送信の遅れを見込んで長めにした．2026-12-11に10から変更） |
| recent\_take\_s | 180 | 扉が開く何秒前までに取った人を「出かける人」とみなすか |
| arrive\_window\_s | 180 | 扉の前後この秒数に帰ってきたスマホがあれば帰宅とみなす |
| ping\_interval\_s | 30 | 在宅確認の間隔 |
| away\_after\_s | 180 | 扉が開いてからこの秒数応答がなければ「出かけた」 |
| exit\_expire\_s | 600 | 扉の警告を自動で消すまでの時間 |
| exit\_item\_cooldown\_s | 300 | 同じ物を続けて知らせない時間 |
| remind\_interval\_s / remind\_max | 60 / 3 | 確認されない警告を鳴らし直す間隔と回数 |
| who\_timeout\_s / unknown\_after\_s | 300 / 300 | 共用の物: 全員に聞くまで，「不明」にするまで |
| tray\_offline\_s | 1800 | R4の報告がこの秒数無ければトレイ通信なし（R4は何も無ければ10分ごとにしか送らないので，それより長くする．2026-12-11に10から変更） |
| door\_offline\_s | 3600 | 扉センサーの電波がこの秒数無ければ通信できない |
| battery\_low | 20 | 扉センサーの電池（%）がこれ以下で知らせる |
| door\_address | （空） | 扉センサーのMACアドレス |
| push\_ttl\_s | 600 | Web Pushの有効期限（秒）．スマホの電源が切れていても，この時間内に入れば届く |

## 7. HTTP API

すべてJSON．エラーは `{ "error": "コード", "message": "画面に出す文" }` と，400（入力の誤り），404（無い），409（状態が合わない），500を返す．ログインは無い（LAN内だけ）．

**R4から**

| メソッドとパス | 本文 → 返り値 |
| --- | --- |
| POST /api/device/report | 3章のJSON → `{ matrix, blink, tare }` |

**家族とスマホ**

| メソッドとパス | 本文 → 返り値 |
| --- | --- |
| GET /api/members | → `[{ id, name, presence, phones }]`．`presence` は home / away / unknown |
| POST /api/members | `{ name }` → 作った家族 |
| PATCH /api/members/:id，DELETE /api/members/:id | 名前の変更，削除 |
| POST /api/phones/register | `{ member_id, label }` → 接続元IPからarpでMACアドレスを引いて登録．引けなければ409 `mac_not_found` |
| DELETE /api/phones/:id | スマホの登録を外す |
| GET /api/me | → `{ member_id, phone_id }`．接続元のスマホが登録済みならその家族，未登録なら両方null |
| GET /api/push/key | → { publicKey }．購読に使うVAPIDの公開鍵 |
| POST /api/push/subscribe | { member\_id, subscription } → 保存した購読．subscription はブラウザの PushSubscription.toJSON() の中身 |
| DELETE /api/push/subscribe | { endpoint } → 購読を消す |
| POST /api/push/test | { member\_id } → { sent }．その家族の全スマホにテスト通知を送る |

**物と設定**

| メソッドとパス | 本文 → 返り値 |
| --- | --- |
| GET /api/items | → 物の一覧（持ち出す時間帯，戻す時刻，トレイにあるか，を含む） |
| POST /api/items/register | `{ name, owner_member_id, code }` → 登録を始める．すでに登録中なら409 `busy` |
| POST /api/items/register/cancel | 登録をやめる |
| PATCH /api/items/:id | `{ name, owner_member_id, code, return_by }` の一部 |
| DELETE /api/items/:id | `active=0` にする |
| PUT /api/items/:id/carry-windows | `[{ days, start, end }]` で丸ごと置き換える |
| GET /api/settings，PATCH /api/settings | 設定値の読み書き |
| POST /api/tare | 次のR4への返事で `tare: true` を返す．トレイに物が載っていれば409 `not_empty` |

**警告・共用の物・状態**

| メソッドとパス | 本文 → 返り値 |
| --- | --- |
| GET /api/state | → ホーム画面の全部（トレイの物，共用の物，在宅，出ている警告，トレイと扉センサーの通信状態） |
| POST /api/alerts/:id/ack | 「確認」．音を止めて `acked` にする |
| POST /api/alerts/:id/not-leaving | 「出かけない」．その扉イベントで出した自分宛ての exit 警告を全部消す |
| POST /api/checkouts/:id/assign | `{ member_id }` → 持ち出した人を決める．後から付け直す時も同じ |
| GET /api/history?from=&to=&item\_id= | → tray\_events，door\_events，presence\_log をまとめたもの（グラフ用） |
| GET /api/door-sensor | → `{ address, battery, last_seen, source }` |
| POST /api/dev/door | 開発用．扉イベントを作る（`NODE_ENV=production` では404） |

## 8. WebSocketメッセージ

接続先は `ws://<MacのIP>:3000/ws`．形式は `{ "type": "…", "data": { … } }`．サーバは送る相手を選ばず全画面に送り，宛先のある警告は `member_id` を付ける．画面は `GET /api/me` で分かった自分の `member_id` と同じか，`member_id` がnullの時だけ音と振動を出す（ほかの人宛ての警告は音を出さず一覧に表示だけする）．

| type | 中身 | いつ |
| --- | --- | --- |
| state.snapshot | `GET /api/state` と同じ | 接続した直後 |
| tray.updated | `{ weight_g, items_on_tray, online }` | 重さが確定した時，通信が切れた・戻った時 |
| item.event | `{ type, items, delta_g, ts }` | 取った・戻したを記録した時 |
| register.progress | `{ remaining_s, message }` | 登録中，1秒ごと |
| register.done / register.failed | `{ item }` / `{ reason, message }` | 登録が終わった時 |
| door.opened | `{ door_event_id, ts, result, targets }` | 扉イベントを作った時 |
| door.status | `{ battery, last_seen, online }` | 扉センサーの状態が変わった時 |
| presence.updated | `{ member_id, state, ts }` | 在宅・外出が変わった時 |
| alert.new | `{ id, kind, member_id, item_ids, message }` | 警告を作った時 |
| alert.remind | `{ id, count }` | 確認されない警告を鳴らし直す時（60秒ごと，最大3回） |
| alert.cleared | `{ id, reason }` | 警告が消えた時 |
| checkout.updated | `{ id, item_id, state, member_id }` | 共用の物の状態が変わった時 |

画面からサーバへはWebSocketで送らず，操作はすべてREST APIで行う．接続が切れたら画面は3秒後に繋ぎ直し，`state.snapshot` で状態を取り直す．WebSocketは開いている画面の表示を更新するためのもので，スマホへの通知は Web Push（9.10）で送る．ページを開いている時は両方が届くが，ビープ音はWebSocket側でだけ鳴らし，Service Worker は通知を出すだけにする（音が二重にならない）．

## 9. 判定アルゴリズム

### 9.1 重さの確定（weightTracker）

1. `stable=true` の報告だけを使う．前の報告の値と1g以内の報告が2回続いたら，その平均を新しい安定値として確定する．
2. 差分 = 新しい安定値 − 前回確定した安定値．差分の大きさが `tolerance_g` 未満なら何もしない（ゆっくりした温度のずれは前回値に吸収する）．
3. 登録中（9.3）は差分を registration に渡し，matcher には渡さない．
4. それ以外は matcher に渡し，結果を tray\_events に保存して `item.event` を送る．

### 9.2 照合（matcher）

1. 差分がマイナスならトレイにある物から，プラスならトレイに無い物から候補を選ぶ．
2. 1〜3個の組み合わせを全部試し，合計と差分の大きさとの誤差が `tolerance_g` 以内のものを残す．
3. 残った中で，個数が少ないもの，次に誤差が小さいものを選ぶ．同じ条件のものが2つ以上あれば `unknown` にする．
4. 1つも無ければ `unknown` として記録し，ホーム画面に「見分けられない変化がありました」と出す（トレイにある物の一覧は変えない）．ただし，重さがほぼ0（`tolerance_g` 未満）ならトレイは空とみなし，残っていることになっている物を全部「取った」にする．サーバの起動直後など差分が無い時は，履歴には残さず一覧だけを空にする．
5. 取った物が共用の物なら checkouts.onTake，戻した物なら checkouts.onReturn を呼ぶ．取った物が exit 警告の物なら，その警告を `item_taken` で消す．

### 9.3 物の登録（registration）

1. `start()` で，今の安定値を `base` として覚え，`deadline = 今 + register_timeout_s` にする．LEDは PUT．
2. 安定値が確定するたびに `diff = 安定値 − base` を見る．
   - `diff ≥ min_item_g`: 登録済みの物（active）のどれかと `min_gap_g` 以内なら失敗 `too_close`．そうでなければ items に保存して成功．
   - `diff ≤ −min_item_g`: 失敗 `decreased`．
   - それ以外: 待ち続ける．
3. 安定していない報告が続く間は `register.progress` に「手を離してください」を出す．
4. `deadline` を過ぎたら，最後の報告が安定していて `min_item_g` 以上増えていれば，2回続いていなくてもその重さで登録する．安定していなければ失敗 `unstable`，増えていなければ失敗 `timeout`．重さが数gだけ増えて止まった時は `too_light`．
5. 成功・失敗どちらでも，最後の安定値を「前回確定した安定値」にしてから通常の照合に戻る（登録した物は「トレイにある」とする）．

### 9.4 扉が開いた時の外出通知（exit）

`onDoorReading()` で扉イベントを作ったら，次の順に判定する．

1. **帰宅かどうか**: 扉の前 `arrive_window_s` 秒以内に away→home になった家族がいれば，帰宅とみなし `result=arrival` で終わる．
2. **対象の物**: トレイにある物のうち，持ち主がいて（共用の物は除く），今の曜日と時刻が持ち出す時間帯に入っていて，`exit_item_cooldown_s` 秒以内に同じ物で exit 警告を出していないもの．無ければ `result=no_target`（時間帯の外なら `outside_window`）で終わる．
3. **出かける人**: 扉の前 `recent_take_s` 秒以内に take の tray\_events があれば，その物の持ち主（共用の物は除く）を「出かける人」とする．
   - 出かける人がいれば，対象の物のうちその人たちの物だけを，その持ち主に知らせる．
   - いなければ，対象の物の持ち主のうち在宅状態が home または unknown の人に知らせる（away の人は除く）．
4. 知らせる人ごとに exit 警告を1件作る（`member_id`，`item_ids`，`door_event_id`）．文は「財布がトレイに残っています」（2つ以上なら「財布，定期券が…」）．`result=notified`．
5. 扉の後 `arrive_window_s` 秒以内に away→home になった家族がいれば，帰宅だったとみなし，この扉イベントの警告を `arrival` で消す．
6. presence が「この扉イベントで出かけた」と知らせてきたら（9.5）:
   - 出かけた人宛ての警告は `left_with_item_missing` で消し，履歴に「○○さんが財布を忘れて出かけました」と残す．
   - それ以外の人宛ての，同じ扉イベントの警告は `other_left` で消す．
7. 扉から `exit_expire_s` 秒たっても残っている警告は `expired` で消す．

### 9.5 在宅の確認（presence）

1. 起動時と `ping_interval_s` 秒ごとに，登録した全スマホへ `ping -c 1 -t 1 <last_ip>` を並べて実行する（macOSのping）．
2. その後 `arp -an` を読み，MACアドレスとIPの対応を更新する（IPが変わっていれば `last_ip` を書き換える）．
3. 家族ごとに，いずれかのスマホが応答すれば `lastSeen` を更新する．
4. 状態の決め方:
   - away の人が応答した → home にして presence\_log に記録し，exit に知らせる（帰宅の判定に使う）．
   - home の人が，最新の扉イベントの時刻から `away_after_s` 秒間一度も応答しない → away にし，その扉イベントのidを付けて記録し，exit に知らせる．
   - 扉イベントが無いまま応答が無くなっても away にしない（iPhoneが画面を消すとpingに答えなくなるため）．
   - スマホを登録していない家族は unknown．
5. `registerPhone(memberId, ip)` は，まずそのIPへpingを送ってから `arp -n <ip>` でMACアドレスを引く．引けない時は登録しない．

### 9.6 （削除）時刻の通知

「時刻の通知」は，2026-12-03 に必須機能から外して削除した．節の番号は他の章から参照しているため変えない．

### 9.7 共用の物（checkouts）

> 図「共用の物の持ち出し記録」は元の文書（https://claude.ai/artifact/3xwoXPquZpbiqe2NGEenuK）を参照．

1. 共用の物が取られたら waiting の行を作り，全画面に checkout\_who 警告（全員宛て，音は出さない）を出す．名前の候補は，直前の扉イベントで出かけたと分かった人が1人だけならその人を先頭にする．
2. `who_timeout_s` 秒選ばれなければ asking\_all にし，警告を鳴らす（全員宛て）．
3. さらに `unknown_after_s` 秒選ばれなければ unknown にする．後から履歴画面で名前を付け直せる．
4. 名前が選ばれたら assigned にし，警告を `assigned` で消す．
5. 戻されたら returned．`return_by` を過ぎても戻らなければ，持っている人の名前つきで checkout\_overdue 警告を全員に出す．

### 9.8 警告の再通知（alerts）

`tick(now)` で，active で音を出す種類の警告を `remind_interval_s` 秒ごとに最大 `remind_max` 回 `alert.remind` で鳴らし直す．ack された警告は鳴らさない．

### 9.9 LEDの表示（deviceCommands）

上から順に最初に当てはまるものを返す．

| 優先 | 条件 | matrix | blink |
| --- | --- | --- | --- |
| 1 | ゼロ合わせを頼まれた | （今の表示のまま，`tare: true`） | − |
| 2 | 登録中 | PUT | false |
| 3 | active な exit 警告がある | 物の `code`（2つ以上なら2秒ごとに次の物に切り替える） | true |
| 4 | checkout が waiting / asking\_all | WHO | waiting は false，asking\_all は true |
| 5 | checkout\_overdue 警告がある | 物の `code` | false |
| 6 | 扉センサーと通信できない・電池が少ない | DR? / BAT | false |
| 7 | どれでもない | （空，消灯） | false |

### 9.10 Web Pushの通知（push）

- 起動時に data/vapid.json を読む．無ければ web-push の generateVAPIDKeys() で作って保存する．
- 宛先: 警告の member\_id の家族のスマホすべて．member\_id がNULL（全員宛て）なら登録されている全部の購読．
- 送る時: alerts が警告を作った時（alert.new）と再通知の時（alert.remind）．音を出さない種類（tray\_offline など）は silent の通知にする．left\_with\_item\_missing で消えた警告は，宛先の人に「○○を忘れて出かけました」を追加で送る．
- 中身: { title, body, alert\_id, kind, url }．TTL は push\_ttl\_s，urgency は high．tag を alert\_id にして，再通知は同じ通知を置き換える．
- 結果: 成功なら last\_ok\_at を更新．404・410ならその購読を消す．それ以外の失敗は fail\_count を増やしてログに出し，警告そのものは止めない．
- Service Worker（sw.js）: push を受けたら必ず showNotification() で通知を出す（iPhoneは通知を出さない push を許さない）．通知を押したら開いているページに切り替えるか，url を開く．
- 外から入る接続は作らない．通知サーバへはMacから送り出すだけで，通知を押して開くページは家のWi-Fiにいる時だけ表示できる．

## 10. 画面ごとの動作

どの画面も最初に `GET /api/me` で自分が誰かを調べ，WebSocketにつなぎ，sw.js を登録する．スマホが未登録なら上部に「このスマホを登録してください」と設定画面へのリンクを出す．iPhoneでホーム画面から開いていない時（standalone でない時）は「ホーム画面に追加すると通知が届きます」と出す．

| 画面 | ファイル | 動作 |
| --- | --- | --- |
| ホーム | index.html | トレイにある物，共用の物を誰が持っているか，家族の在宅・外出，トレイと扉センサーの通信状態を出す．active な警告は上部に出し，自分宛ての exit 警告には「確認」「出かけない」，checkout\_who には家族の名前ボタンを付ける |
| 履歴グラフ | history.html | 物ごとに取った・戻した時刻を横軸が時刻の点で出す（Chart.js の散布図）．扉の開閉，出かけた・帰った人，忘れたまま出かけた記録を同じ時間軸に重ねる．共用の物の「不明」をここで付け直せる |
| 登録・設定 | settings.html | 物の登録（名前，持ち主，略号，「15秒以内に置く」の案内とカウントダウン），物ごとの持ち主・持ち出す時間帯・戻す時刻，家族の追加，「このスマホを○○さんのものにする」，「通知を有効にする」（通知の許可を求め，購読をサーバに送る）とテスト通知，扉センサーのアドレス・電池残量・最後に受信した時刻，トレイのゼロ合わせ |

**音と振動（app.js）**

- ブラウザは操作の前に音を出せないので，ページを開いたら「通知を有効にする」ボタンを出し，押された時に Web Audio の AudioContext を作っておく．
- 自分宛て（または全員宛て）の `alert.new` と `alert.remind` で，ビープ音を0.3秒×3回鳴らし，`navigator.vibrate([300, 200, 300])` を呼ぶ（iPhoneは振動しないので音と画面だけ）．
- 画面が消えないように Screen Wake Lock API が使えれば使う（使えなければ何もしない）．
- ページを閉じていても，画面が消えていても，家の外でも，警告は Web Push の通知で届く（音と振動はスマホの通知の設定に従う）．

## 11. エラー処理

| 起きること | 気づき方 | 動作 |
| --- | --- | --- |
| R4がWi-Fiにつながらない | `WiFi.status()` | 10秒ごとにつなぎ直す．LEDに NET |
| R4からMacに届かない | POSTの失敗が5秒続く | LEDに NET．扉イベントは届くまで送り直す |
| Macにトレイの報告が来ない | 最後の報告から `tray_offline_s` 秒 | tray\_offline 警告（全員宛て，音なし）．ホームに「トレイと通信できません」 |
| 計量ユニットが応答しない，値がおかしい | I2Cの応答なし，−50〜6000gの外 | R4はその値を送らずLEDに ERR．Macは範囲外の値を捨てる |
| 見分けられない重さの変化 | matcherが unknown | 記録して画面に出す．トレイの一覧は変えない．続く時はゼロ合わせを促す |
| 扉センサーの電波が来ない | 最後の受信から `door_offline_s` 秒 | door\_sensor 警告．LEDに DR? |
| 扉センサーの電池が少ない | battery ≤ `battery_low` | door\_sensor 警告（1日1回まで）．LEDに BAT |
| 解読した値がR4とMacで違う | `checkReport()` | ログに出すだけ（解読の表を直すきっかけにする） |
| R4のWi-FiとBLEが同時に動かない | 実機の確認（2026-12-11: 同時には使えない） | 送る時だけWi-Fiに切り替え，ESP32を再起動してBLEに戻す（3章）．それでも駄目なら `USE_BLE=0`，`DOOR_SOURCE=mac` に切り替える（4章） |
| スマホのMACアドレスが引けない | arpに無い | 登録しない．「Wi-Fiのプライベートアドレスを固定かオフにしてください」と出す |
| 同じMACアドレスが別の家族で登録済み | phones の重複 | 409．上書きするかを画面で聞く |
| SQLiteの書き込み失敗 | 例外 | ログに出して500．サーバは止めない |
| サーバが落ちた | — | `npm start` を launchd かターミナルで再起動．再起動後はDBから状態を戻し，最初の安定値を前回値とする |
| Web Pushの購読が無効になった | 通知サーバが404・410を返す | その購読を消す．スマホで設定画面を開くと購読し直す |
| Web Pushの送信に失敗する | 通知サーバのその他のエラー，Macがインターネットにつながらない | fail\_count を増やしてログに出す．画面とLEDの警告はそのまま出す |
| スマホが証明書を信用しない | HTTPSのページが開けない | mkcertのルート証明書をスマホに入れて信頼する（README の手順） |

## 12. テスト，実装の順番，残る課題

**自動テスト（node:test，`npm test`）**: 時刻は clock.js で固定し，ping と arp は差し替えた関数で返す．

| 対象 | 確かめること |
| --- | --- |
| weightTracker | 2回続いた安定値で確定する．3g未満の変化は無視する |
| matcher | 1〜3個の組み合わせ，誤差±3g，同点は unknown，トレイに無い物は「取った」にならない |
| registration | 成功，時間切れ，軽すぎる，減った，重さが近すぎる，安定しない |
| doorParser | 仮の表のバイト列から open・battery を取り出す．機種違いは null |
| exit | 時間帯の外では知らせない／直前に鍵を取った人にだけ知らせる／何も取らなければ在宅の持ち主に知らせる／away の人に知らせない／帰宅とみなす／1人が出かけたら他の人の警告が消える／同じ物を5分は繰り返さない |
| presence | 扉が無いと away にしない／扉の後3分応答なしで away／応答したら home |
| checkouts | waiting → asking\_all → unknown，assigned，returned，期限切れ |
| deviceCommands | 9.9の優先順 |
| push | 宛先の選び方（本人・全員），404・410で購読を消す，再通知で同じ tag，silent の種類（web-push の送信は差し替える） |

**実機なしの確認**: `node tools/fake-tray.js` で，R4の代わりに重さの報告と扉イベントを送る（例: `--scenario leave-with-key` は「鍵を取る→10秒後に扉が開く」）．

**実装の順番**（仕様書第2版の日程に合わせる）

1. 12/3〜12/5: 扉センサーの確認（4章の手順）．R4でWi-FiとBLEを同時に使う確認（12/10〜12/11に実施．同時には使えず，3章の切り替え方式にした）．
2. 〜12/8: scale.cpp と matrix.cpp．重さのばらつきを測って `tolerance_g` を決める．
3. 〜12/10: link.cpp と door.cpp，`routes/device.js`，weightTracker．
4. 〜12/13: matcher，registration，exit，presence，alerts，deviceCommands とテスト．
5. 〜12/16: 画面3つ，checkouts，Web Push（push.js，sw.js，HTTPS）．
6. 12/17〜12/19: 自宅の玄関で結合テスト（何も取らずに出る，鍵だけ取って出る，家族が帰宅する，宅配を受け取る）．

**残る課題**（実機で決める）

- 扉を開けてから届くまでの時間（電波の形式は2026-12-10に確認済み）．
- R4は送るたびにESP32を再起動するので，その約10秒の間に扉が開くと受け損ねる．結合テストで，物を取ってから扉を開けるまでの流れで受け損ねないかを確かめる．
- iPhoneが画面を消している間ずっとpingに答えないと，扉の後3分で「出かけた」と誤って記録される．家にいる時の応答の仕方を記録し，必要なら「扉の前の10分に一度も応答していないスマホは出かけた人にしない」などの条件を足す．
- 帰宅の判定（扉の前後3分）は仮のルール．
- iPhoneでWeb Pushが届くまでの時間と，集中モードや低電力モードの時に遅れないか．遅れる時はLEDで補う．
