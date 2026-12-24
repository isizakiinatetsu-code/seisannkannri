import './helpers/nextImports.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { asText, normalizeDate } = await import('../lib/gsheetsWrite.ts');

test('日付・計算式・数に化ける文字は、先頭に印を付けて文字として書く', () => {
  for (const s of ['3/8', '1-2', '=A1', '+5', '-3', '007', '１２', '10:30', '1,000', 'TRUE', 'Mar 3', "'x", '¥100', '9:00頃']) {
    assert.equal(asText(s), `'${s}`);
  }
});

test('ふつうの文字はそのまま書く', () => {
  for (const s of ['', 'H-200×100', 'SS400 PL9', 'テスト物件', '第一南', 'BH']) assert.equal(asText(s), s);
  assert.equal(asText(null), '');
});

test('日付の読み取り', () => {
  assert.equal(normalizeDate('2026年7月9日'), '2026-07-09');
  assert.equal(normalizeDate('２０２６／７／９'), '2026-07-09');
  assert.equal(normalizeDate('2026-07-09'), '2026-07-09');
  assert.equal(normalizeDate('7/9', '2027'), '2027-07-09');
  assert.equal(normalizeDate(46212), '2026-07-09');
});

test('ありえない日付は空（同期全体を止めない）', () => {
  for (const s of ['2026年2月30日', '2026/13/1', '2/30', '26/7/9', '未定', '', 20260709]) assert.equal(normalizeDate(s, '2026'), '');
});
