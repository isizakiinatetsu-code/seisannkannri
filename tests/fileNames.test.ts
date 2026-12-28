import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkName, cutName, extOf, kindLabel, pick, sizeLabel } from '../lib/fileNames.ts';

test('ファイルの名前: 拡張子は変わらない。消しても付け直す', () => {
  assert.deepEqual(checkName(' W-9 (溶接基準図　9).dxf ', 'file', 'W-8.dxf'), { name: 'W-9 (溶接基準図　9).dxf' });
  assert.deepEqual(checkName('W-9', 'file', 'W-8.dxf'), { name: 'W-9.dxf' });
  assert.deepEqual(checkName('W-9.pdf', 'file', 'W-8.dxf'), { name: 'W-9.pdf.dxf' });
  assert.deepEqual(checkName('W-9.DXF', 'file', 'W-8.dxf'), { name: 'W-9.DXF' });
  assert.deepEqual(checkName('Ver1.2', 'file', '図.pdf'), { name: 'Ver1.2.pdf' });
});

test('使えない名前は理由を返す。物件名には「/」が使える', () => {
  for (const bad of ['', '　 ', 'a/b', 'a\\b', 'a:b', 'a?', '..']) assert.ok('error' in checkName(bad, 'folder'), bad);
  assert.deepEqual(checkName('京都/上屋', 'project'), { name: '京都/上屋' });
  assert.ok('error' in checkName('あ'.repeat(61), 'folder'));
  assert.ok('error' in checkName('あ'.repeat(199), 'file', 'a.dxf'));
});

test('拡張子・種類・サイズの表示', () => {
  assert.deepEqual(['a.b.dxf', 'a', '.dxf'].map(extOf), ['.dxf', '', '']);
  assert.deepEqual([kindLabel('a.dxf'), kindLabel('a')], ['DXF ファイル', 'ファイル']);
  assert.deepEqual([null, 0, 1, 2048, 1048576, 114294784].map(sizeLabel), ['', '0 KB', '1 KB', '2 KB', '1.00 MB', '109.00 MB']);
});

test('選び方: クリックは1つ、Ctrlは足し引き、Shiftは範囲', () => {
  const ids = ['a', 'b', 'c', 'd'], on = (s: Set<string>) => [...s].sort().join('');
  assert.equal(on(pick(ids, new Set(['a', 'b']), 'a', 'c')), 'c');
  assert.equal(on(pick(ids, new Set(['a']), 'a', 'c', { ctrl: true })), 'ac');
  assert.equal(on(pick(ids, new Set(['a', 'c']), 'a', 'c', { ctrl: true })), 'a');
  assert.equal(on(pick(ids, new Set(['d']), 'd', 'b', { shift: true })), 'bcd');
  assert.equal(on(pick(ids, new Set(), null, 'b', { shift: true })), 'b');
});

test('「全物件共通」と、その目印は、物件フォルダの名前にできない', () => {
  assert.ok('error' in checkName('全物件共通', 'project'));
  assert.ok('error' in checkName(' __common__ ', 'project'));
  assert.deepEqual(checkName('全物件共通', 'folder'), { name: '全物件共通' });
});

test('長すぎるファイル名を詰めても、拡張子は残る', () => {
  assert.equal(cutName('図面.pdf'), '図面.pdf');
  const cut = cutName(`${'あ'.repeat(300)}.dxf`);
  assert.equal(cut.length, 200);
  assert.ok(cut.endsWith('あ.dxf'));
});
