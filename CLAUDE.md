@AGENTS.md

# 成果物（ONATSU's Brain に集める）

この案件で「成果物」——人が読む・使う書類・表・資料・PDF・画像・HTML など（アプリのプログラムコードは**含まない**）——を作ったら、リポジトリ直下の `成果物/` フォルダに入れて push する。

- 版が変わるものは日付付きフォルダにする（例：`成果物/納入予定表_2026-11-12/`）。
- `成果物/` に入れて**既定ブランチ（本線）にマージ**されると、常駐PCの Bi-Brain（1時間ごとの同期）が Obsidian 保管庫「ONATSU's Brain」の `02_Projects/seisannkannri/成果物/` へ自動でコピーする。
- **claude.ai（ブラウザ/クラウド）で作業した場合は PR になる。成果物がブレインに届くのは、その PR を本線にマージした後。**
- `成果物/` 以外の既存ファイル（例：Excel・PDF）も保管庫へ送りたいときは、リポジトリ直下に `vault.json` を置き、`items` に `{"from":"リポジトリ内パス","to":"プロジェクト内パス"}` を列挙する。

# プロジェクト方針メモ（納入管理システム）

## アプリ概要
鋼材・建材の「納入管理システム」。納入予定をカレンダー/リスト/OCRタブで管理する Next.js 16 + React 19 + TypeScript アプリ。

## 今の構成
- 社内の常駐PC（Windows＋Docker）で動かす。DB は Postgres、画像・資料もサーバー内に保存。
- ログインは1人1アカウント（ID＋パスワード、管理者／編集／閲覧）。
- Supabase と Vercel は使っていない（`scripts/migrate-from-supabase.mjs` は初回のデータ移行専用。切り替えの時期に旧システムで撮った写真は `scripts/import-old-photos.mjs` で移す）。
- スプレッドシートとは双方向に同期する。シートへ書く処理は `lib/sheetQueue.ts` の順番待ちを通す。

## 注意
- AGENTS.md の指示どおり、コードを書く前に `node_modules/next/dist/docs/` のガイドを読む（この版は破壊的変更あり）。`node_modules` は未インストール状態のため要 `npm install`。
- OCRタブは名前だけで、実際はOCR未実装（画像保存のみ）。

## 自社サーバー移行（2026-11-12 決定 / 2026-12-15 実装確認）
Vercel をやめ、**社内の常駐PCへ移す**方針で確定。
**最終的に、アプリだけでなくデータ（DB・伝票画像）も常駐PCの中に持つ「完全自己ホスト（旧Phase B）」を実装済み**。
Supabase は初回のデータ移行のときだけ使い、移行後は停止してよい（＝当初の「Supabase併用」案から、完全自己ホストへ進んだ）。

> **本番デプロイ用ブランチ**: `claude/design-overhaul`（自社サーバー用Docker＋個人ログイン(ID+PW)＋新デザインを**すべて含む完全版**）。
> 旧 `claude/self-host-migration` は個人ログイン・新デザインを含まない古い版なので**使わない**。
> 2026-12-15、このPCで `docker-compose.lan.yml` から build→起動→adminログイン→新デザイン表示までローカル検証済み。

### 確定事項
- **置き場所**: 社内の常駐PC（Windows 10/11）。IP は `192.168.1.252`（固定IP前提）。
- **アクセス範囲**: 社内LANのみ（外部公開・固定グローバルIP・ドメインは不要）。
- **HTTPS**: 社内LANのため Let's Encrypt は使えない → **HTTPで運用**し、ログインCookieの `secure` を環境変数で切替（B案）。
- **データ**: 常駐PC内の Postgres＋ローカル画像（完全自己ホスト）。Supabaseは初回のデータ移行時のみ使用し、移行後は停止。

### 実装済み（コミット eb570e1）
- `app/api/auth/login/route.ts`: `secure` を `process.env.COOKIE_SECURE !== 'false'` に（既定 true、LAN運用時のみ `.env` で `COOKIE_SECURE=false`）。
- `docker-compose.lan.yml`（新規）: Caddyなし・`80:3000` でHTTP直結。既存 `docker-compose.yml`（VPS/公開+HTTPS版）は将来用に温存。
- `.env.example`: `COOKIE_SECURE` と社内LAN運用の注記を追加。
- `docs/DEPLOY-DOCKER.md`: 「★社内LAN版（Windows常駐PC・HTTP）」の手順を追加。
- 既存の Docker化は PR #150（Dockerfile / docker-compose.yml / Caddyfile / docs/DEPLOY-DOCKER.md）。

### 残り（ユーザー側の実作業）
常駐PCで: 固定IP化 → Docker Desktop導入（サインイン時に自動起動）→ `git checkout claude/design-overhaul` → `.env` 作成（Vercelの値＋`COOKIE_SECURE=false`＋`SESSION_SECRET`＋`ADMIN_INIT_ID`/`ADMIN_INIT_PASSWORD`）→ `docker compose -f docker-compose.lan.yml up -d --build` → `--profile migrate` でデータ移行（Supabase→常駐PC・画像約600MB）→ 各端末から `http://192.168.1.252` → adminでログインし `ユーザー管理` から社員招待 → バックアップ設定。初回のWindowsファイアウォールは「プライベート」で許可。
- 初心者向けの要約手順書: [`成果物/事務所PC導入ガイド_2026-12-15.md`]。詳細は [`docs/DEPLOY-DOCKER.md`] の「★社内LAN版」。

### 補足：完全自己ホスト（Supabase不使用）は実装済み
当初は「見送り」としていたが、最終的に実装した。中身は:
Postgres をDocker同梱（`docker-compose.lan.yml` の `db`）/ `lib/db.ts` は `pg`＋`DATABASE_URL` 方式 / 画像はローカル保存（`IMAGE_DIR=/data/slips`・ボリューム `slips-data`）/ Supabaseからの初回移行は `scripts/migrate-from-supabase.mjs`（`--profile migrate`）/ バックアップは `scripts/backup.ps1`（`db.sql`＋`slips.tgz`）。
