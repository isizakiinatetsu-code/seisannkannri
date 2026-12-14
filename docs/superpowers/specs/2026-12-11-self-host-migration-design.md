# 自社サーバー完全移行（Phase B）設計書

作成日: 2026-12-11

## 1. 目的（なぜやるか）

納入管理アプリの本番データは Supabase 無料枠（組織 natuki / プロジェクト seisannkanri）にあり、
「Grace period is over（無料枠の猶予期間終了）」の警告が出ている。容量（DB 14MB / Storage 632MB・1,445ファイル）は
まだ上限内だが、**転送量（Egress）**が無料枠を超えつつあり、使い切ると本番アプリが停止する（共有運用のため全員に影響）。

アプリは既に社内の常駐PC（Windows・固定IP 192.168.1.252・Docker Desktop 導入済み）へ移す方針が確定済み。
データ（DB＋画像）も常駐PCへ移して **Supabase 依存をゼロ**にすれば、社内LAN内の通信はどのクラウド枠にもカウントされないため、
**転送量問題が根本から消え、月額もゼロ、データも社内**に収まる。データが小さい（計 ~650MB）ので移行は容易。

## 2. ゴール / 非ゴール / アンチゴール

**ゴール**
- Postgres（DB）と画像を常駐PCで自己ホストし、Supabase を使わない構成にする
- 既存データ（deliveries 1,644行 / delivery_slips / daily_contacts）と画像（1,445ファイル・632MB）を無損失で移行
- 非技術者でも維持できる、シンプルで自動起動・自動バックアップされる構成
- 既存のログイン（自前Cookie方式）・Google Sheets/Drive 連携はそのまま動く

**非ゴール**
- 外部公開・HTTPS（社内LAN・HTTP のまま。既存方針どおり）
- 認証の作り直し（Supabase Auth は未使用なので不要）
- 機能追加（納品漏れ検知＝案A / 数量突合＝案B は別トラック）

**アンチゴール**
- 運用が複雑で非技術者が維持できない構成にすること（→ Supabase フル自己ホストは避ける）

## 3. 制約
- 常駐PC：Windows・Docker Desktop（サインイン時自動起動）・固定IP 192.168.1.252
- 運用者は非技術者 → シンプル・自動起動・自動バックアップが必須
- データは小さい（移行は一度きりで短時間）

## 4. 検討した方式（アプローチ）

**方式1：Supabase 本体を自己ホスト**
Supabase はOSSなので全スタックをDockerで常駐PCに載せられる。`supabase-js` の `.from()`/`.storage` コードは
ほぼ無改修で済む。**却下**：Supabase 自己ホストは約10個のコンテナ（postgres/gotrue/postgrest/storage-api/kong 等）で
構成が重く、Windows常駐PC上で非技術者が維持するには壊れやすくバックアップも複雑。

**方式2：素の Postgres ＋ ローカルファイル保存（採用）**
DBは `postgres` コンテナ1つ、画像は常駐PCのローカルフォルダ（Dockerボリューム）。
`lib/supabase.ts` を薄いDBヘルパ（node-postgres）に置換し、各APIの `.from()` 呼び出しをSQLに書き換える。
画像の保存/配信はアプリ自身で行う。**採用理由**：コンテナは「アプリ＋Postgres」の2つだけで運用が簡単、
バックアップは「pg_dump ＋ 画像フォルダのコピー」で完結。アプリが小規模（API ~16本）なので書き換え量も現実的。
MinIO（S3互換）は不要＝ローカルFSで十分。

## 5. 採用する構成（どう作るか）

### 5.1 DB
- `docker-compose.lan.yml` に `db`（例 `postgres:16`）サービスを追加。データは名前付きボリュームに永続化。
- `lib/supabase.ts` を廃し、`lib/db.ts`（node-postgres の接続プール＋薄いクエリヘルパ）に置換。
- 各API（~16本）の `getSupabase().from(...).select/insert/update/delete` を SQL に書き換え。
  共通処理（全件取得のページング lib/selectAll、列欠落フォールバック lib/dbErrors）は Postgres 版に合わせて集約。
- スキーマは既存 `supabase/schema.sql`（Postgres構文）をほぼそのまま初期化に流用。Supabase固有の storage スキーマは不要。

### 5.2 画像
- 保存先：常駐PCのローカルフォルダ（Dockerボリューム、例 `/data/slips`）。
- アップロード：`app/api/upload` と `app/api/deliveries/[id]/slips` を、Supabase Storage 書き込みから
  ローカルFS書き込みに変更（ファイル名規則 order_/slip_/recv_ は維持）。
- 配信：アプリの配信ルート（例 `/slips/<filename>`）で返す。`<img>` 表示なので next/image 設定は不要。
- DB保存値：`slip_image_path` を **相対パス**（例 `/slips/slip_123.jpg`）に統一（Supabaseの絶対URLをやめる）。

### 5.3 データ移行（一度きり）
1. Supabase から `deliveries / delivery_slips / daily_contacts`（必要なら checklist_excluded）をエクスポートし、ローカルPostgresへ投入。
2. Supabase Storage の全画像（1,445）をダウンロードし、ローカル画像フォルダへコピー。
3. DB内の `slip_image_path`（SupabaseのフルURL）を相対パス `/slips/<filename>` に一括更新。
4. 件数・ファイル数・サムネ表示を突き合わせて検証。

### 5.4 バックアップ
- 定期 `pg_dump`（DB）＋ 画像フォルダのコピーを常駐PC上に自動取得（Windowsタスクスケジューラ、または compose 内のバックアップ用コンテナ）。
- 旧Supabaseは移行後しばらく保険として残し、問題なければ解約（課金・停止リスクを断つ）。

### 5.5 影響しないもの（そのまま動く）
- ログイン（自前Cookie・`COOKIE_SECURE=false` のLAN運用）
- Google Sheets 同期 / Google Drive アップロード（Supabaseと無関係）

### 5.6 カットオーバー
- 移行作業中に短い切替（メンテナンス）時間が発生。社内利用なので短時間停止は許容。

## 6. ビルダーに委ねる点（実装時に私が判断）
- 画像配信の実装方式（専用APIルート vs 静的マウント）は、standalone出力での確実さを見て選ぶ。
- バックアップの保存先の具体パス／外付けへの二重化は運用で決める。
- `.from()` → SQL 書き換えで、共通ヘルパの粒度（1関数化 or 各ルート直書き）は可読性優先で決める。

## 7. 進め方
設計承認 → superpowers:writing-plans で実装計画 → 実装 → 常駐PCで検証 → カットオーバー。
関連: このリポジトリの成果物 PR #160「納入突合・納品漏れアラート実装計画」（機能トラック=案A/B）とは別トラック。
