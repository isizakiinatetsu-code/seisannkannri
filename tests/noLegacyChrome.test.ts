import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 刷新後に絵文字アイコンや旧アクセント黄色が画面へ再混入するのを防ぐガード。
// 対象は「アイコンとして使っていた絵文字」と、廃止したアクセント黄 #f5c000。
// × ‹ › ▲ ▼ は対象外（builder が任意で SVG 化してよい、ただの約物のため）。
export const BANNED_GLYPHS: string[] = [
  '📅', '🔍', '🧾', '📷', '⏰', '📆', '📞', '🔔', '🔁', '📥', '🔄', '⏳',
  '🎉', '📦', '📋', '🕐', '📄', '📎', '🏭', '🏷', '🏢', '📍', '🧑‍💼', '🧑‍🔧',
  '📭', '🎨', '✏️', '↩', '✓', '⚠️',
];

const BANNED_YELLOW = /#f5c000/i;

// relPath（リポジトリルート相対）のソースに禁止グリフ・黄色が無いことを検証する。
// 見つかったら、ファイル名と最初に見つかった文字を添えて失敗させる。
export function assertNoLegacyChrome(relPath: string): void {
  const src = readFileSync(join(process.cwd(), relPath), 'utf8');
  const hit = BANNED_GLYPHS.find(g => src.includes(g));
  if (hit) assert.fail(`${relPath}: 禁止グリフ「${hit}」が残っています（<Icon> に置き換えてください）`);
  if (BANNED_YELLOW.test(src)) assert.fail(`${relPath}: 旧アクセント黄 #f5c000 が残っています（青へ）`);
}

test('app/page.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('app/page.tsx');
});

// tabItems[].icon は IconName（'calendar' 等）なので、必ず <Icon name={t.icon}> で
// 描画する。生の {t.icon} を JSX の子にすると画面に "calendar" 等の文字が出る
// （スマホのボトムナビで実際に発生していた回帰）。全ナビ描画でこれを禁止する。
test('app/page.tsx: tab icons are rendered via <Icon>, not as raw text', () => {
  const src = readFileSync(join(process.cwd(), 'app/page.tsx'), 'utf8');
  assert.ok(
    !/>\s*\{t\.icon\}\s*</.test(src),
    'app/page.tsx: {t.icon} を JSX の子として直接描画している箇所があります（<Icon name={t.icon} .../> を使ってください）',
  );
});

test('components/CalendarView.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/CalendarView.tsx');
});

test('components/ListView.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/ListView.tsx');
});

test('components/SearchPanel.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/SearchPanel.tsx');
});

test('components/SlipGallery.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/SlipGallery.tsx');
});

test('components/ReceiptGallery.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/ReceiptGallery.tsx');
});

test('components/DeliveryModal.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/DeliveryModal.tsx');
});

test('components/DeliveryForm.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/DeliveryForm.tsx');
});

test('components/ContactPanel.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/ContactPanel.tsx');
});

test('components/NotificationPanel.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/NotificationPanel.tsx');
});

test('components/DuplicateCheck.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('components/DuplicateCheck.tsx');
});

// メニュー・資料・図面・書き込みまわり（2026-12-24 に追加・作り直し）
for (const f of [
  'SideMenu', 'ResourcePanel', 'MediaViewer', 'IfcViewer', 'DxfCadViewer', 'CadLoupe', 'CadCheckNote', 'cadOverlay',
  'InkEditor', 'InkMenu', 'PenBar', 'SheetInk', 'DocumentAnnotator', 'SlipAnnotator', 'CheckSheetEditor',
  'NotebookPanel', 'NotebookEditor', 'NotePages',
]) {
  test(`components/${f}.tsx: no legacy chrome`, () => {
    assertNoLegacyChrome(`components/${f}.tsx`);
  });
}

// 書き出しはカレンダーの機能なので、カレンダーの画面だけに置く（メニュー・上の帯には出さない）
test('Excel/CSVの書き出しボタンは、カレンダーの画面にだけある', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  assert.match(read('components/CalendarView.tsx'), /onExport/);
  assert.doesNotMatch(read('components/SideMenu.tsx'), /書き出し/);
  assert.equal(read('app/page.tsx').match(/setShowExport\(true\)/g)?.length, 1);
});

// 認証画面（計画Aで新デザイン済み）— 絵文字・黄色の再混入を防ぐ
test('app/login/page.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('app/login/page.tsx');
});

test('app/setup/page.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('app/setup/page.tsx');
});

test('app/admin/users/page.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('app/admin/users/page.tsx');
});

test('app/account/password/page.tsx: no legacy chrome', () => {
  assertNoLegacyChrome('app/account/password/page.tsx');
});
