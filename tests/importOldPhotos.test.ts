import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPlaces, sortOut } from '../scripts/import-old-photos.mjs';

type Over = Record<string, unknown>;
const plan = (id: number, over: Over = {}) => ({
  id, created_at: `2026-12-01T00:00:00.${String(id).padStart(6, '0')}+00:00`, delivery_date: '2026-12-21', project_name: 'A工事', item: '大梁',
  vendor: '甲社', specification: null, unload_location: '第一南', delivery_time: null, sheet_no: null, deleted: false, ...over,
});
/** 旧システムの予定 olds が付く、自社側の予定の番号（見つからなければ null） */
const places = (olds: Over[], news: Over[]) => {
  const found = findPlaces(olds, news);
  return olds.map((o) => found.get(o.id)?.id ?? null);
};

test('引っ越しで写した予定は、自社側で日付や品目を直してあっても、同じ予定', () => {
  assert.deepEqual(places([plan(5)], [plan(4), plan(5, { delivery_date: '2026-12-25', item: '小梁', project_name: 'B工事' })]), [5]);
  // 時差の書き方だけの違い
  assert.deepEqual(places([plan(5)], [plan(5, { created_at: '2026-12-01T09:00:00.000005+09:00', item: '小梁' })]), [5]);
});

test('番号が同じでも、作った時刻が違えば別の予定（切り替えの後に、両方で別々に付いた番号）', () => {
  const o = plan(9, { project_name: '旧で足した' });
  const n = plan(9, { project_name: '自社で足した', created_at: '2026-12-01T00:00:00.00001+00:00' }); // 100万分の1秒だけ違う
  assert.deepEqual(places([o], [n]), [null]);
  assert.deepEqual(places([o], [n, plan(10, { project_name: '旧で足した' })]), [10]);
});

test('シートの同じ行（No）なら同じ予定。No が同じでも、物件が違えば当てない', () => {
  assert.deepEqual(places([plan(9, { sheet_no: '70' })], [plan(20, { sheet_no: '70', item: '大梁・小梁' })]), [20]);
  assert.deepEqual(places([plan(9, { sheet_no: '70' })], [plan(20, { sheet_no: '70', project_name: 'B工事' })]), [null]);
});

test('同じ内容の予定に付ける。全角・空白のゆれは同じとみなし、消してある予定には付けない', () => {
  assert.deepEqual(places([plan(9)], [plan(20, { project_name: 'Ａ 工事' })]), [20]);
  assert.deepEqual(places([plan(9)], [plan(20, { deleted: true }), plan(21)]), [21]);
  assert.deepEqual(places([plan(9)], [plan(20, { delivery_date: '2026-12-22' }), plan(21, { vendor: '乙社' })]), [null]);
});

test('同じ内容の予定が2件ずつなら1件ずつに分け、規格だけ違う2件なら規格が同じほうへ', () => {
  assert.deepEqual(places([plan(9), plan(8)], [plan(20), plan(21)]), [21, 20]); // 古い順に当てる
  assert.deepEqual(places([plan(9, { specification: 'H-400' })], [plan(20, { specification: 'H-300' }), plan(21, { specification: 'Ｈ-400' })]), [21]);
});

test('写真の仕分け：もうある・画像だけ無い・自社側で消した・まだ移っていない', () => {
  const live = plan(1), erased = plan(2, { deleted: true });
  const photo = (id: number) => ({ id, path: `/slips/recv_1_${id}.jpg`, delivery: live });
  const rows = new Map([ // 引っ越しで 1〜5 が写り、3 はその後に写真ごと消した。4 は付いている予定を消した
    ['/slips/recv_1_1.jpg', { id: 1, to: live }], ['/slips/recv_1_2.jpg', { id: 2, to: live }],
    ['/slips/recv_1_4.jpg', { id: 4, to: erased }], ['/slips/recv_1_5.jpg', { id: 5, to: live }],
    ['/slips/recv_1_8.jpg', { id: 30, to: live }], // 前の実行で移した写真（番号は自社側で付いたもの）
  ]);
  const files = new Map([1, 5, 8].map((id) => [`/slips/recv_1_${id}.jpg`, 100]));
  const got = sortOut([1, 2, 3, 4, 5, 6, 7, 8].map(photo), { rows, files });
  const ids = (list: { id: number }[]) => list.map((p) => p.id);
  assert.deepEqual([ids(got.have), ids(got.lost), ids(got.gone)], [[1, 5, 8], [2], [3, 4]]);
  assert.deepEqual(ids(got.rest), [6, 7]); // 8 が移っていても、前の実行で失敗した 6・7 を「消した」とはみなさない
  // 記録が無くても画像があれば、消したのではなく、記録だけが飛ばされたもの
  assert.deepEqual(ids(sortOut([photo(3), photo(5)], { rows, files: new Map(files).set('/slips/recv_1_3.jpg', 9) }).rest), [3]);
});
