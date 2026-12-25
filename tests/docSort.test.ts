import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SORTS, nextSort, sortKeyOr, sortItems, latest } from '../lib/docSort.ts';

const f = (name: string, at: string | null, kind = 'pdf') => ({ name, at, kind });
const names = (items: { name: string }[]) => items.map((i) => i.name);
const self = (i: { name: string; at: string | null; kind: string }) => i;

test('名前順は、数字を大きさで並べる（図2 → 図10）。全角の数字や大文字・小文字もまとめて扱う', () => {
  const items = [f('図10.pdf', null), f('図2.pdf', null), f('図３.pdf', null), f('b.pdf', null), f('A.pdf', null)];
  assert.deepEqual(names(sortItems(items, 'name', self)), ['A.pdf', 'b.pdf', '図2.pdf', '図３.pdf', '図10.pdf']);
  assert.deepEqual(names(sortItems(items, 'name-desc', self)), ['図10.pdf', '図３.pdf', '図2.pdf', 'b.pdf', 'A.pdf']);
});

test('新しい順・古い順は追加した日時で並べ、日時のないものは最後にまわす', () => {
  const items = [f('中', '2026-12-10T00:00:00.000Z'), f('なし', null), f('新', '2026-12-24T05:00:00.000Z'), f('古', '2026-11-01T00:00:00.000Z')];
  assert.deepEqual(names(sortItems(items, 'new', self)), ['新', '中', '古', 'なし']);
  assert.deepEqual(names(sortItems(items, 'old', self)), ['古', '中', '新', 'なし']);
});

test('同じ日時（まとめて追加したとき）は名前順にする', () => {
  const at = '2026-12-24T05:00:00.000Z';
  assert.deepEqual(names(sortItems([f('図10', at), f('図2', at), f('図1', at)], 'new', self)), ['図1', '図2', '図10']);
});

test('種類順は、種類ごとにまとめて中を名前順にする', () => {
  const items = [f('b.pdf', null, 'pdf'), f('z.dxf', null, 'dxf'), f('a.pdf', null, 'pdf'), f('m.jpg', null, 'jpg')];
  assert.deepEqual(names(sortItems(items, 'kind', self)), ['z.dxf', 'm.jpg', 'a.pdf', 'b.pdf']);
});

test('サイズ順・種類の逆順', () => {
  const items = [{ ...f('a.pdf', null), size: 5 }, { ...f('b.dxf', null, 'dxf'), size: 20 }, { ...f('c.pdf', null), size: null }];
  const by = (i: (typeof items)[number]) => i;
  assert.deepEqual(names(sortItems(items, 'size', by)), ['c.pdf', 'a.pdf', 'b.dxf']);
  assert.deepEqual(names(sortItems(items, 'size-desc', by)), ['b.dxf', 'a.pdf', 'c.pdf']);
  assert.deepEqual(names(sortItems(items, 'kind-desc', by)), ['a.pdf', 'c.pdf', 'b.dxf']);
});

test('見出しを押すとその列で並べ、もう一度押すと逆になる', () => {
  assert.equal(nextSort('name', 'new'), 'name');
  assert.equal(nextSort('name', 'name'), 'name-desc');
  assert.equal(nextSort('at', 'new'), 'old');
  assert.equal(nextSort('size', 'size-desc'), 'size');
});

test('並べ替えても、もとの一覧は変えない', () => {
  const items = [f('b', null), f('a', null)];
  sortItems(items, 'name', self);
  assert.deepEqual(names(items), ['b', 'a']);
});

test('端末に覚えた並び順がおかしいときは、既定の並び順にする', () => {
  assert.equal(sortKeyOr('new')('old'), 'old');
  assert.equal(sortKeyOr('new')('でたらめ'), 'new');
  assert.equal(sortKeyOr('name')(undefined), 'name');
  assert.deepEqual(SORTS.map((s) => s.label), ['新しい順', '古い順', '名前順', '名前の逆順', '種類順', '種類の逆順', '小さい順', '大きい順']);
});

test('フォルダの日時は、中で最後に追加された日時。空のフォルダは作った日時', () => {
  assert.equal(latest(['2026-12-10T00:00:00.000Z', '2026-12-24T05:00:00.000Z', null, undefined]), '2026-12-24T05:00:00.000Z');
  assert.equal(latest([null, undefined]), null);
  assert.equal(latest([]), null);
});
