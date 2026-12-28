# 納入管理システム Docker 本番運用手順（Vercel → 自社サーバー）

この手順で、Vercel をやめて自社の常駐PCへ移せます。
**この版（社内LAN版）では、DB と伝票画像も常駐PCの中に持ちます（Supabase 不使用）。**
一度だけ、今の Supabase からデータと画像を常駐PCへ移します。移行後は Supabase を止めてかまいません。

運用方法は2通りあります。環境に合わせてどちらかを選んでください。

| 方式 | 置き場所 | データ | アクセス | HTTPS | 手順 |
|---|---|---|---|---|---|
| **社内LAN版（完全自己ホスト）** | 社内の常駐PC | 常駐PC内(Postgres+画像) | 社内LANのみ | 不要（HTTP） | 下の「★社内LAN版」 |
| インターネット公開版（旧） | VPS 等 | Supabase | 外出先・現場からも | 必須（Caddyが自動取得） | 「0. 全体像」以降 |

> このプロジェクトの既定の移行先は **社内LAN版（常駐PC・HTTP・完全自己ホスト）** です。
> まずそちらを読んでください。VPS/公開版は Supabase を使う旧構成で、将来インターネット公開したくなった時用に残しています。

---

## ★社内LAN版（Windows常駐PC・HTTP・完全自己ホスト）

社内LANの中だけで使う構成です。**インターネット公開・固定グローバルIP・ドメイン・証明書はすべて不要**。
各端末（PC・スマホ）からは `http://（常駐PCの固定ローカルIP）` でアクセスします（例: `http://192.168.1.252`）。
**DB（Postgres）と伝票画像も常駐PCの中（Dockerボリューム）に保存され、Supabase は使いません。**

使うファイル: [`docker-compose.lan.yml`](../docker-compose.lan.yml)（app + Postgres 同梱・HTTP直結）。

### 前提
- 常駐PC（Windows 10/11）を1台用意し、**電源を入れっぱなし**にできること。
- その常駐PCの **ローカルIPを固定**しておくこと（例: 192.168.1.252）。
  DHCPのままだとIPが変わって全端末が繋がらなくなります。
  - ルーター側で「DHCP予約（固定割当）」にする、または Windows の
    「ネットワーク設定 → アダプターのオプション → IPv4 → IPアドレスを手動設定」で静的IPにする。

### 1. Docker Desktop を入れる（常駐PC）
1. [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/) をインストール（WSL2 バックエンドの既定でOK）。
2. インストール後に Docker Desktop を起動し、左下が **「Engine running」（緑）** になるまで待つ。
3. Docker Desktop の設定 → General で **「Start Docker Desktop when you sign in to your computer」にチェック**（PC再起動後も自動で立ち上がる）。
   - ※ Windows は「サインイン後」に Docker が起動します。常駐運用では、PC起動時に自動サインインする設定にしておくと、停電復帰後なども無人で復旧します。

### 2. プログラムを置く（常駐PC）
1. このリポジトリを常駐PCに取得（`git clone` か、ZIPをダウンロードして展開）。
2. 取得後、**最新の完全版ブランチ**に切り替える:
   ```powershell
   git checkout claude/design-overhaul
   git pull
   ```
   > `claude/design-overhaul` が、自社サーバー用Docker＋個人ログイン（ID+パスワード）＋
   > 新デザインをすべて含む最新版です。旧 `claude/self-host-migration` は個人ログイン・新デザインが
   > 入っていない古い版なので使いません。

### 3. `.env` を用意する（常駐PC）
`.env.example` を `.env` という名前でコピーし、次を入れる:
- **`SESSION_SECRET`** … ログインCookie署名の秘密鍵（**必須**）。十分に長いランダム文字列。
  PowerShell で生成する例:
  ```powershell
  [Convert]::ToBase64String((1..48 | % { Get-Random -Maximum 256 }))
  ```
  ※この値を後で変えると全員が再ログインになります。
- **`ADMIN_INIT_ID` / `ADMIN_INIT_PASSWORD`** … 最初の管理者。初回起動時だけ使われ、
  この1人が自動作成されます（既に管理者がいれば無視）。起動後にこのIDでログインし、
  `ユーザー管理` から社員を招待します。
- `GOOGLE_*` … スプレッドシート/ドライブ連携（今の Vercel の値）。
  `GOOGLE_OAUTH_*` は**招待メールの自動送信**にも使われます（無くてもQR/リンクで招待可）。
- **`COOKIE_SECURE=false`** … HTTP でログインするため（社内LAN版では必須）
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` … **次の「5. データ移行」の時だけ**必要。移行後は空でよい
- `POSTGRES_PASSWORD` … DBのパスワードを変えたいときだけ（既定のままでも可）

> 旧方式の共通パスワード（`EDIT_PASSWORD` / `VIEW_PASSWORD`）は**廃止**しました。設定不要です。
> `DATABASE_URL` と `IMAGE_DIR` は compose が自動で設定するので、`.env` には**書かない**。
> ⚠ `.env` にはパスワードや鍵が入ります。他人に渡さない・Git に入れない（.gitignore 済み）。

#### 初回の切り替え手順（共通パスワード → 各自アカウント）
1. 上記の `.env` を用意（特に `SESSION_SECRET` と `ADMIN_INIT_*`）。
2. `docker compose -f docker-compose.lan.yml up -d --build` で起動。
3. 各端末のブラウザで `http://192.168.1.252` を開くとログイン画面。`ADMIN_INIT_ID` / `ADMIN_INIT_PASSWORD` でログイン。
4. 右下（PCの左サイドバー）の `ユーザー管理` を開き、社員を1人ずつ招待:
   - メールがある人 … メール自動送信（設定があれば）。届かない場合は表示される設定用リンク/QRを渡す。
   - メールがない人（工場など） … 表示される**QRコード**を本人のスマホで読み取ってもらう。
5. 各自が設定用リンクから自分のパスワードを作成すると、そのままログインされ、以後はそのIDで使えます。
6. 全員の移行が済んだら、`ADMIN_INIT_PASSWORD` は（必要なら）本人のパスワード変更で変えておくと安全です。

### 4. 起動する（常駐PC）
PowerShell でリポジトリのフォルダに移動して:
```powershell
docker compose -f docker-compose.lan.yml up -d --build
docker compose -f docker-compose.lan.yml ps      # db と app が healthy ならOK
```
初回は Postgres が自動でスキーマを作ります（空のDBができる）。
初回の起動時、Windows Defender ファイアウォールが通信許可を聞いてきたら、
**「プライベートネットワーク」にチェックを入れて許可**（社内LANの他端末から届くようにするため）。

### 5. 【一度だけ】今のデータと画像を移す（Supabase → 常駐PC）
`.env` に `SUPABASE_URL` と `SUPABASE_SERVICE_ROLE_KEY` が入っていることを確認してから:
```powershell
docker compose -f docker-compose.lan.yml --profile migrate run --rm migrate
```
- 予定データ（deliveries / delivery_slips / daily_contacts）と伝票画像（約600MB）が常駐PCに入ります。
- ログの「deliveries: N 件」が、Supabase の予定件数と一致すればOK。
- 途中で止まったら、もう一度流せば続きから入ります（既存はスキップ）。
- **自社サーバーを使い始めた後は使えません**（流しても、何もせずに止まります）。両方で別々に番号が付いていて、写真が別の予定に付いてしまうためです。
  旧システムに残った写真は「9. 切り替え」の 4 で移します。
- 移行が終わったら、`.env` の `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` は空にしてもかまいません。

### 6. 各端末からアクセス
ブラウザで `http://192.168.1.252`（= 常駐PCの固定IP）を開き、ログイン → **一覧・カレンダー・画像表示・予定追加**を確認。
よく使う人はホーム画面に追加しておくと便利です。

### 7. バックアップ（毎日・自動）
データが常駐PC内になったので、**自分でバックアップを取ります**。付属スクリプトで DB と画像を一度に保存:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\backup.ps1
```
→ `backups\<日時>\` に `db.sql`（DB）と `slips.tgz`（画像）ができます。

**毎日自動で取る（タスクスケジューラ）**:
1. 「タスク スケジューラ」→「基本タスクの作成」→ 名前「納入管理バックアップ」。
2. トリガー「毎日」→ 時刻（例: 深夜1:00）。
3. 操作「プログラムの開始」→
   - プログラム: `powershell.exe`
   - 引数: `-ExecutionPolicy Bypass -File "C:\...\seisannkannri\scripts\backup.ps1"`
   - 開始(作業フォルダ): リポジトリのパス（例: `C:\...\seisannkannri`）
4. 完了。古いバックアップは時々手動で消してください。

**復元のしかた**:
```powershell
# DB を戻す
Get-Content backups\<日時>\db.sql | docker compose -f docker-compose.lan.yml exec -T db psql -U nouhin -d nouhin
# 画像を戻す（slips-data ボリューム名は docker volume ls で確認）
docker run --rm -v (docker volume ls --format "{{.Name}}" | Select-String "slips-data").ToString().Trim():/data -v "C:\...\backups\<日時>:/backup" alpine sh -c "tar xzf /backup/slips.tgz -C /data"
```

### 8. 日常の操作（社内LAN版）
| やりたいこと | コマンド（フォルダ内で実行） |
|---|---|
| 状態を見る | `docker compose -f docker-compose.lan.yml ps` |
| ログを見る | `docker compose -f docker-compose.lan.yml logs -f app` |
| 再起動 | `docker compose -f docker-compose.lan.yml restart app` |
| 停止 / 起動 | `docker compose -f docker-compose.lan.yml down` / `... up -d` |
| 更新（改修を反映） | `git pull` の後 `docker compose -f docker-compose.lan.yml up -d --build` |

> `down` ではデータは消えません（DB・画像は名前付きボリュームに残る）。ボリュームごと消す `down -v` は使わないこと。

### 8.5 スプレッドシート自動同期（定期取り込み）
手動の「取込」ボタンを押さなくても、**スプレッドシートの内容を定期的に自動でカレンダーへ取り込めます**（例: 10分ごと）。
取り込み処理は「No照合＋件数差分」で二重取り込みを防ぐため、繰り返し実行しても重複は増えません。

1. `.env` に内部トークンを1つ設定する（任意の長いランダム文字列）:
   ```
   GSHEETS_SYNC_TOKEN=（例: openssl rand -base64 32 の出力）
   ```
   設定して `docker compose -f docker-compose.lan.yml up -d --force-recreate app` で反映（空なら自動同期は無効）。
2. cron に登録（Linuxの常駐PC。`crontab -e` で10分ごとの1行を追加）:
   ```
   */10 * * * * cd /home/user/seisannkannri && /bin/bash scripts/auto-sync.sh >> /home/user/seisannkannri/backups/autosync.log 2>&1
   ```
   `scripts/auto-sync.sh` はアプリコンテナの中から内部エンドポイント(`/api/cron/gsheets`)を叩くので、公開ポート設定に依存しません。トークンはコンテナの外に出ません。
3. ログは `backups/autosync.log` に残ります（`imported`/`updated`/`skipped` の件数）。手動の「取込」ボタンもそのまま使えます。

### 9. 切り替え（Vercel から）
1. 上記で起動・データ移行し、**ログイン・カレンダー表示・予定追加・画像アップロード・Sheets同期**を確認。
2. 利用者に新URL `http://192.168.1.252` を案内。
3. **注意**: 自己ホスト版は、移行した時点の**データのコピー**を持ちます。Vercel(Supabase)版とは以後データが別々になります。
   二重入力を避けるため、**切替日を決めて、その日以降はどちらか一方だけに入力**してください。
   問題が無ければ Vercel と Supabase を停止します（Supabase を止めれば容量・通信量の課金リスクも無くなります）。
4. **切り替えの時期に、旧システムのほうで荷下ろし写真を撮っていたとき**は、停止する前に自社サーバーへ移します。
   ```bash
   docker compose -f docker-compose.lan.yml exec app node scripts/import-old-photos.mjs
   ```
   - 移す写真の一覧が出ます。よければ `y` と Enter で移します。写真は、同じ予定（納入日・物件・品目・業者）に付きます。
   - `.env` に `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` があればそれで読み、無ければ旧システムのログイン用パスワードをたずねます（画面に出さず、残しません）。
   - 旧システムは読むだけです。自社側の今の予定・写真も変えません。何度流しても二重になりません。
   - 後ろに `--all` を付けると納入伝票・発注書も、`--add-missing` を付けると自社側に無い予定も一緒に移します。

> **バックアップの控え**: `.env` と `backups\` の中身（db.sql / slips.tgz）を、別の場所（別ドライブ・NAS等）にも定期的にコピーしておくと、常駐PCごと壊れても復旧できます。

### 10. カメラ(QR)用に「共用端末だけ」HTTPSを併設する（自己署名証明書）

カメラを使う機能（**QR読み取り・その場撮影**）はHTTPSでないと動きません。ただし全端末を変える必要はなく、
**HTTP(1229)は全員そのまま**にして、**HTTPS(8443)を追加**し、カメラを使う**共用端末だけ**をHTTPSにします。
（443番は常駐PCの別アプリ `docker-nginx` が使用中のため、既定で8443番を使います）

使うファイル: [`docker-compose.https-add.yml`](../docker-compose.https-add.yml)（既存のlan.ymlに重ねる追加分） / [`Caddyfile.lan-https`](../Caddyfile.lan-https) / [`scripts/gen-lan-cert.sh`](../scripts/gen-lan-cert.sh)。
既存のHTTP設定（ポート等）とデータ（DB・画像）はそのまま使います。

```sh
# ① 証明書を作る（常駐PCで一度だけ。IPが違えば末尾を変える）
sh scripts/gen-lan-cert.sh 192.168.1.252
# ② 既存のlan.ymlに「HTTPSの入口」だけ重ねて起動（-f を2つ指定）
docker compose -f docker-compose.lan.yml -f docker-compose.https-add.yml up -d --build
```

- 全員のURLは **`http://192.168.1.252:1229`（据え置き・設定不要）**。カメラを使う共用端末だけ **`https://192.168.1.252:8443`**。
- 共用端末にだけ **`certs/rootCA.pem`** を入れて「信頼」する（各端末の手順は成果物
  [`成果物/社内HTTPS化ガイド_2026-12-17.md`](../成果物/社内HTTPS化ガイド_2026-12-17.md) 参照）。他の端末は作業不要。
- 既存の `lan.yml` を置き換えず重ねるので、現在のポート・環境・データは保たれる。併用のため `COOKIE_SECURE` は追加分で `false` に固定（HTTPSでも動作）。
- **鍵（`certs/*.key`）はPCの外に出さない**。`certs/` はGit管理外。
- HTTPSの入口だけ外すとき: `docker compose -f docker-compose.lan.yml -f docker-compose.https-add.yml down` → `docker compose -f docker-compose.lan.yml up -d`。
- 将来どの端末もHTTPSにしたい場合は、正式なドメイン＋Let's Encryptで端末側の設定ゼロにできます（ドメイン代が必要）。

---

> 以下「0. 全体像」以降は **インターネット公開版（VPS・HTTPS）** の手順です。社内LAN版だけで使う場合は読む必要はありません。

---

## 0. 全体像

```
利用者（事務所・外出先・現場のスマホ）
        │ https://nouhin.example.co.jp
        ▼
┌─────────── サーバー（Docker）───────────┐
│  Caddy（HTTPS終端・証明書を自動取得/更新）│
│        │                                  │
│  app（納入管理システム Next.js）          │
└───────────────┬──────────────────────────┘
                ▼
        Supabase（DB・画像）※今のまま
```

| 役割 | 担当 | 備考 |
|---|---|---|
| HTTPS 証明書の取得・更新 | Caddy が自動 | 手作業不要（Let's Encrypt・約60日ごと自動更新） |
| 落ちた時の自動再起動 | Docker（`restart: unless-stopped`） | サーバー再起動後も自動で立ち上がる |
| ログの肥大化防止 | Docker（10MB×5世代で自動ローテーション） | |
| 死活監視 | コンテナの HEALTHCHECK（30秒ごと） | 外部監視は「5. 運用」参照 |

---

## 1. 置き場所の決め方（重要）

このシステムは **外出先・現場からも使う** 前提のため、**インターネットから届くサーバー** が必要です。
また、ログインは **HTTPS 必須** です（HTTP だとログインできない仕様）。

| 置き場所 | おすすめ度 | 必要なもの |
|---|---|---|
| **VPS**（さくらのVPS / ConoHa / Xserver VPS など） | ◎ 推奨 | 月1,000〜2,000円程度・固定IPが最初から付く。ルーター設定不要 |
| 社内サーバー | △ | **固定グローバルIP** ＋ ルーターで 80/443 番ポートを転送 ＋ 停電・回線障害時は全員使えない |

**推奨スペック**：メモリ 2GB 以上、ディスク 20GB 以上、OS は Ubuntu 22.04/24.04 LTS。
（アプリは約330MBのイメージ。1台で十分動きます）

---

## 2. 事前準備

1. **ドメイン**：例 `nouhin.会社ドメイン` を用意し、DNS の **A レコードをサーバーのIP** に向ける。
2. **ファイアウォール**：80 番・443 番ポートを開ける（22 番＝SSHは管理用）。
3. **Docker をインストール**（Ubuntu の場合）
   ```bash
   curl -fsSL https://get.docker.com | sh
   sudo usermod -aG docker $USER   # 再ログイン後 sudo なしで docker が使える
   ```

---

## 3. 初回セットアップ

```bash
# ① プログラムを取得
git clone https://github.com/isizakiinatetsu-code/seisannkannri.git
cd seisannkannri

# ② 環境変数ファイルを作る
cp .env.example .env
nano .env
```

`.env` には **今の Vercel の値をそのまま写します**
（Vercel → プロジェクト → Settings → Environment Variables）。
`DOMAIN=` には手順2で用意したドメインを入れます。

> ⚠ `.env` にはパスワードや鍵が入ります。**他人に渡さない・Git に入れない**（.gitignore 済み）。

```bash
# ③ ビルドして起動（初回は数分）
docker compose up -d --build

# ④ 状態確認（app が healthy、caddy が Up ならOK）
docker compose ps
```

ブラウザで `https://ドメイン` を開き、ログインできれば完了です。
（初回アクセス時に Caddy が証明書を自動取得します。数十秒かかることがあります）

---

## 4. 切り替え手順（Vercel からの移行）

1. 上記3を行い、新サーバーで **ログイン・カレンダー表示・予定追加・画像アップロード・Sheets同期** を確認。
2. 問題なければ、利用者に新しいURLを案内（ホーム画面に追加している人は追加し直し）。
3. 1〜2週間ほど並行運用し、問題が無ければ Vercel のプロジェクトを停止。

※ DB は共通なので、並行運用中はどちらで入力しても同じデータが見えます。

---

## 5. 日常の運用

| やりたいこと | コマンド |
|---|---|
| 状態を見る | `docker compose ps` |
| ログを見る | `docker compose logs -f app`（Ctrl+C で抜ける） |
| 再起動 | `docker compose restart app` |
| 停止 / 起動 | `docker compose down` / `docker compose up -d` |

### プログラムを更新するとき（改修を反映）

```bash
cd seisannkannri
git pull
docker compose up -d --build
docker image prune -f    # 古いイメージを削除してディスクを空ける
```

### 外部からの死活監視（推奨・無料）

[UptimeRobot](https://uptimerobot.com/) などで `https://ドメイン/login` を5分ごとに監視し、
落ちたらメール通知する設定にしておくと安心です。

### 障害時の切り戻し

Vercel のプロジェクトを削除せず残しておけば、URL を戻すだけで元の環境に戻せます。

---

## 6. Vercel との違い（知っておくこと）

- **処理の時間制限が無くなる**：Vercel 無料枠の「10秒で打ち切り」が無いため、Sheets 同期などの重い処理が途中で止まらなくなります。
- **サーバーの保守は自社**：OS のセキュリティ更新（`sudo apt update && sudo apt upgrade`）を月1回程度行ってください。
- **バックアップ**：データは Supabase 側にあるため、サーバーが壊れても `.env` さえ控えておけば、別サーバーで3の手順をやり直すだけで復旧できます。**`.env` は安全な場所に控えを保管**してください。
