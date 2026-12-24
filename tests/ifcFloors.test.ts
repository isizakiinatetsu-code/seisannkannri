import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findFloors } from '../lib/ifcFloors.ts';
import { table } from './helpers/ifc.ts';

const bolt = { '@class': 'IFCMECHANICALFASTENER' };
const part = (type: string, floor: string) => ({ Data_ComponentType: type, Data_Floor: floor });
/** 場所 [下端, 上端, 左端, 幅]（m） */
const boxes = (at: Record<number, [number, number, number?, number?]>) => new Map(Object.entries(at).map(([i, [y0, y1, x = 0, w = 0.4]]) =>
  [Number(i), { min: { x, y: y0, z: 0 }, max: { x: x + w, y: y1, z: 0.4 } }]));

const t = table([
  /* 0 何階分も通る柱の製品 */ [-1, { Data_Floor: '2FL' }],
  /* 1 */ [0, part('本柱', '2FL')], /* 2 */ [0, part('ブラケット', '2FL')], /* 3 */ [0, part('本柱', '10FL')], /* 4 */ [0, part('ブラケット', '10FL')],
  /* 5 2階のブラケットのボルト */ [0, bolt], /* 6 10階のブラケットのボルト */ [0, bolt], /* 7 階が「なし」の金物 */ [0, part('特殊部品', 'なし')],
  /* 8 1つの階だけの梁の製品 */ [-1, { Data_Floor: '10FL' }], /* 9 */ [8, part('大梁', '10FL')], /* 10 形の無いボルト */ [8, bolt],
  /* 11 柱の足元のばらのボルト */ [-1, bolt], /* 12 遠くにあるばらのボルト */ [-1, bolt],
  /* 13 形の無い文字 */ [-1, { Data_Floor: '最高高さ' }],
]);
const floors = findFloors(t, boxes({
  1: [0, 4], 2: [4, 4.6, 0.4, 1], 3: [4, 8], 4: [8, 8.6, 0.4, 1], 5: [4.1, 4.2, 1.2, 0.02], 6: [8.1, 8.2, 1.2, 0.02], 7: [7, 7.1],
  9: [8, 8.6, 1.4, 6], 11: [-0.3, 0.1, 0.1, 0.02], 12: [0, 0.1, 50],
}));
const name = (i: number) => floors.names[floors.of[i]];

test('階の一覧は、名前の順ではなく高さの順（上の階から）。形の無い階は出さない', () => {
  assert.deepEqual(floors.names, ['10FL', '2FL']);
  assert.ok(floors.tops[0] > floors.tops[1]);
});

test('何階分も通る柱は、部材ごとの階で分ける', () => {
  assert.deepEqual([1, 2, 3, 4].map(name), ['2FL', '2FL', '10FL', '10FL']);
});

test('階の書かれていないボルトや金物は、留めている（いちばん近い）部材の階にする', () => {
  assert.deepEqual([5, 6, 7].map(name), ['2FL', '10FL', '10FL']);
  assert.equal(name(11), '2FL'); // 製品に入っていないもの
});

test('1つの階だけの製品なら、場所が分からなくてもその階にする', () => {
  assert.equal(name(10), '10FL');
});

test('近くに何も無ければ、階は分からないままにする', () => {
  assert.equal(name(12), undefined);
});

test('他のソフトのIFC: 部材に階が無ければ、置かれている階（製品なら製品の階）を使う', () => {
  const other = table([[-1, { '@class': 'IFCBEAM', '@floor': '2F' }], [-1, { '@floor': 'RF' }], [1, { '@class': 'IFCCOLUMN' }]]);
  const f = findFloors(other, boxes({ 0: [3, 4], 2: [6, 7] }));
  assert.deepEqual([f.names, [...f.of]], [['RF', '2F'], [1, 0, 0]]);
});

test('階の情報が無いIFCでは、一覧は空', () => {
  assert.deepEqual(findFloors(table([[-1, { '@class': 'IFCBEAM' }]]), boxes({ 0: [0, 1] })).names, []);
});

test('IFCに階の高さが書いてあれば、その順に並べる（外壁の胴縁が全部「GL」でも、GLはいちばん下）', () => {
  const walls = table([[-1, part('胴縁', 'GL')], [-1, part('胴縁', 'GL')], [-1, part('大梁', '2FL')], [-1, part('大梁', '塔屋')]]);
  const at = boxes({ 0: [8, 9], 1: [20, 21], 2: [4, 4.4], 3: [6, 6.4] });
  assert.deepEqual(findFloors(walls, at).names, ['GL', '塔屋', '2FL']); // 高さが無ければ、部材の高さで並べるしかない
  const f = findFloors(walls, at, [['GL', 0], ['2FL', 4.5], ['3FL', 8]]);
  assert.deepEqual([f.names, f.tops], [['塔屋', '2FL', 'GL'], [6.4, 4.5, 0]]);
});

// ---- 柱の継手（節の切れ目） ----
// 2階ごとに1節の柱。寸法は実際の軸組図のもの（継手は 3FL+950mm、溶接のすき間 7mm）。1FL を 0 とする
const joined = table([
  /* 0 1節 */ [-1, { Data_Floor: '2FL' }], [0, part('本柱', '2FL')], [0, part('仕口単管', '2FL')], [0, part('本柱', '3FL')], [0, part('仕口単管', '3FL')],
  /* 5 継手までの短い柱 */ [0, part('本柱', '4FL')], /* 6 */ [0, part('エレクションピース', '4FL')], /* 7 */ [0, bolt],
  /* 8 2節 */ [-1, { Data_Floor: '4FL' }], [8, part('本柱', '4FL')], [8, part('エレクションピース', '4FL')], [8, part('仕口単管', '4FL')], [8, part('本柱', '5FL')], [8, part('仕口単管', '5FL')],
]);
const joinedAt = (over: Record<number, [number, number, number?, number?]> = {}) => boxes({
  1: [-0.5, 3.6], 2: [3.6, 4.2], 3: [4.2, 6.9], 4: [6.9, 7.5], 5: [7.5, 8.65], 6: [8.4, 8.6, 0.4, 0.1], 7: [8.45, 8.5, 0.42, 0.02],
  9: [8.657, 10.2], 10: [8.7, 8.9, 0.4, 0.1], 11: [10.2, 10.8], 12: [10.8, 13.5], 13: [13.5, 14.1], ...over,
});
const floorOf = (at: ReturnType<typeof boxes>) => { const f = findFloors(joined, at); return (i: number) => f.names[f.of[i]]; };

test('柱の継手: 継手から下の短い柱と金物は、下の節の階にする。継手から上は上の階', () => {
  const at = floorOf(joinedAt());
  assert.deepEqual([5, 6, 7].map(at), ['3FL', '3FL', '3FL']);
  assert.deepEqual([9, 10, 11].map(at), ['4FL', '4FL', '4FL']);
  assert.deepEqual([1, 2, 3, 4, 12, 13].map(at), ['2FL', '2FL', '3FL', '3FL', '5FL', '5FL']); // 継手の無い階は、仕口で分けたまま
});

test('柱の継手: 上に別の節が載っていない柱は、書かれている階のまま', () => {
  assert.equal(floorOf(joinedAt({ 9: [8.657, 10.2, 6] }))(5), '4FL'); // 上の節は、離れた場所の柱
  assert.equal(floorOf(joinedAt({ 9: [9.5, 10.2] }))(5), '4FL'); // 継手にしては離れすぎ
});

test('柱の継手: 仕口の無い階を通り抜ける長い柱は、短い柱とは見なさない', () => {
  assert.equal(floorOf(joinedAt({ 5: [7.5, 11], 9: [11.007, 12] }))(5), '4FL');
});
