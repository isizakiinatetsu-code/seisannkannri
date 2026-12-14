# 自社サーバー完全移行（Phase B）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 納入管理アプリのDBと画像を常駐PCで自己ホストし、Supabase依存をゼロにする。

**Architecture:** 素の Postgres コンテナ＋ローカルファイル保存。`lib/supabase.ts` を `lib/db.ts`（node-postgres プール＋薄いヘルパ）と `lib/storage.ts`（ローカルFS）に置換し、16本のAPIの `.from()`/`.storage` 呼び出しを書き換える。Supabase固有の回避策（`selectAll` の1000行ページング、列欠落フォールバック）は不要になるため削除し簡素化する。

**Tech Stack:** Next.js 16 (standalone), React 19, TypeScript, PostgreSQL 16, node-postgres (`pg`), Docker Compose, vitest（純ロジックの単体テスト用）。

**Spec:** docs/superpowers/specs/2026-12-11-self-host-migration-design.md

## Global Constraints
- 社内LAN・HTTP運用（外部公開/HTTPSなし）。`COOKIE_SECURE=false`。
- 認証は自前Cookie方式のまま（Supabase Auth未使用）。
- 既存の列名・テーブル名・ファイル名規則（order_/slip_/recv_）・APIの入出力形を維持する（UIは無改修で動くこと）。
- スキーマは `supabase/schema.sql`（Postgres構文）を初期化に流用。全列を持つ前提にする。
- Google Sheets/Drive 連携はSupabaseと無関係なのでそのまま動かす。
- Node実行は `-I` 不要（本リポジトリのコード）。移行スクリプトは一度きり。

## Review Focus
- **画像ファイル名のパストラバーサル**（`..`/絶対パス/スラッシュ）：配信・保存ルートで弾き、ファイル名は規則に合うものだけ受け付ける。→ Task 2 の単体テストで固定。
- **全件取得が1000行で切れないか**：raw pg は上限が無いので1クエリで全件返る。`selectAll` 依存箇所が1クエリに置換され、1000行超でも全件返ることを確認。→ Task 3 の検証で固定。
- **フリー検索の特殊文字**（`,()*%`）：ILIKE のワイルドカード/区切りとして悪用されないよう引数化し、`%`/`_` をエスケープ。→ Task 3 の単体テストで固定。
- **slip_image_path の移行漏れ**（SupabaseフルURLが残る／相対化で二重スラッシュ）：移行後に `http` を含む行が0件、全行 `/slips/` 始まりであること。→ Task 8 の検証で固定。
- **DB未起動時のAPI応答**：接続失敗時に500で落ち、UIが固まらない（既存同様 `{ error }` を返す）。→ Task 1 のヘルパで集約。

---

## File Structure

- `lib/db.ts`（新規）— pg Pool と薄いヘルパ（`query`, `one`, `many`, `run`）。`DATABASE_URL` で接続。
- `lib/storage.ts`（新規）— ローカルFS保存/配信。`saveFile`, `publicPath`, `listFiles`, `readFile`, `safeName`。
- `lib/types.ts`（新規）— `Delivery` / `DeliveryInput` / `DeliverySlip` 型（旧 `lib/supabase.ts` から移設）。
- `lib/supabase.ts`（削除）。
- `lib/selectAll.ts`（修正）— `selectAll` は不要になるため削除。`jstYmd` は残すので `lib/dates.ts` へ移設。
- `lib/dbErrors.ts`（削除）— 全列を持つ自己ホストでは列欠落フォールバック不要。
- `app/slips/[name]/route.ts`（新規）— ローカル画像の配信（`/slips/<filename>`）。
- API修正（16本）: `app/api/deliveries/route.ts`, `deliveries/[id]/route.ts`, `deliveries/[id]/slips/route.ts`, `deliveries/recent/route.ts`, `deliveries/duplicates/route.ts`, `deliveries/export/route.ts`, `slips/route.ts`, `slips/[id]/route.ts`, `upload/route.ts`, `storage/slips/list/route.ts`, `storage/slips/recompress/route.ts`, `gsheets/route.ts`, `gsheets/fix-dates/route.ts`, `daily-contact/route.ts`。
- `docker-compose.lan.yml`（修正）— `db`(postgres:16) 追加、dbデータ/画像の名前付きボリューム、`depends_on`、環境変数。
- `Dockerfile`（修正）— 画像ディレクトリ作成。
- `supabase/schema.sql` → `db/init/01_schema.sql`（postgres初回起動の initdb に流用。全列を含む形へ整理）。
- `scripts/migrate-from-supabase.mjs`（新規）— データ＋画像の移行、URL相対化。
- `scripts/backup.sh` ＋ `docs/DEPLOY-DOCKER.md`（修正）— pg_dump＋画像コピーの自動バックアップ手順。
- `.env.example`（修正）— `DATABASE_URL` / `IMAGE_DIR` 追加。Supabase変数は「移行時のみ必要」と注記。
- `package.json`（修正）— `pg`,`@types/pg`,`vitest` 追加、`test` スクリプト。`@supabase/supabase-js` は移行完了後に削除。

---

## Task 1: DB基盤（lib/db.ts）とテスト土台

**Files:**
- Create: `lib/db.ts`, `lib/types.ts`, `lib/dates.ts`, `vitest.config.ts`, `tests/db.test.ts`
- Modify: `package.json`
- Delete: `lib/selectAll.ts`（`jstYmd`は `lib/dates.ts` へ）

**Interfaces:**
- Produces:
  - `getPool(): Pool`（`DATABASE_URL` から単一プール）
  - `query<T>(sql: string, params?: unknown[]): Promise<T[]>`
  - `one<T>(sql: string, params?: unknown[]): Promise<T | null>`（0件は null）
  - `run(sql: string, params?: unknown[]): Promise<number>`（影響行数）
  - `lib/types.ts`: `Delivery`, `DeliveryInput`, `DeliverySlip`（旧 `lib/supabase.ts` と同一定義）
  - `lib/dates.ts`: `jstYmd(d?: Date): string`

- [ ] **Step 1: `pg`/`@types/pg`/`vitest` を追加し `"test": "vitest run"` を package.json に追記**
- [ ] **Step 2: 失敗するテストを書く** — `tests/db.test.ts`：`jstYmd(new Date('2026-12-11T20:00:00Z'))` が `'2026-12-12'`（JST）を返す。
- [ ] **Step 3: 実行して失敗確認** — Run: `npm test` / Expected: FAIL（モジュール未作成）
- [ ] **Step 4: `lib/dates.ts`・`lib/types.ts`・`lib/db.ts` を実装** — `db.ts` は `pg.Pool` を lazy 生成し、上記シグネチャを提供。接続/クエリ失敗は呼び出し側で catch できるよう throw する。
- [ ] **Step 5: 実行して成功確認** — Run: `npm test` / Expected: PASS
- [ ] **Step 6: Commit**

## Task 2: ローカル画像ストレージ（lib/storage.ts）と配信ルート

**Files:**
- Create: `lib/storage.ts`, `app/slips/[name]/route.ts`, `tests/storage.test.ts`

**Interfaces:**
- Produces:
  - `safeName(name: string): string | null`（規則 `^(order_|slip_|recv_)[A-Za-z0-9._-]+$` のみ許可、`..`/スラッシュ/空は null）
  - `saveFile(filename: string, data: Buffer): Promise<void>`（`IMAGE_DIR` 配下へ。既定 `./data/slips`）
  - `readFile(filename: string): Promise<{ buffer: Buffer; contentType: string } | null>`
  - `listFiles(): Promise<string[]>`
  - `publicPath(filename: string): string` → `/slips/${filename}`

- [ ] **Step 1: 失敗するテストを書く** — `tests/storage.test.ts`：`safeName('slip_1.jpg')==='slip_1.jpg'`；`safeName('../etc/passwd')===null`；`safeName('a/b.jpg')===null`；`publicPath('slip_1.jpg')==='/slips/slip_1.jpg'`。
- [ ] **Step 2: 実行して失敗確認** — Run: `npm test` / Expected: FAIL
- [ ] **Step 3: `lib/storage.ts` を実装**（拡張子→Content-Type は upload/route.ts の既存表を流用）
- [ ] **Step 4: `app/slips/[name]/route.ts` を実装** — GET：`safeName` で検証→`readFile`→適切な Content-Type と長期キャッシュヘッダで返す。無効/不在は404。
- [ ] **Step 5: 実行して成功確認** — Run: `npm test` / Expected: PASS
- [ ] **Step 6: Commit**

## Task 3: deliveries 読み取り系の書き換え（GET/recent/duplicates/export）

**Files:**
- Modify: `app/api/deliveries/route.ts`(GET), `app/api/deliveries/recent/route.ts`, `app/api/deliveries/duplicates/route.ts`, `app/api/deliveries/export/route.ts`
- Create: `lib/deliveriesQuery.ts`, `tests/deliveriesQuery.test.ts`

**Interfaces:**
- Consumes: `query` from `lib/db.ts`
- Produces: `buildDeliveriesQuery(params): { sql: string; values: unknown[] }`（GET のフィルタ条件＝q/project/item/vendor/unload/status/date_from/date_to/month/excludeDeleted を WHERE＋ORDER BY に変換）

- [ ] **Step 1: 失敗するテストを書く** — `tests/deliveriesQuery.test.ts`：フリー検索 `q="A%B"` が `%`/`_` をエスケープし各列 ILIKE の OR を生成；`month='2026-12'` が `delivery_date >= '2026-12-01' and < '2027-01-01'` 相当；`IMPL_START_DATE` 下限が常に効く；ORDER が `delivery_date, delivery_time nulls last, id`。
- [ ] **Step 2: 実行して失敗確認** — Run: `npm test` / Expected: FAIL
- [ ] **Step 3: `buildDeliveriesQuery` を実装**（パラメータは必ず `$n` バインド。`selectAll` は使わず1クエリで全件）
- [ ] **Step 4: 4本のルートを `query()`＋`buildDeliveriesQuery` に置換** — 応答のJSON形とヘッダは現状維持。export のCSV列順も維持。
- [ ] **Step 5: 検証** — Run: `npm test`（PASS）＋ `npm run build`（成功）。ローカルPostgres（Task 7後）に対し `curl /api/deliveries` が全件（1000行超含む）を返すことを Task 8 検証で確認。
- [ ] **Step 6: Commit**

## Task 4: deliveries 書き込み系の書き換え（POST/[id] PUT・PATCH・DELETE）

**Files:**
- Modify: `app/api/deliveries/route.ts`(POST), `app/api/deliveries/[id]/route.ts`

**Interfaces:**
- Consumes: `query`,`one`,`run` from `lib/db.ts`；`appendDeliveryToSheet`（既存）；`normalizeName`等（既存）

- [ ] **Step 1: 失敗するテストを書く** — 重複判定SQL（日付＋物件＋品目＋業者＋規格、削除除外）が1件検出で409相当を返す分岐を、`buildDuplicateQuery` の単体テストで固定（spec=null と値ありの両分岐）。
- [ ] **Step 2: 実行して失敗確認** — Run: `npm test` / Expected: FAIL
- [ ] **Step 3: POST/[id] を実装** — INSERT ... RETURNING *、UPDATE ... WHERE id=$1 RETURNING *、ソフトデリート（`deleted=true`）。`insertWithMissingColumnFallback` は使わず全列INSERT（自己ホストは全列あり）。sheet_no 反映のbest-effort・楽観ロック(updated_at)等の既存挙動は維持。
- [ ] **Step 4: 検証** — Run: `npm test`（PASS）＋ `npm run build`（成功）。
- [ ] **Step 5: Commit**

## Task 5: 画像・伝票系ルートの書き換え（upload/slips/storage）

**Files:**
- Modify: `app/api/upload/route.ts`, `app/api/deliveries/[id]/slips/route.ts`, `app/api/slips/route.ts`, `app/api/slips/[id]/route.ts`, `app/api/storage/slips/list/route.ts`, `app/api/storage/slips/recompress/route.ts`

**Interfaces:**
- Consumes: `saveFile`,`readFile`,`listFiles`,`publicPath`,`safeName`（lib/storage）; `query`,`one`,`run`（lib/db）

- [ ] **Step 1: 実装** — アップロードは `saveFile`＋`publicPath` を `slip_image_path`/`delivery_slips` に保存（相対パス）。`slips` のGET（種別フィルタ order_/slip_/recv_）は delivery_slips を pg で join して返す。`slips/[id]` 削除はDB行削除＋FSファイル削除。storage/list は `listFiles`。recompress はローカルファイルを読み込み→圧縮→上書き保存（Supabase往復なし）。`isOrderFile`/`isReceiptPhoto` 判定は維持。
- [ ] **Step 2: 検証** — Run: `npm run build`（成功）。相対パスで保存されること、配信ルートで表示できることを Task 8 後にブラウザ確認。
- [ ] **Step 3: Commit**

## Task 6: 残りのsupabase利用（gsheets/fix-dates/daily-contact）の書き換え

**Files:**
- Modify: `app/api/gsheets/route.ts`, `app/api/gsheets/fix-dates/route.ts`, `app/api/daily-contact/route.ts`

- [ ] **Step 1: 実装** — `supabase.from(...)` を pg へ置換。gsheets 同期の upsert/照合ロジック（sheet_no キー）と挙動を維持。daily_contacts の upsert（`on conflict (contact_date) do update`）。列欠落フォールバックは削除。
- [ ] **Step 2: 検証** — Run: `npm run build`（成功）。`@supabase/supabase-js` への参照が残っていないことを grep（`getSupabase`/`@supabase` が0件、ただし移行スクリプトは別）。
- [ ] **Step 3: Commit**

## Task 7: Docker（Postgres同梱）とスキーマ初期化

**Files:**
- Modify: `docker-compose.lan.yml`, `Dockerfile`, `.env.example`
- Create: `db/init/01_schema.sql`（`supabase/schema.sql` を全列含む形で整理コピー）

- [ ] **Step 1: 実装** — compose に `db: image postgres:16`、`POSTGRES_*` 環境、`db-data` ボリューム、`./db/init:/docker-entrypoint-initdb.d:ro`、`slips-data:/data/slips` を追加。app に `DATABASE_URL`/`IMAGE_DIR=/data/slips`、`slips-data` マウント、`depends_on: [db]`、healthcheck。`.env.example` に `DATABASE_URL`・`IMAGE_DIR` 追記、Supabase変数は「移行時のみ」注記。
- [ ] **Step 2: 検証** — Run: `docker compose -f docker-compose.lan.yml config`（構文OK）。常駐PCで `up -d --build` 後、`docker compose ps` が db/app 稼働、`/login` が表示されることを確認。
- [ ] **Step 3: Commit**

## Task 8: データ・画像の移行スクリプト（一度きり）

**Files:**
- Create: `scripts/migrate-from-supabase.mjs`, `tests/urlRewrite.test.ts`

**Interfaces:**
- Produces: `toRelativeSlipPath(url: string): string`（SupabaseのStorage公開URL→`/slips/<filename>`。既に相対ならそのまま）

- [ ] **Step 1: 失敗するテストを書く** — `tests/urlRewrite.test.ts`：`https://x.supabase.co/storage/v1/object/public/slips/slip_1.jpg` → `/slips/slip_1.jpg`；`/slips/slip_1.jpg`（相対）→不変；末尾クエリ除去。
- [ ] **Step 2: 実行して失敗確認** — Run: `npm test` / Expected: FAIL
- [ ] **Step 3: スクリプト実装** — Supabase(service role)から deliveries/delivery_slips/daily_contacts を取得→ローカルpgへINSERT；Storage `slips` の全ファイルをDLして `IMAGE_DIR` へ保存；`slip_image_path` を `toRelativeSlipPath` で一括UPDATE。接続情報は環境変数（`SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`/`DATABASE_URL`）。
- [ ] **Step 4: 検証** — Run: `npm test`（PASS）。移行後SQL：`select count(*) from deliveries`＝本番件数、`select count(*) from delivery_slips`、`select count(*) from deliveries where slip_image_path like 'http%'`＝0、`listFiles().length`＝Storageのファイル数と一致。ブラウザでサムネ表示を確認。
- [ ] **Step 5: Commit**

## Task 9: バックアップと手順書、Supabase依存の除去

**Files:**
- Create: `scripts/backup.sh`（またはcompose backupサービス）
- Modify: `docs/DEPLOY-DOCKER.md`, `package.json`

- [ ] **Step 1: 実装** — 日次 `pg_dump` ＋ 画像フォルダのコピーを常駐PCの保存先へ（Windowsタスクスケジューラ手順をdocsに記載。compose内cronコンテナでも可）。復元手順も明記。
- [ ] **Step 2: Supabase除去** — 動作確認後 `@supabase/supabase-js` を依存から削除、`next.config.ts` の `better-sqlite3` 等の不要記述を整理。Run: `npm run build`（成功）。
- [ ] **Step 3: docs更新** — DEPLOY-DOCKER.md に「社内LAN版（Postgres同梱・自己ホスト）」の起動・移行・バックアップ・復元手順を追記。
- [ ] **Step 4: Commit**

---

## Self-Review メモ
- Spec網羅：DB自己ホスト(Task1,7)／画像ローカル(Task2,5)／データ移行(Task8)／バックアップ(Task9)／ログイン・Google連携維持(Global Constraints＋無改修)／Supabase依存ゼロ(Task6,9)。網羅OK。
- 型整合：`lib/db.ts` の `query/one/run` を全ルートで共通使用。`lib/types.ts` の `Delivery` 型を export/export route で共有。
- 簡素化：`selectAll`（1000行対策）と `dbErrors`（列欠落）は raw pg＋全列スキーマで不要→削除。これによりコード減。
- 比例：ルート書き換えは機械的なので本計画はSQL本文を書かず「ヘルパ＋維持すべき挙動＋検証」で指定（実装者がSQLを書く）。
- 実行場所：実装はリポジトリで、`docker compose up` と移行・ブラウザ検証は常駐PC上で行う（Task7/8の検証ステップ）。
