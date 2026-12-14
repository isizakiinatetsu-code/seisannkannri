# ログイン機能（ユーザーアカウント＋招待）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 共通パスワードを廃止し、一人ひとりのアカウント（専用ログインID＋パスワード）・招待（メール/QR）・権限管理・管理画面を備えた認証に置き換える。

**Architecture:** DBに `app_users` / `user_invites` / `user_sessions` を追加（起動時に冪等適用）。パスワードは Node 標準 `crypto.scrypt`。ログイン状態はサーバー側セッション表で保持し、Cookieには署名付きセッションIDのみを入れる（削除＝即ログアウト）。認可の本体は Node 側（APIルート）で `getCurrentUser` が毎回DBを引いて行う。新しい画面（ログイン/設定/管理）は刷新デザインの共通トークンで作る。

**Tech Stack:** Next.js 16（standalone, Node runtime）/ React 19 / TypeScript / pg / Tailwind v4 / 標準 `node:crypto` / `qrcode`（QR生成）/ 既存 `googleapis`（招待メール送信）。

**Spec:** `docs/superpowers/specs/2026-12-14-user-accounts-design.md`（デザイン方針の見本: `docs/design/redesign-mock.html`）

## Global Constraints

- 既存データ（deliveries 等）を破壊しない。スキーマ追加は全て `create table if not exists` / `add column if not exists`。
- パスワードは平文保存禁止。パスワードそのものをメール本文・QRに載せない（載せるのは一度きりの設定用リンク）。
- Cookie は社内LAN/HTTP運用のため `secure: process.env.COOKIE_SECURE !== 'false'`（既存踏襲）。`SESSION_SECRET` は必須。
- `proxy.ts` は Edge 前提で pg を使わない。削除済みユーザーの実排除は Node 側 `getCurrentUser`（DBでセッションが消える）で行う。
- 追加依存は `qrcode` のみ。メール送信は既存 `googleapis` を使う。
- 実装前に該当する `node_modules/next/dist/docs/` ガイドを読む（AGENTS.md）。テストは `node --test`。
- 文言はセンテンスケース・日本語既存トーンに合わせる。権限値は `'admin' | 'edit' | 'view'` 固定。

## Review Focus

- **最後の管理者の締め出し**：唯一の admin を削除/降格/無効化しようとした時に拒否されること（Task 5 のテストで固定）。
- **自分自身の削除/降格/無効化**：操作者本人に対しては拒否されること（Task 5）。
- **招待トークンの再利用・期限切れ・改ざん**：使用済み/期限切れ/存在しないトークンで password 設定が拒否されること（Task 3・Task 7）。
- **ログインID/メールの重複**：重複登録が 409 で弾かれること。メールは任意（NULL 複数可）で、NULL同士は重複にならないこと（Task 4）。
- **セッション失効の即時性**：ユーザー削除・無効化後、既存セッションの `getCurrentUser` が `null` を返すこと（Task 5）。

---

### Task 1: デザイン共通土台（トークン＋基本クラス）

**Files:**
- Modify: `app/globals.css`

**Interfaces:**
- Produces: CSS変数（`--navy #0d2c66`, `--accent #2563eb`, `--surface`, `--line`, `--t1/-t2/-t3`, 状態色 `--ok-* / --warn-* / --late-*`）と、新画面で使う基本クラス（`.auth-card`, `.field`, `.btn-primary`, `.badge-*`）。`docs/design/redesign-mock.html` の配色・角丸・境界線に合わせる。

- [ ] **Step 1: `app/globals.css` の `:root` に刷新トークンを追加**（既存 `--navy` 等は見本の値へ更新。既存クラスは壊さない）。
- [ ] **Step 2: 新画面用の最小クラス（カード・入力・主ボタン・バッジ）を追記**。インラインTailwindでも可だが、ログイン/設定/管理で共通利用するものだけ定義。
- [ ] **Step 3: ビルド確認** — Run: `npm run build` / Expected: Compiled successfully。
- [ ] **Step 4: Commit** — `git commit -m "デザイン共通土台: 刷新カラートークンと基本クラス"`

---

### Task 2: パスワードのハッシュ化（scrypt）

**Files:**
- Create: `lib/password.ts`
- Test: `lib/password.test.ts`

**Interfaces:**
- Produces: `hashPassword(plain: string): Promise<string>`（`scrypt$<saltB64>$<hashB64>`）、`verifyPassword(plain: string, stored: string): Promise<boolean>`（`crypto.timingSafeEqual`）。

- [ ] **Step 1: 失敗するテストを書く** — `lib/password.test.ts`
```
test('hash→verify は正しいパスワードで true', …)        // await verifyPassword(p, await hashPassword(p)) === true
test('verify は誤ったパスワードで false', …)
test('hash は毎回異なる（ソルトが効く）', …)              // 2回のhashが不一致
test('壊れた保存値では false（例外を投げない）', …)
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test lib/password.test.ts` / Expected: FAIL（未実装）
- [ ] **Step 3: `lib/password.ts` を実装**（`node:crypto` の `scrypt`/`randomBytes`/`timingSafeEqual`。長さ不一致は false）。
- [ ] **Step 4: 成功を確認** — Run: `node --test lib/password.test.ts` / Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "パスワードのscryptハッシュ化"`

---

### Task 3: セッション/招待トークンの署名（純ロジック）

**Files:**
- Modify: `lib/session.ts`
- Test: `lib/session.test.ts`

**Interfaces:**
- Produces: `signToken(payload: string, maxAgeSec: number): Promise<string>`（`payload.exp.hmac`）、`verifyToken(token): Promise<string | null>`（payload 部を返す／改ざん・期限切れは null）。既存 `signSession/verifySession` は内部をこれに寄せるか、置換（呼び出し側は Task 6 で更新）。`timingSafeEqual` は流用。
- Consumes: `SESSION_SECRET`（必須。未設定はエラー）。

- [ ] **Step 1: 失敗するテスト** — `lib/session.test.ts`
```
test('signToken→verifyToken は元の payload を返す', …)
test('改ざんされた署名は null', …)
test('期限切れ(exp過去)は null', …)
test('形式不正(ドット数違い)は null', …)
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test lib/session.test.ts` / Expected: FAIL
- [ ] **Step 3: `lib/session.ts` に `signToken/verifyToken` を実装**（既存HMAC方式を一般化。payloadは任意文字列＝セッションID等）。
- [ ] **Step 4: 成功を確認** — Run: `node --test lib/session.test.ts` / Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "セッション/招待トークンの署名ロジック"`

---

### Task 4: スキーマ＋起動時冪等適用＋初期管理者

**Files:**
- Modify: `db/init/01_schema.sql`
- Create: `lib/authSchema.ts`

**Interfaces:**
- Produces: `ensureAuthSchema(): Promise<void>`（`app_users`/`user_invites`/`user_sessions` を `create table if not exists`。1プロセス1回ガード。admin が0人なら `.env` の `ADMIN_INIT_ID`/`ADMIN_INIT_PASSWORD` から1件作成）。
- Consumes: `lib/db`（`query/one/run`）、`lib/password.hashPassword`。
- スキーマは spec §5.1 の通り。`app_users.email` は `unique`（NULL複数可）、`password_hash` は NULL可（招待中）、`last_login_at`。`user_invites(token pk, user_id, expires_at, used_at)`。`user_sessions(id pk, user_id, expires_at)`、`on delete cascade`。

- [ ] **Step 1: `db/init/01_schema.sql` に3テーブルを追記**（新規インストール用）。
- [ ] **Step 2: `lib/authSchema.ts` を実装**（冪等 CREATE＋初期admin。`ensureAuthSchema` は Task 5/6 の入口で一度呼ぶ）。
- [ ] **Step 3: 型チェック＆ビルド** — Run: `npx tsc --noEmit` then `npm run build` / Expected: エラーなし。
- [ ] **Step 4: Commit** — `git commit -m "認証スキーマと起動時の冪等適用・初期管理者"`

> 注: DB実行を伴う検証は Task 14 のスモーク（docker compose 起動→admin自動作成→ログイン）で行う。

---

### Task 5: ユーザー/セッション/招待のデータ層＋認可ガード

**Files:**
- Create: `lib/users.ts`
- Create: `lib/authz.ts`
- Test: `lib/authz.test.ts`

**Interfaces:**
- Produces（`lib/users.ts`、戻り値はハッシュを含めない公開型 `AppUser = {id, loginId, email, displayName, department, role, disabled, lastLoginAt}`）:
  - `createUser(input): Promise<AppUser>`（login_id/email 重複は `DuplicateError` を投げる）
  - `getUserByLoginId(loginId): Promise<(AppUser & {passwordHash}) | null>`、`getUserById(id)`、`listUsers(): Promise<AppUser[]>`
  - `updateUser(id, patch): Promise<AppUser>`、`setPassword(id, hash)`、`deleteUser(id)`、`setDisabled(id, bool)`、`countAdmins(): Promise<number>`、`touchLastLogin(id)`
  - sessions: `createSession(userId, maxAgeSec): Promise<{id}>`、`getSessionUser(sessionId): Promise<AppUser | null>`（disabled/期限切れ/存在しない→null）、`deleteSession(id)`、`deleteUserSessions(userId)`
  - invites: `createInvite(userId, ttlSec): Promise<{token}>`、`consumeInvite(token): Promise<{userId} | null>`（未使用・未期限切れのみ。成功時 used_at 記録）
- Produces（`lib/authz.ts`、純関数）:
  - `roleRank(role): number`、`assertCanModifyTarget(actor: AppUser, target: AppUser, adminCount: number, change: {disable?:boolean; role?:Role; delete?:boolean}): void`（違反で `ForbiddenError`）。規則: 自分自身の delete/disable/降格を禁止、最後の admin の delete/disable/降格を禁止。
- Consumes: `lib/db`、`lib/session.signToken/verifyToken`。

- [ ] **Step 1: 失敗するテスト（純ロジック）** — `lib/authz.test.ts`
```
test('roleRank: admin>edit>view', …)
test('最後のadminを降格→Forbidden', …)        // adminCount=1, change.role='edit'
test('最後のadminを削除/無効化→Forbidden', …)
test('自分自身の削除→Forbidden', …)           // actor.id===target.id
test('admin複数なら他adminの降格はOK', …)      // adminCount=2 で例外なし
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test lib/authz.test.ts` / Expected: FAIL
- [ ] **Step 3: `lib/authz.ts` を実装**（純関数）。
- [ ] **Step 4: 成功を確認** — Run: `node --test lib/authz.test.ts` / Expected: PASS
- [ ] **Step 5: `lib/users.ts` を実装**（SQL。`DuplicateError`/`ForbiddenError` を `lib/errors.ts` か users 内で定義・export）。
- [ ] **Step 6: 型チェック** — Run: `npx tsc --noEmit` / Expected: エラーなし。
- [ ] **Step 7: Commit** — `git commit -m "ユーザー/セッション/招待データ層と認可ガード"`

---

### Task 6: 認可ヘルパ（getCurrentUser / requireX）

**Files:**
- Modify: `lib/auth.ts`
- Modify: `proxy.ts`

**Interfaces:**
- Produces: `getCurrentUser(req): Promise<AppUser | null>`（Cookie→`verifyToken`→`getSessionUser`）、`requireUser(req)`/`requireEdit(req)`/`requireAdmin(req)`（不許可で `NextResponse`(401/403) を返し、OKで `{user}` か null-deny パターン）。既存 `requireEditRole` は `requireEdit` に委譲して互換維持（既存の書き込みAPIは無改修で動く）。`getRoleFromRequest` は user.role を返すよう内部変更。
- Consumes: `lib/users.getSessionUser`、`lib/session.verifyToken`、`AUTH_COOKIE`。
- `proxy.ts`: 認証不要パスに `/setup` と `/api/invite` を追加。未ログインは従来どおり `/login` へ（署名のみ検証。DBは引かない）。

- [ ] **Step 1: 失敗するテスト** — `lib/auth.test.ts`（`lib/users` をモック: `node:test` の `mock.method`）
```
test('有効セッション→getCurrentUser が user を返す', …)
test('セッション削除後→null', …)               // getSessionUser が null
test('requireEdit: view ユーザーは403', …)
test('requireAdmin: edit ユーザーは403', …)
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test lib/auth.test.ts` / Expected: FAIL
- [ ] **Step 3: `lib/auth.ts` を実装**（互換 `requireEditRole` 維持）。`proxy.ts` のパス許可を更新。
- [ ] **Step 4: 成功を確認＆型/ビルド** — Run: `node --test lib/auth.test.ts` then `npx tsc --noEmit` / Expected: PASS / エラーなし。
- [ ] **Step 5: Commit** — `git commit -m "getCurrentUser と requireUser/Edit/Admin（既存requireEditRole互換）"`

---

### Task 7: 認証API（login/logout/me）＋招待受諾/本人パスワード変更

**Files:**
- Modify: `app/api/auth/login/route.ts`, `app/api/auth/logout/route.ts`, `app/api/auth/me/route.ts`
- Create: `app/api/invite/accept/route.ts`, `app/api/account/password/route.ts`
- Test: `app/api/auth/login.test.ts`（`lib/users`/`lib/password` をモック）

**Interfaces:**
- `POST /api/auth/login` `{loginId, password}` → 検証（`getUserByLoginId`＋`verifyPassword`、disabled拒否、password_hash NULL は「招待中」で拒否）→ `createSession`＋Cookie→`{role, displayName}`。失敗401。成功時 `touchLastLogin`。共通パスワードのロジックは削除。
- `POST /api/auth/logout` → `deleteSession`＋Cookie消去。
- `GET /api/auth/me` → `getCurrentUser` の公開情報。
- `POST /api/invite/accept` `{token, newPassword}` → `consumeInvite`→`setPassword`→`createSession`（自動ログイン）。無効トークンは400。
- `POST /api/account/password` `{currentPassword, newPassword}`（要ログイン）→ 現行照合→更新。

- [ ] **Step 1: 失敗するテスト** — `app/api/auth/login.test.ts`
```
test('正しいID/PWで200・Set-Cookie', …)
test('誤りで401', …)
test('無効化ユーザーは401', …)
test('招待中(ハッシュ未設定)は401', …)
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test app/api/auth/login.test.ts` / Expected: FAIL
- [ ] **Step 3: 各APIを実装**。
- [ ] **Step 4: 成功＆型/ビルド** — Run: `node --test app/api/auth/login.test.ts` then `npx tsc --noEmit` / Expected: PASS / エラーなし。
- [ ] **Step 5: Commit** — `git commit -m "認証API刷新（login/logout/me）と招待受諾・本人PW変更"`

---

### Task 8: 管理API（ユーザーCRUD）＋招待メール/QR

**Files:**
- Create: `app/api/admin/users/route.ts`（GET一覧 / POST招待）, `app/api/admin/users/[id]/route.ts`（PATCH / DELETE）
- Create: `lib/email.ts`（`sendInviteEmail(to, link): Promise<{ok:boolean; reason?:string}>`。未設定時は `{ok:false, reason:'not-configured'}` で握りつぶす＝例外にしない）
- Modify: `package.json`（`qrcode` 追加）
- Test: `app/api/admin/users.test.ts`（`lib/users`/`lib/authz`/`lib/email` をモック）

**Interfaces:**
- 全て `requireAdmin`。
- `POST /api/admin/users` `{loginId, displayName, department, role, email?}` → `createUser`＋`createInvite`。`email` あり→`sendInviteEmail`（失敗はログのみ）。応答に設定用リンクと **QRのデータURL**（`qrcode` で生成）を返す（メール無/送信失敗時は画面でQR表示に使う）。重複は409。
- `PATCH /api/admin/users/[id]` → `assertCanModifyTarget` を通してから role/displayName/department/email/disabled 更新、またはパスワードリセット（＝新しい招待トークン発行＋任意でメール/QR）。
- `DELETE /api/admin/users/[id]` → `assertCanModifyTarget`（delete）後 `deleteUser`。
- メール送信は `googleapis`（Gmail API）。認可情報の環境変数が無ければ送信無効（QRで回る）。

- [ ] **Step 1: 失敗するテスト** — `app/api/admin/users.test.ts`
```
test('admin以外は403', …)
test('POSTでユーザー作成＋招待トークン・QR返却', …)
test('login_id重複で409', …)
test('最後のadmin降格は400/403（authzのForbiddenを変換）', …)
test('メール未設定でも作成は成功しQRを返す', …)
```
- [ ] **Step 2: 失敗を確認** — Run: `node --test app/api/admin/users.test.ts` / Expected: FAIL
- [ ] **Step 3: `lib/email.ts` と両ルートを実装、`qrcode` を追加（`npm install qrcode` ＋型 `@types/qrcode` devDep）**。
- [ ] **Step 4: 成功＆型/ビルド** — Run: `node --test app/api/admin/users.test.ts` then `npx tsc --noEmit` / Expected: PASS / エラーなし。
- [ ] **Step 5: Commit** — `git commit -m "管理API（ユーザーCRUD）と招待メール/QR"`

---

### Task 9: ログイン画面（新デザイン・ID＋パスワード）

**Files:**
- Modify: `app/login/page.tsx`

**Interfaces:**
- Consumes: `POST /api/auth/login`、Task 1 の共通トークン/クラス。
- 変更: パスワード1欄 → **ログインID欄＋パスワード欄**。`autocomplete` は `username`/`current-password`。`next` のサニタイズは現行踏襲。見た目は刷新デザイン。

- [ ] **Step 1: 実装**（ID＋PW送信、エラー表示、刷新スタイル）。
- [ ] **Step 2: ビルド＆目視** — Run: `npm run build` / Expected: success。ブラウザでレイアウト確認。
- [ ] **Step 3: Commit** — `git commit -m "ログイン画面: ID＋パスワード・新デザイン"`

---

### Task 10: 設定画面（招待リンクからパスワード作成）

**Files:**
- Create: `app/setup/page.tsx`

**Interfaces:**
- Consumes: `POST /api/invite/accept`。URL `?token=...` を読み、パスワード作成（確認入力つき）→成功で `/` へ。無効/期限切れトークンは明確なエラー表示。

- [ ] **Step 1: 実装**（最低文字数チェック、確認一致、刷新スタイル）。
- [ ] **Step 2: ビルド＆目視** — Run: `npm run build` / Expected: success。
- [ ] **Step 3: Commit** — `git commit -m "設定画面: 招待からパスワード作成"`

---

### Task 11: ユーザー管理画面（一覧＋招待＋QR）

**Files:**
- Create: `app/admin/users/page.tsx`
- Create: `components/UserManager.tsx`（必要なら分割）

**Interfaces:**
- Consumes: `/api/admin/users`（GET/POST）、`/api/admin/users/[id]`（PATCH/DELETE）、`/api/auth/me`（admin判定）。
- 一覧列: **ログインID／氏名／部署／メール／権限／ログイン情報（状態＋最終ログイン）／編集**。招待フォーム（ID・氏名・部署・権限・メール任意）。送信後、メール無/未送信なら**QRをモーダル表示**（印刷ボタン）。各行: 権限変更・再招待(QR/メール)・パスワードリセット・無効化・削除。admin 以外がアクセスしたら `/` へ。

- [ ] **Step 1: 実装**（表・フォーム・QRモーダル、状態バッジ、刷新スタイル）。
- [ ] **Step 2: ビルド＆目視** — Run: `npm run build` / Expected: success。
- [ ] **Step 3: Commit** — `git commit -m "ユーザー管理画面: 一覧・招待・QR・権限操作"`

---

### Task 12: ヘッダ導線（表示名・ログアウト・管理リンク・PW変更）

**Files:**
- Modify: `app/page.tsx`（既存ヘッダ周辺。最小限）
- Create: `app/account/password/page.tsx`（本人パスワード変更）

**Interfaces:**
- Consumes: `/api/auth/me`、`/api/auth/logout`、`/api/account/password`。ログイン中の表示名表示、ログアウト、admin には「ユーザー管理」への導線、本人のパスワード変更ページ。既存ヘッダの崩れに注意（全面刷新は計画B）。

- [ ] **Step 1: 実装**（最小の導線追加）。
- [ ] **Step 2: ビルド＆目視** — Run: `npm run build` / Expected: success。
- [ ] **Step 3: Commit** — `git commit -m "ヘッダ導線と本人パスワード変更ページ"`

---

### Task 13: 共通パスワード廃止・環境変数・手順書

**Files:**
- Modify: `.env.example`, `docs/DEPLOY-DOCKER.md`, `docker-compose.lan.yml`（必要時）

**Interfaces:**
- `EDIT_PASSWORD`/`VIEW_PASSWORD` を削除（参照も除去）。`SESSION_SECRET` 必須、`ADMIN_INIT_ID`/`ADMIN_INIT_PASSWORD`、メール送信用の環境変数（Gmail）を追記。切替手順（起動→admin自動作成→ログイン→社員招待）を記載。

- [ ] **Step 1: 参照除去と env/手順の更新**（`EDIT_PASSWORD`/`VIEW_PASSWORD` の残存が無いこと）。
- [ ] **Step 2: 確認** — Run: `grep -r "EDIT_PASSWORD\|VIEW_PASSWORD" --include=*.ts .` / Expected: 一致なし（docs の履歴記述を除く）。`npm run build` success。
- [ ] **Step 3: Commit** — `git commit -m "共通パスワード廃止・環境変数と手順書更新"`

---

### Task 14: 結合スモーク（docker compose・一度きり手動）

**Files:** （コード変更なし。手順実行）

- [ ] **Step 1: `.env` に `SESSION_SECRET`・`ADMIN_INIT_ID`・`ADMIN_INIT_PASSWORD`（＋必要ならメール設定）を用意**。
- [ ] **Step 2: `docker compose -f docker-compose.lan.yml up -d --build` → 起動・ヘルス確認**。
- [ ] **Step 3: admin 自動作成を確認→ `/login` でログイン→ `/admin/users` で「QR招待」ユーザーを1件作成→設定リンクでパスワード作成→そのユーザーでログイン**。
- [ ] **Step 4: 無効化/削除したユーザーが即座に弾かれること（API 401）を確認**。
- [ ] **Step 5: 全テスト** — Run: `node --test` / Expected: 全PASS。`npm run build` success。
