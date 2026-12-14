# 設計メモ：各自ログイン（ユーザーアカウント制＋招待）

- 日付: 2026-12-14
- 対象: 納入管理システム（社内常駐PC・社内LAN・HTTP運用）
- 状態: 承認待ち（この内容で実装計画に進む）

## 1. 目的（なぜやるか）

今は「見るだけ用」「編集用」の**共通パスワード2つ**を全員で使い回している。これを
**一人ひとりのアカウント**に変える。ねらいは入口の管理：

- 辞めた人のアカウントを**管理者側ですぐ無効化／削除**できる。
- **登録された人以外は入れない**（外部からの侵入を防ぐ）。
- **共通パスワードを配り歩く手間をなくす**。

## 2. ゴール / 非ゴール

### ゴール
- ログインは **専用のログインID ＋ パスワード** 方式。
- 権限は **3種類**：`view`（見るだけ）/ `edit`（編集できる）/ `admin`（ユーザー管理もできる）。管理者が割り当て。
- **招待制**でアカウントを作る（管理者が招待）。
  - **メールがある人**：システムが**設定用リンクを自動メール送信**。
  - **メールが無い人**（工場勤務者など）：設定用リンクを**QRコード**で表示し、本人がスマホで読み取る。
- 設定用リンクから**本人が自分のパスワードを作成**する（初期パスワードを配り歩かない）。
- 一度ログインしたら**ログイン状態を保持**（ログアウトするまで＝毎回入力しない）。
- 管理者専用の**ユーザー一覧ページ**：列は **ログインID／氏名／部署／メール／権限／ログイン情報／編集**。
  - 「ログイン情報」＝最終ログイン日時と状態（`招待中`／`利用中`／`無効`）。
  - 「編集」＝権限変更・再招待・パスワードリセット・無効化・削除。
- ユーザーを削除／無効化したら、その人は**すぐに**（既存のログイン状態も含めて）使えなくなる。
- 新規ユーザー登録（招待）は**管理者のみ**。
- 共通パスワード（`EDIT_PASSWORD` / `VIEW_PASSWORD`）は**廃止**。

### 非ゴール（今回はやらない）
- 「誰がどの予定を追加・変更・削除したか」の**変更履歴／監査ログ**（将来追加可）。
- 外部（インターネット・モバイル回線）からの**利用**（社内LANのみで確定）。
- 利用者が自分で勝手に登録する**セルフサインアップ**（登録は必ず管理者の招待から）。
- 既存の `created_by`（部署）/ `unloaded_by`（荷下ろし担当者名）の自動補完。今は手入力のまま据え置く。

### アンチゴール（これをやったら失敗）
- 既存データ（納入予定1,654件・伝票画像など）を壊す・消す。
- パスワードを平文で保存する／パスワードをメールやQRに直接載せる。
- 削除したユーザーが削除後もしばらく使えてしまう。

## 3. 制約・前提

- Next.js 16（`output: 'standalone'`、Node サーバー）/ React 19 / TypeScript。DBは `pg`（`lib/db.ts`）。
- `proxy.ts`（ミドルウェア）は Edge ランタイム想定で **DBアクセス（pg）は使えない**前提。認可の本体は Node 側（APIルート・サーバーコンポーネント）で行う。
- 社内LAN・HTTP運用：Cookie は `COOKIE_SECURE=false`。**設定用リンク／QRも社内のアドレス（`http://<このPCのIP>/...`）**なので、本人のスマホは**社内Wi-Fiに接続して**開く必要がある（＝招待の受け取りも日々の利用も社内Wi-Fi前提）。
- パスワードのハッシュ化は Node 標準の `crypto.scrypt`（追加ライブラリ不要）。
- 追加する外部機能のための依存は最小限に：
  - **QRコード生成**：軽量ライブラリ（例 `qrcode`）を1つ追加。
  - **メール送信**：既存の `googleapis`（Gmail API）を使う方針で、新規依存を避ける。送信用アカウントの認可情報が別途必要（下記「ユーザー側で用意」）。
- 既存DBは既にデータ投入済み。スキーマ追加は**冪等**（`create table if not exists`）にし、起動時に自動適用する。
- 実装前に `node_modules/next/dist/docs/` の該当ガイドを読む（AGENTS.md）。テストは `node --test`。

## 4. 採った案（と、見送った案）

- **権限**：A案（全員edit）は見送り。**B案（採用）**：`view`/`edit`/`admin` を管理者が割り当て。
- **ログイン状態の持ち方**：ステートレスCookie（削除が即効かない）は見送り。**サーバー側セッション表（採用）**で、削除・無効化・役割変更を即時反映。
- **招待／初回パスワード**：初期パスワードを配る方式は見送り（パスワードが出回る）。**一度だけ使える設定用リンク（採用）**を発行し、本人がパスワードを作成。配布はメール自動送信（メール有）／QR表示（メール無）。
- **パスワード保存**：bcrypt等の追加依存は見送り。**Node標準 `crypto.scrypt`（採用）**。

## 5. 設計の中身

### 5.1 DBスキーマ（`db/init/01_schema.sql` に追記＋起動時の冪等適用）

```sql
create table if not exists app_users (
  id            bigint generated always as identity primary key,
  login_id      text not null unique,                 -- ログインID（管理者が付与）
  email         text unique,                           -- メール（任意。無い人はNULL）
  display_name  text,                                   -- 氏名
  department    text,                                   -- 部署
  password_hash text,                                   -- 招待中（未設定）は NULL
  role          text not null check (role in ('admin','edit','view')),
  disabled      boolean not null default false,
  last_login_at timestamptz,                            -- ログイン情報（最終ログイン）
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- email は任意なので UNIQUE でも NULL は複数可（Postgres仕様）。

create table if not exists user_invites (
  token      text primary key,                          -- 乱数の招待トークン（リンク/QRに載る）
  user_id    bigint not null references app_users(id) on delete cascade,
  expires_at timestamptz not null,                       -- 例: 7日
  used_at    timestamptz,                                -- 使用済みなら日時
  created_at timestamptz not null default now()
);

create table if not exists user_sessions (
  id         text primary key,                           -- ランダムなセッションID
  user_id    bigint not null references app_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists idx_user_sessions_user_id on user_sessions(user_id);
```

- ユーザー削除は行削除（`on delete cascade` で招待・セッションも消える）。「残すが入れない」は `disabled=true`。どちらも即ログアウト。
- 状態表示：`disabled`→`無効`、`password_hash is null`→`招待中`、それ以外→`利用中`（＋`last_login_at`）。

### 5.2 パスワード（`lib/password.ts` 新規）
- `hashPassword(plain)` → `scrypt$<salt b64>$<hash b64>`、`verifyPassword(plain, stored)` は `timingSafeEqual`。
- 最低条件（長さ等）は実装時に決定（例：8文字以上）。

### 5.3 セッションと認可（`lib/session.ts` / `lib/auth.ts` を拡張）
- Cookie 値は `sid.exp.hmac(sid.exp)`（既存のHMAC方式を流用、Edgeでも検証可）。
- `createSession(userId)`：`user_sessions` に行を作りCookie発行。期限は長め（例90日）。ログアウトまで維持。
- `getCurrentUser(req)`（Node専用）：署名検証 → `user_sessions` 照合 → `app_users` 取得 → `disabled=false` 確認 → `{id, loginId, role, displayName, department, email}` を返す。無効・期限切れ・改ざんは `null`。
- `requireUser`/`requireEdit`/`requireAdmin`：各APIの番人。
- `proxy.ts`：未ログインは `/login` へ。削除済みの実排除は Node 側 `getCurrentUser`（DBでセッションが消えているため弾く）。`/setup` と招待関連は未ログインでも開ける。

### 5.4 招待・設定フロー
- 管理画面「招待」：入力 = `login_id`・氏名・部署・権限・メール（任意）。
- 作成：`app_users`（`password_hash=NULL`＝招待中）＋ `user_invites` トークン発行。
- 配布：
  - メールあり → `POST` 側で設定用リンク `http://<host>/setup?token=...` を**Gmail APIで自動送信**。
  - メールなし → 管理画面にそのリンクの**QRコード**を表示（印刷可）。
- `/setup?token=...`：トークン検証（有効・未使用・未期限切れ）→ 本人がパスワード作成 → `password_hash` 設定・`used_at` 記録 → そのままログイン（セッション発行）。
- 再招待：新しいトークンを発行して再送／再QR。

### 5.5 認証API
- `POST /api/auth/login`：`{ loginId, password }` 検証 → `createSession` → Cookie。失敗401。共通パスワードのロジックは削除。
- `POST /api/auth/logout`：セッション削除＋Cookie消去。
- `GET /api/auth/me`：現在のユーザー情報。
- `POST /api/invite/accept`：`{ token, newPassword }`（/setup から）。
- `POST /api/account/password`：`{ currentPassword, newPassword }`（本人のパスワード変更）。

### 5.6 ユーザー管理API（admin のみ）
- `GET /api/admin/users`：一覧（ハッシュは返さない。状態・最終ログインを含む）。
- `POST /api/admin/users`：招待（上記フロー）。メールありなら送信、なしなら招待リンク/QR用トークンを返す。
- `PATCH /api/admin/users/[id]`：権限・氏名・部署・メール・`disabled` 更新、またはパスワードリセット（再招待）。
- `DELETE /api/admin/users/[id]`：削除。
- 安全策：**自分自身の削除・無効化・降格は不可**、**最後の管理者を削除/降格/無効化できない**。

### 5.7 画面
- `/login`：**ログインID＋パスワード**。
- `/setup`：招待リンクから開く。パスワード作成フォーム。
- `/admin/users`（admin のみ）：一覧表（ログインID／氏名／部署／メール／権限／ログイン情報／編集）＋「招待」フォーム。QR表示モーダル。admin 以外は入れない。
- 既存ヘッダに、ログイン中の表示名・ログアウト・（adminなら）ユーザー管理への導線。本人のパスワード変更。

### 5.8 初期管理者（ブートストラップ）と移行
- 起動時のスキーマ冪等適用のタイミングで、**admin が1人もいなければ** `.env` の `ADMIN_INIT_ID` / `ADMIN_INIT_PASSWORD` から管理者を1件作る（作成後 env は消してよい）。
- 切替手順：デプロイ → 管理者（おなつさん）でログイン → ユーザー管理画面から社員を招待（メール or QR）→ 周知。
- `EDIT_PASSWORD` / `VIEW_PASSWORD` は廃止。`SESSION_SECRET` は必須（既存 `.env` に設定済み）。
- `.env.example` と `docs/DEPLOY-DOCKER.md` を更新（`ADMIN_INIT_*`・メール送信設定・共通パスワード削除・切替手順）。

## 6. ユーザー側で用意が必要なもの
- **メール招待を使う場合のみ**：送信用のメールアカウント（会社のGmail等）の認可情報。これを `.env` に設定する。
  - 未設定でも**QR方式で全員を招待できる**ので、メール送信は後から足すことも可能。
- 本人のスマホは招待受け取り・利用とも**社内Wi-Fi接続**が必要（社内のみ運用のため）。

## 7. テスト（node --test）
- パスワード：ハッシュ→検証（誤りは落ちる）。
- セッション：発行→`getCurrentUser` が本人／改ざん・期限切れ・セッション削除後は `null`。
- 招待：トークン発行→accept でパスワード設定・used 記録／使用済み・期限切れ・不正トークンは拒否。
- 認可：`view` は編集API不可、`edit` はユーザー管理API不可、`admin` のみ可。
- ユーザーCRUD：招待・重複（login_id/email）エラー・権限変更・リセット・削除で即ログアウト。
- 締め出し防止：最後の管理者・自分自身を削除/降格できない。

## 8. builder に委ねる細部
- パスワード最低条件、招待トークン有効期限（既定7日）、セッション有効期限（既定90日）の具体値。
- 起動時スキーマ適用の実装箇所（DBヘルパ初回呼び出し時に一度だけ `ensureAuthSchema()` 等）。
- Gmail API 送信の実装詳細（認可方式）。未設定時はメール送信を無効化しQRのみで回す。
- QRライブラリの選定（`qrcode` 等）と表示形式（SVG/PNG）。
- 画面の文言・レイアウト（既存デザインに合わせる）。
