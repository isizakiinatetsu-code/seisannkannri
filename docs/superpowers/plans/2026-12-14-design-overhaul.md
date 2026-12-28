# 既存画面デザイン刷新（計画B） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 既存の全画面を、承認済みの「業務系」デザイン（紺＋青、SVG線アイコン、淡いバッジ、絵文字・黄色なし）に、挙動を一切変えずに統一する。

**Architecture:** 共通基盤（`lib/icons.ts` のアイコン定義＋`components/Icon.tsx`＋`app/globals.css` の共通クラス）を Task 1 で用意し、以降の各タスクで画面ごとにマークアップへ適用する。レイアウト・ロジック・props・ハンドラは原則そのまま、見た目の言語（色・アイコン・境界・ボタン・丸み）だけを差し替える。詳細画面（`DeliveryModal`）だけは中央モーダル→全高の左右分割（伝票ビューア＋詳細ドロワー）に作り替えるが、アップロード／削除／PDF 等のハンドラはすべて維持する。視覚は実機ブラウザ確認で担保し、絵文字・黄色の再混入だけは自動ガードテストで防ぐ。

**Tech Stack:** Next.js 16 (App Router) / React 19 / TypeScript / Tailwind v4 / `node --test`（純ロジック＋ソースのガード）。

**Spec:** `docs/superpowers/specs/2026-12-14-design-overhaul-design.md`（見本: `docs/design/redesign-screens-v2.html`、原型: `docs/design/redesign-mock.html`）。

**Base branch:** 本計画は `claude/user-accounts`（計画A・PR #164）の上に積む。`app/page.tsx` のロール別ナビ（ユーザー管理／パスワード変更／ログアウト）など計画Aの導線を前提とするため。

## Global Constraints

- **既存 Tailwind v4 と Task 1 の刷新トークンの上に積む**。`app/globals.css` の `:root` 既存トークン（`--navy #0d2c66` / `--accent-blue #2563eb` / `--bg-app` / `--surface` / `--line` / `--t1/-t2/-t3` / `--ok-* --warn-* --late-*` / `--radius`）はフォークせず利用・拡張する。
- **挙動・データ・APIを変えない**。表示するデータ、押せる操作、呼ぶエンドポイント、state、props、イベントハンドラの名前と型は現状維持。OCR・認証ロジックには触れない。
- **アイコンライブラリの新規依存を入れない**。アイコンは自前インラインSVG（`lib/icons.ts` ＋ `components/Icon.tsx`）に統一する。
- **配色は見本どおり**: 紺 `#0d2c66` / アクセント青 `#2563eb`。**黄色 `#f5c000` は全廃**。`#d97706` の濃いアンバー塗りは淡い warn トークン（`--warn-bg`/`--warn-tx`）か青に寄せる。
- **レスポンシブの `md:`/`lg:` 構造を保つ**。スマホ幅（375px）で必ず確認する。
- **既存テストは緑のまま**（挙動不変）。各画面タスクはソースの「絵文字・黄色なし」ガードを1件追加して赤→緑にする。
- 変更は `app/page.tsx` と `components/*.tsx`、`app/globals.css`、新規 `lib/icons.ts`・`components/Icon.tsx`、`tests/` のみ。`lib/`（icons 以外）・`app/api/`・DB・`middleware`(proxy.ts) は変更しない。

## Review Focus

- **混んだ日の月カレンダー（1日10件以上）**: 先頭数件＋「他N件 / ＋N件」が実測行高で畳まれ、セルからはみ出さない。`MonthView` の `maxFit`/`maxShow` ロジック（`CalendarView.tsx:215-299`）を壊さないこと。→ Task 3 で手動確認（混雑日を含む月）。
- **スマホ幅（375px）**: 全タブ（カレンダー月/週/日・検索・伝票・写真）とボトムナビ、そして作り替えた詳細（縦積み＝伝票ビューア上・詳細下）が崩れない。→ Task 3・Task 6・Task 9 で mobile ビューポート確認。
- **閲覧のみ(view)ロール**: 追加・編集・同期・重複・納入済み等の編集系が出ない（`canEdit` 分岐を一切変えない）。→ Task 2・Task 6 で `role='view'` 相当の表示確認。
- **詳細作り替え後の添付動作**: 発注書(PDF)・納入伝票・荷下ろし写真の 添付／削除／「ここで見る」・「開く」／「PDFで保存」が作り替え後も動く。→ Task 6 の手動確認チェックリスト。
- **印刷と画像保存の非回帰**: `globals.css` の `@media print`（`position:fixed` 解除）とカレンダー日表示の PNG 書き出し（`saveDayAsImage`, `CalendarView.tsx:584-821`、絵文字を描かない前提）がクラス変更後も崩れない。→ Task 3・Task 9 で確認。

---

## File Structure

- `lib/icons.ts`（新規）— アイコン名→SVG内側マークアップの純データ辞書。テストから import 可能（JSX/DOM 不要）。
- `components/Icon.tsx`（新規）— `lib/icons.ts` を読んで `<svg>` を描く表示専用コンポーネント。
- `app/globals.css`（変更）— 共通クラス（`.btn` 系・`.card`・`.chip`・`.seg`・`.icon-btn` 等）を追加。既存トークン・`@media print`・`.calendar-cell-event`・`.animate-slide-up` は保持。
- `tests/icons.test.ts`（新規）— アイコン辞書に必須名が揃い、各値が非空であることを検証。
- `tests/noLegacyChrome.test.ts`（新規）— ソースに禁止グリフ（絵文字一覧）と `#f5c000` が無いことを検証するヘルパ＋ファイル別ブロック。各画面タスクで1ブロックずつ追加。
- `app/page.tsx`（変更）— 骨格（サイドバー／トップバー／スマホヘッダー／ボトムナビ／今日サマリー／新着バー／納入遅れ・日程変更モーダル／ExportDialog）。
- `components/CalendarView.tsx`（変更）— 月／週／日。
- `components/ListView.tsx`・`components/SearchPanel.tsx`（変更）— 検索・一覧。
- `components/SlipGallery.tsx`・`components/ReceiptGallery.tsx`（変更）— 伝票・写真ギャラリー。
- `components/DeliveryModal.tsx`（作り替え）— 詳細＝全高の左右分割（左ビューア＋右ドロワー）。
- `components/DeliveryForm.tsx`（変更）— 追加・編集フォーム。
- `components/ContactPanel.tsx`・`components/NotificationPanel.tsx`・`components/DuplicateCheck.tsx`（変更）— 各パネル。
- `app/login`・`app/setup`・`app/admin/users`・`app/account/password`（整合性確認のみ）— 計画Aで新デザイン済み。Task 9 で共通クラス・トークンへ寄せ、ガード対象に含める。

---

### Task 1: 共通基盤（アイコン辞書・Iconコンポーネント・共通クラス・ガード土台）

**Files:**
- Create: `lib/icons.ts`, `components/Icon.tsx`, `tests/icons.test.ts`, `tests/noLegacyChrome.test.ts`
- Modify: `app/globals.css`

**Interfaces:**
- Produces:
  - `lib/icons.ts`: `export type IconName`（下記の必須名を含むユニオン）; `export const ICON_PATHS: Record<IconName, string>`（値は `<path .../>` 等の SVG 内側マークアップ文字列、`viewBox="0 0 24 24"` 前提、色は `currentColor`、塗りは `fill="none" stroke="currentColor"` の線画）; `export const ICON_NAMES: IconName[]`。
  - `components/Icon.tsx`: `export function Icon(props: { name: IconName; className?: string; size?: number }): JSX.Element` — `size` 既定 16、`<svg viewBox="0 0 24 24" width/height=size fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" className>` の中に `ICON_PATHS[name]` を `dangerouslySetInnerHTML` で描く（定数のみ・ユーザー入力なし）。
  - `tests/noLegacyChrome.test.ts`: `export function assertNoLegacyChrome(relPath: string): void` — `fs.readFileSync(path.join(process.cwd(), relPath),'utf8')` を読み、`BANNED_GLYPHS` のいずれか、または `/#f5c000/i` を含めば `assert.fail` に詳細（ファイル名・見つかった文字）を出す。`BANNED_GLYPHS` は本タスクで定義する明示配列。
- 必須 `IconName`（アプリ内の絵文字を網羅）: `calendar, search, receipt, camera, clock, calendar-repeat, phone, bell, repeat, download, refresh, spinner, plus, check, warning, edit, undo, document, paperclip, factory, tag, building, pin, user, worker, inbox, palette, close, chevron-left, chevron-right`。
- `BANNED_GLYPHS`（Task 1 で確定・以降不変）: `['📅','🔍','🧾','📷','⏰','📆','📞','🔔','🔁','📥','🔄','⏳','🎉','📦','📋','🕐','📄','📎','🏭','🏷','🏢','📍','🧑‍💼','🧑‍🔧','📭','🎨','✏️','↩','✓','⚠️']`。（`×` `‹` `›` `▲` `▼` は対象外＝builder が任意で SVG 化してよい。）

- [ ] **Step 1: ガードのテストを先に書く（赤）** — `tests/noLegacyChrome.test.ts` に `assertNoLegacyChrome` と `BANNED_GLYPHS` を実装し、まず現状の `app/page.tsx` に対して失敗することを確かめる仮テストを置く。

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
// assertNoLegacyChrome を定義（fs 読み込み＋BANNED走査）
test('guard catches current emoji in app/page.tsx', () => {
  assert.throws(() => assertNoLegacyChrome('app/page.tsx'));
});
```

- [ ] **Step 2: 実行して赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS（＝現状 app/page.tsx は禁止グリフを含むので `assert.throws` が成立）。ガードが実際に検出することの確認。
- [ ] **Step 3: アイコン辞書のテストを書く** — `tests/icons.test.ts`。

```ts
import { ICON_PATHS, ICON_NAMES } from '../lib/icons.ts';
const REQUIRED = ['calendar','search','receipt','camera','clock','calendar-repeat','phone','bell','repeat','download','refresh','spinner','plus','check','warning','edit','undo','document','paperclip','factory','tag','building','pin','user','worker','inbox','palette','close','chevron-left','chevron-right'];
test('all required icons exist and are non-empty', () => {
  for (const n of REQUIRED) { assert.ok(ICON_NAMES.includes(n), `missing ${n}`); assert.ok(ICON_PATHS[n]?.length > 0, `empty ${n}`); }
});
```

- [ ] **Step 4: 実行して赤を確認** — Run: `node --test tests/icons.test.ts` / Expected: FAIL（`lib/icons.ts` 未作成 → import エラー）。
- [ ] **Step 5: `lib/icons.ts` を実装** — 必須名すべてに線画 SVG マークアップを定義。見本 `redesign-screens-v2.html` のアイコンを基準に字形を選ぶ（字形選択は builder 判断）。
- [ ] **Step 6: 実行して緑を確認** — Run: `node --test tests/icons.test.ts` / Expected: PASS。
- [ ] **Step 7: `components/Icon.tsx` を実装** — 上記シグネチャ。
- [ ] **Step 8: `app/globals.css` に共通クラスを追加** — 既存 `:root`・`.auth-card`・`.field`・`.btn-primary`・`.badge*`・`@media print`・`.calendar-cell-event`・`.animate-slide-up`・`.scrollbar-hide` は残す。追加: `.btn`（高さ・角丸・境界の基本）、`.btn-ghost`（境界＋透明地のゴースト）、`.btn-danger`、`.card`（`--surface`＋`--line`＋`--radius`）、`.chip`（極薄1行チップ）、`.seg`/`.seg-active`（月週日・表示切替のセグメント）、`.icon-btn`（9×9 のアクション丸ボタン）。色はトークン参照のみ。
- [ ] **Step 9: 型とビルドの確認** — Run: `npx tsc --noEmit` / Expected: エラー0。Run: `node --test` / Expected: 全て PASS（既存＋新規2本）。
- [ ] **Step 10: Commit**

```bash
git add lib/icons.ts components/Icon.tsx app/globals.css tests/icons.test.ts tests/noLegacyChrome.test.ts
git commit -m "計画B Task1: 共通SVGアイコン辞書・Iconコンポーネント・共通クラス・混入ガード土台"
```

---

### Task 2: 骨格（`app/page.tsx`）

**Files:**
- Modify: `app/page.tsx`
- Test: `tests/noLegacyChrome.test.ts`（`app/page.tsx` ブロック追加）

**Interfaces:**
- Consumes: `Icon`（Task 1）, `ICON_*`, 共通クラス。
- 維持（変更禁止）: `Tab` 型と `tabItems`（ただし `icon:'📅'` 等の文字列は `IconName` へ置換してよい＝型は変えるが各 `id`/`label` と `setTab` 挙動は不変）、全 state・全ハンドラ（`handleExport`/`handleGsSync`/`openNotifications`/`handleLogout`/`loadOverdue`/`loadReschedules` ほか）、`canEdit`/`isAdmin` 分岐、`ExportDialog` の props と `onExport` 呼び出し、納入遅れ・日程変更モーダルの一覧ロジック。

- [ ] **Step 1: ガードブロックを追加（赤）** — `tests/noLegacyChrome.test.ts` に `test('app/page.tsx: no legacy chrome', () => assertNoLegacyChrome('app/page.tsx'))` を追加。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL（emoji 残存）。
- [ ] **Step 3: 骨格のマークアップを刷新** — サイドバー（絵文字→`<Icon>`、選択中は左の青バー、見出し `メニュー`/`ツール`、CTA「予定を追加」は青＝`.btn-primary`、黄色 `#f5c000` 廃止）、トップバー・iPadタブバー・スマホヘッダー（`.icon-btn`＋`<Icon>`）、ボトムナビ（`<Icon>`）、今日サマリー・新着お知らせバー・ローディング（`📦`→`spinner`/`inbox`）、`ExportDialog`（`📥`→`<Icon>`、ボタンを共通クラスへ）、納入遅れ／日程変更モーダル（`⏰`/`📆`/`🎉`/`🔄` 等→`<Icon>`、淡いバッジへ）。`#d97706` 塗りは warn トークンか青へ。すべて props・ハンドラ・分岐は不変。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — Run: `npx tsc --noEmit`（0）→ `npm run lint`（新規エラー0）→ `npm run build`（成功）。
- [ ] **Step 6: 実機確認（手動）** — ブラウザで PC 幅／スマホ幅（375px）を開き、サイドバー・ヘッダー・ボトムナビ・今日サマリー・書き出しダイアログ・納入遅れ／日程変更モーダルに絵文字・黄色が無く操作が全て残ることを確認（`role='view'` 相当で編集系が隠れることも）。所見をレジャーに記録。
- [ ] **Step 7: Commit**

```bash
git add app/page.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task2: 骨格(サイドバー/ヘッダー/ナビ/各モーダル)を刷新デザインへ"
```

---

### Task 3: カレンダー（`components/CalendarView.tsx`）月／週／日

**Files:**
- Modify: `components/CalendarView.tsx`
- Test: `tests/noLegacyChrome.test.ts`（ブロック追加）

**Interfaces:**
- Consumes: `Icon`, 共通クラス。
- 維持（変更禁止）: `Props`（`deliveries/onSelectDelivery/onDateClick/onVisibleMonthChange/canEdit`）、`MonthView` の実測行高＋`maxFit`/`maxShow` による「他N件」畳みロジック、スワイプ（`onTouchStart/End`）、`WeekView` の土日非表示ロジック、`DayView` のグループ化（`groupMode`）、`saveDayAsImage` の canvas 描画（絵文字を描かない現状を維持）、`HOLIDAYS`、`timeKey`。
- 見た目: 月＝色ドット＋品名の極薄チップ（現状を踏襲しつつ共通化・当日セルは淡い青地）、週＝同様、日＝`redesign-mock.html` のダッシュボード型（状態バッジは淡色へ、`#faeeda/#854f0b` の予定バッジは warn トークンに寄せてよい）。`DAY_GROUP_OPTIONS` の `🏭🏷🏢`、凡例トグルの `🎨`、空状態 `📭`、`📷画像で保存`、カード内 `📍`/`🧑‍💼`/`🧑‍🔧`、チップの `⚠️`、`✓`/`⚠️` バッジを `<Icon>` へ。

- [ ] **Step 1: ガードブロック追加（赤）** → `assertNoLegacyChrome('components/CalendarView.tsx')`。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: 月/週/日 のマークアップを刷新** — 上記方針。セグメント（月週日）を `.seg`、ナビ `‹ 今日 ›` の見た目を共通化。チップの `⚠️`（一部納入）は小さな `warning` アイコンへ。日ビューのグループ見出し・カード・バッジを刷新。`saveDayAsImage` のロジックは触らない（文字描画のまま）。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／`npm run lint`（新規エラー0）／`npm run build`（成功）。
- [ ] **Step 6: 実機確認（手動）** — (a) 混雑日を含む月で「他N件」が見切れない、(b) 週表示の土日出し分け、(c) 日表示の3グループ軸切替、(d) スマホ幅、(e) 「画像で保存」PNG が崩れない、(f) 印刷プレビューが全ページ出る。所見をレジャーに記録。
- [ ] **Step 7: Commit**

```bash
git add components/CalendarView.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task3: カレンダー(月/週/日)を刷新デザインへ"
```

---

### Task 4: 検索・一覧（`components/ListView.tsx` / `components/SearchPanel.tsx`）

**Files:**
- Modify: `components/ListView.tsx`, `components/SearchPanel.tsx`
- Test: `tests/noLegacyChrome.test.ts`（両ファイルのブロック追加）

**Interfaces:**
- 維持: `ListView`（`deliveries/onSelectDelivery`）と `SearchPanel`（`filters/onChange/onClose/onSearch?/total/vendors/projects/unloadLocations/onDirtyChange`）の props・挙動。検索の dirty 制御は不変。
- 見た目: 検索条件＝整った入力欄（`.field`、フォーカスで青枠）のカード。結果＝表形式（区分の色ドット＋淡い状態バッジ）。Excel/CSV はゴーストボタン（`.btn-ghost`）。絵文字を `<Icon>` へ。

- [ ] **Step 1: ガードブロック追加（赤）** → 2ファイル分 `assertNoLegacyChrome(...)`。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: 一覧と検索パネルを刷新** — 既存 props/ハンドラ維持。表・バッジ・入力・ボタンを共通クラスへ。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／lint（新規0）／build（成功）。
- [ ] **Step 6: 実機確認（手動）** — PC では右側常時表示の検索＋結果表、スマホでは検索→結果の開閉。条件クリア・絞り込み動作が不変。
- [ ] **Step 7: Commit**

```bash
git add components/ListView.tsx components/SearchPanel.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task4: 検索・一覧を刷新デザインへ"
```

---

### Task 5: 伝票・写真ギャラリー（`components/SlipGallery.tsx` / `components/ReceiptGallery.tsx`）

**Files:**
- Modify: `components/SlipGallery.tsx`, `components/ReceiptGallery.tsx`
- Test: `tests/noLegacyChrome.test.ts`（両ファイルのブロック追加）

**Interfaces:**
- 維持: 両者の `onOpenDelivery`（親の `openDeliveryById`）と内部のデータ取得・並び。
- 見た目: 同じカード／サムネイルの言語、細い境界、淡いバッジ。絵文字→`<Icon>`。

- [ ] **Step 1: ガードブロック追加（赤）** → 2ファイル分。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: 両ギャラリーを刷新** — props/取得ロジック維持、見た目のみ。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／lint（新規0）／build（成功）。
- [ ] **Step 6: 実機確認（手動）** — 伝票タブ・写真タブでサムネイル表示、カードから詳細が開く。スマホ幅。
- [ ] **Step 7: Commit**

```bash
git add components/SlipGallery.tsx components/ReceiptGallery.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task5: 伝票・写真ギャラリーを刷新デザインへ"
```

---

### Task 6: 予定の詳細の作り替え（`components/DeliveryModal.tsx` → 全高・左右分割）

**Files:**
- Modify: `components/DeliveryModal.tsx`
- Test: `tests/noLegacyChrome.test.ts`（ブロック追加）

**Interfaces:**
- 維持（変更禁止・最重要）: `Props`（`delivery/onClose/onMarkDelivered/onMarkPartial?/onRevertDelivered/onEdit/onSlipUploaded/canEdit`）、全アップロード系（`uploadSlips/uploadOrderFiles/uploadPhotos` と各 `handle*Upload`/`handle*Drop`、ドラッグ状態）、`handleDownloadPdf`（jsPDF）、`handleDeleteSlip`、`orders/photos/receipts` の振り分け（`isOrderFile/isReceiptPhoto/isPdfFile`）、`AttachmentCard`（「ここで見る」/「開く」/削除）、`Row`/`StatusBadge`、`getCategoryColor`、スリップ取得 `useEffect`。
- 作り替え（見た目・レイアウト）: 中央モーダルをやめ、オーバーレイ上の**全高・左右分割**にする（spec 既定＝別ルートにはしない）。
  - 左＝**伝票ビューア**: タブ `発注書` / `納入伝票` / `荷下ろし写真`（件数バッジ）＋大きなプレビュー＋サムネイル列。中身は既存 `orders`/`receipts`/`photos` と `AttachmentCard`（または同等の表示）で、アップロード用 `label`（ドロップゾーン）とそのハンドラをそのまま配置。
  - 右＝**詳細ドロワー**: 紺ヘッダー（`×`→`close` アイコン可）、状態＋区分、`Row` 群の項目、下部固定の操作（納入済み／一部納入／予定に戻す／編集／削除※編集/削除は `onEdit`＝フォーム側）。操作ボタンは `canEdit` 分岐・`onClose` 併用の現状を維持。
  - スマホ（`md:` 未満）＝**縦積み**（伝票ビューア上・詳細下）。`✏️`/`↩`/`✓`/`⚠️`/`📄`/`📎`/`📋`/`📅`/`🕐`/`🧑‍💼` を `<Icon>` へ。`#d97706`/`#dc2626`/`#16a34a` 塗りは意味を保ったまま（警告=warn/danger、済=success）淡色・トークン化を検討。

- [ ] **Step 1: ガードブロック追加（赤）** → `assertNoLegacyChrome('components/DeliveryModal.tsx')`。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: 左右分割へ作り替え** — 上記レイアウト。既存のアップロード／削除／PDF／状態変更ハンドラを**そのままの名前・呼び出し**で新レイアウトに結線する。新たな state は「選択中タブ」のみ追加可（例 `viewerTab: 'order'|'receipt'|'photo'`）。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／lint（新規0）／build（成功）。
- [ ] **Step 6: 実機確認（手動・必須チェックリスト）** — 予定を開く → (a) 3タブ切替＋プレビュー＋サムネイル、(b) 発注書PDF添付、(c) 納入伝票(画像/PDF)添付と「ここで見る」/「開く」、(d) 荷下ろし写真添付（カメラ起動）、(e) 削除、(f) 「PDFで保存」、(g) 納入済み／一部納入／予定に戻す／編集 が全て従来どおり動く、(h) `role='view'` で操作列が隠れる、(i) スマホ幅で縦積み。所見をレジャーに記録。
- [ ] **Step 7: Commit**

```bash
git add components/DeliveryModal.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task6: 予定の詳細を左右分割(伝票ビューア+詳細ドロワー)に作り替え"
```

---

### Task 7: 追加・編集フォーム（`components/DeliveryForm.tsx`）

**Files:**
- Modify: `components/DeliveryForm.tsx`
- Test: `tests/noLegacyChrome.test.ts`（ブロック追加）

**Interfaces:**
- 維持: props（`defaultDate?/initial?/onSave/onCancel/onDelete?/vendors/projects/unloadLocations`）、バリデーション・保存・削除・発注書ファイル選択の挙動。
- 見た目: 整った `.field` 入力、プライマリは青（`.btn-primary`）、キャンセル/削除は `.btn-ghost`/`.btn-danger`、絵文字なし。

- [ ] **Step 1: ガードブロック追加（赤）** → `assertNoLegacyChrome('components/DeliveryForm.tsx')`。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: フォームを刷新** — props/ハンドラ維持、入力・ボタンを共通クラスへ。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／lint（新規0）／build（成功）。
- [ ] **Step 6: 実機確認（手動）** — 追加・編集の保存、削除、発注書添付、日付既定値。スマホ幅。
- [ ] **Step 7: Commit**

```bash
git add components/DeliveryForm.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task7: 追加・編集フォームを刷新デザインへ"
```

---

### Task 8: 各パネル（`ContactPanel` / `NotificationPanel` / `DuplicateCheck`）

**Files:**
- Modify: `components/ContactPanel.tsx`, `components/NotificationPanel.tsx`, `components/DuplicateCheck.tsx`
- Test: `tests/noLegacyChrome.test.ts`（3ファイルのブロック追加）

**Interfaces:**
- 維持: `ContactPanel`（`date/canEdit/onClose/onSaved` と `formatContact` エクスポート）、`NotificationPanel`（`onClose/onSelect`）、`DuplicateCheck`（`onClose/onSelectDelivery`）の props・挙動。
- 見た目: 同じカード／ボタンの言語に統一、絵文字→`<Icon>`、`#d97706` 塗りは warn/青へ。

- [ ] **Step 1: ガードブロック追加（赤）** → 3ファイル分。
- [ ] **Step 2: 赤を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: FAIL。
- [ ] **Step 3: 3パネルを刷新** — props/ハンドラ維持、見た目のみ。
- [ ] **Step 4: 緑を確認** — Run: `node --test tests/noLegacyChrome.test.ts` / Expected: PASS。
- [ ] **Step 5: 型・lint・ビルド** — `npx tsc --noEmit`（0）／lint（新規0）／build（成功）。
- [ ] **Step 6: 実機確認（手動）** — 連絡先の保存、新着お知らせから詳細を開く、重複チェックの一覧と選択。スマホ幅。
- [ ] **Step 7: Commit**

```bash
git add components/ContactPanel.tsx components/NotificationPanel.tsx components/DuplicateCheck.tsx tests/noLegacyChrome.test.ts
git commit -m "計画B Task8: 連絡先・お知らせ・重複チェックのパネルを刷新デザインへ"
```

---

### Task 9: 認証画面との整合・全域ガード・総仕上げ

**Files:**
- Modify（必要なら）: `app/login/page.tsx`, `app/setup/page.tsx`, `app/admin/users/page.tsx`, `app/account/password/page.tsx`
- Test: `tests/noLegacyChrome.test.ts`（残りファイルのブロック＋全域スキャン）

**Interfaces:**
- 計画Aの認証画面は既に新デザイン。本タスクは共通トークン・共通クラスと齟齬が無いか突き合わせ、必要なら寄せる（**認証ロジックは触らない**）。
- 全域ガード: `app/page.tsx` と `components/*.tsx`（＋認証4画面）を列挙し、各 `assertNoLegacyChrome` が緑であることを一括検証するテストを確定させる。

- [ ] **Step 1: 認証4画面のガードブロックを追加** — 現状で既に緑なら PASS、残存があれば寄せてから緑に。
- [ ] **Step 2: 全域確認** — Run: `node --test`（全テスト）/ Expected: 全 PASS（既存ロジック＋`icons`＋全ファイルの `noLegacyChrome`）。
- [ ] **Step 3: 型・lint・ビルド（全体）** — `npx tsc --noEmit`（0）／`npm run lint`（新規エラー0）／`npm run build`（成功）。
- [ ] **Step 4: 実機フル確認（手動）** — PC幅・スマホ幅（375px）で、カレンダー月/週/日・検索・伝票・写真・詳細ドロワー・各フォーム・各パネル・認証画面を一巡し、絵文字・黄色の残りと崩れが無いこと、全操作が従来どおりであることを確認。印刷と「画像で保存」も確認。所見をレジャーに記録。
- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "計画B Task9: 認証画面との整合・全域ガード・総仕上げ"
```

---

## Self-Review

**1. Spec coverage** — 骨格=Task2 / カレンダー=Task3 / 一覧・検索=Task4 / ギャラリー=Task5 / 詳細作り替え=Task6 / フォーム=Task7 / 各パネル=Task8 / 認証整合=Task9 / 共通トークン・アイコン・共通クラス=Task1。spec §7 の各確定項目（サイドバー左青バー・CTA青・カレンダー極薄チップ・日表示ダッシュボード・検索の表＋淡バッジ・詳細の左右分割・ギャラリー・フォーム・パネル）に担当タスクあり。spec §8 の builder 委任（アイコン字形=Task1、クラス移行詳細=各タスク、「＋N件」件数=Task3、オーバーレイ全高分割=Task6 既定、スマホ縦積み=Task6 既定）も反映。

**2. Step scan** — 各タスクは「ガード赤→刷新→ガード緑→型/lint/build→実機確認→commit」。ガードが各画面の自動 red→green を与え、実機確認が視覚（spec が自動化不可とした部分）を担保する。

**3. Type consistency** — `IconName`/`ICON_PATHS`/`ICON_NAMES`（Task1）と `Icon`（Task1）を全画面が consume。`assertNoLegacyChrome(relPath)` と `BANNED_GLYPHS` は Task1 で確定し全タスクで同一。各コンポーネントの props 名は現状維持（タスク毎の Interfaces に明記）。

**4. Review Focus** — 混雑日カレンダー=Task3 手動、スマホ=Task3/6/9 手動、view ロール=Task2/6 手動、詳細の添付動作=Task6 チェックリスト、印刷/画像保存の非回帰=Task3/9。いずれも自動テストでは触れないため Review Focus に集約し、各タスクの Step 6 に落とした。絵文字・黄色の再混入（anti-goal §4）は `noLegacyChrome` ガードで自動化。

**5. Proportion** — コードブロックはテスト名・シグネチャ・禁止集合の列挙に限定。実装本体は各ファイルの既存マークアップを builder が読んで置換する前提で、プランには方針と不変条件のみ記載。spec に対して過大な転写になっていない。
