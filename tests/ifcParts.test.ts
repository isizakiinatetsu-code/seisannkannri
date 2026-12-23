import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countOf, countProducts, describePart, listProducts, productRange, visibleParts, type PartTable } from '../lib/ifcParts.ts';

// 読みやすい形から、GLBに入っている形（文字列表＋番号）を作る
function table(rows: [number, Record<string, string | number>][]): PartTable {
  const s: (string | number)[] = [];
  const at = (v: string | number) => { const i = s.indexOf(v); return i < 0 ? s.push(v) - 1 : i; };
  return { p: rows.map(([g, o]) => [g, ...Object.entries(o).flatMap(([k, v]) => [at(k), at(v)])]), s };
}

const t = table([
  [-1, { '@class': 'IFCELEMENTASSEMBLY', '@name': 'K-1', Data_Length: 9000.26, Data_Floor: '2FL', Data_Stanza: '1', 製作状況: '加工図あり:12' }],
  [0, { '@class': 'IFCCOLUMN', '@name': 'C1-3000', '@desc': '□-400x400x16', '@type': '柱主材', '@mat': 'SN400B', Data_ComponentType: '本柱', Data_Length: 3000, Data_Floor: '2FL', Data_Stanza: '1', Data_Paint: 'なし', 製作状況: '加工図あり', 検査対象: '-', 製品符号: 'K-1' }],
  [0, { '@class': 'IFCPLATE', '@name': 'PL-9', '@desc': 'PL-9', '@type': '板', '@mat': '', Data_ComponentType: 'スチフナー', Data_Width: 80, Data_Height: 200.5 }],
  [0, { '@class': 'IFCMECHANICALFASTENER', '@name': 'BoltID=1', '@type': ' ' }],
  [-1, { '@class': 'IFCBUILDINGELEMENTPROXY', '@name': 'ラベル1', '@desc': '第1工区', '@type': 'ラベル' }],
  [-1, { '@class': 'IFCWALL', 'Pset値': 3 }],
]);
const flat = (i: number) => { const d = describePart(t, i); return { title: d.title, ...Object.fromEntries(d.sections.map((x) => [x.title, x.rows])) }; };

test('柱: 種別・符号・断面・材質・長さと、製品・場所・製作情報を出す', () => {
  assert.deepEqual(flat(1), {
    title: '本柱',
    部材: [['符号', 'C1-3000'], ['断面', '□-400x400x16'], ['材質', 'SN400B'], ['長さ', '3,000 mm']],
    製品: [['製品符号', 'K-1'], ['製品の長さ', '9,000.3 mm']],
    '場所・製作': [['階', '2FL'], ['節', '1'], ['塗装', 'なし'], ['製作状況', '加工図あり']],
  });
});

test('板: 符号が断面と同じなら1つだけ。空の材質は出さない。場所は製品のものを使う', () => {
  assert.deepEqual(flat(2), {
    title: 'スチフナー',
    部材: [['断面', 'PL-9'], ['大きさ', '80 × 200.5 mm']],
    製品: [['製品符号', 'K-1'], ['製品の長さ', '9,000.3 mm']],
    '場所・製作': [['階', '2FL'], ['節', '1']],
  });
});

test('ボルト: 内部番号は出さず、どの製品のものかを出す', () => {
  const d = flat(3);
  assert.equal(d.title, 'ボルト');
  assert.equal(d['部材' as 'title'], undefined);
  assert.deepEqual(d['製品' as 'title'], [['製品符号', 'K-1'], ['製品の長さ', '9,000.3 mm']]);
});

test('他のソフトのIFC: 分かる範囲で出し、知らない属性は元の名前のまま出す', () => {
  assert.deepEqual(flat(4), { title: 'ラベル', 部材: [['符号', 'ラベル1'], ['説明', '第1工区']] });
  assert.deepEqual(flat(5), { title: '壁', '場所・製作': [['Pset値', '3']] });
});

test('同じ製品の部材の範囲', () => {
  assert.deepEqual(productRange(t, 2), [1, 3]);
  assert.deepEqual(productRange(t, 4), [4, 4]); // 製品に属さない部材は自分だけ
});

// ---- 種類・工区ごとの台数 ----
const row = (type: string, length?: number, more: Record<string, string | number> = {}) =>
  ({ '@class': 'IFCBEAM', Data_ComponentType: type, ...(length ? { Data_Length: length } : {}), ...more });
const asm = (area: string) => ({ '@class': 'IFCELEMENTASSEMBLY', Data_Area: area });
const m = table([
  /* 0 柱 */ [-1, asm('1')], [0, row('本柱', 3000)], [0, row('仕口単管', 500)], [0, row('通しダイア')], [0, row('ブラケット', 900)], [0, row('間柱', 9000)], [0, row('仕口単管', 500)],
  /* 7 大梁 */ [-1, asm('1')], [7, row('小梁', 600)], [7, row('大梁', 5000)], [7, row('ブラケット', 700)],
  /* 11 大梁 */ [-1, asm('2')], [11, row('大梁', 5000)],
  /* 13 小梁 */ [-1, asm('なし')], [13, row('間柱', 500, { Data_Area: '2' })], [13, row('小梁', 6000)],
  /* 16 間柱 */ [-1, asm('2')], [16, row('間柱', 4000)], [16, row('スチフナー')],
  /* 19 製品に属さないボルト */ [-1, { '@class': 'IFCMECHANICALFASTENER' }],
]);
// 仕口の管が置かれている場所 [下端, 上端, 横の位置]（m）。画面では3Dの形から測る
const placed = (at: Record<number, [number, number, number?]>) => (ids: number[]) => new Map(ids.filter((i) => at[i]).map((i) => {
  const [y0, y1, x = 0] = at[i];
  return [i, { min: { x, y: y0, z: 0 }, max: { x: x + 0.4, y: y1, z: 0.4 } }];
}));
const none = placed({});
const products = listProducts(m, placed({ 2: [3, 3.5], 6: [6, 6.5] }));
const seen = (f: { kind: string | null; area: string | null }) => [...visibleParts(m, products, f)].flatMap((v, i) => (v ? [i] : []));

test('製品の種類: 本柱があれば柱、無ければいちばん長い主材で決める', () => {
  assert.deepEqual(products.map((p) => [p.lo, p.hi, p.kind, p.area]), [
    [0, 6, '柱', '1'], [7, 10, '大梁', '1'], [11, 12, '大梁', '2'], [13, 15, '小梁', ''], [16, 18, '間柱', '2'], [19, 19, '', ''],
  ]);
});

test('台数: 種類ごと・工区ごとに数え、選んだ条件でお互いを絞る。仕口は柱の中の仕口の数', () => {
  const ps = products;
  assert.deepEqual(countProducts(ps, { kind: null, area: null }), {
    kinds: [['柱', 1], ['仕口', 2], ['大梁', 2], ['小梁', 1], ['間柱', 1]],
    areas: [['1', 2], ['2', 2], ['', 1]],
  });
  assert.deepEqual(countProducts(ps, { kind: '大梁', area: null }).areas, [['1', 1], ['2', 1], ['', 0]]);
  assert.deepEqual(countProducts(ps, { kind: '仕口', area: null }).areas, [['1', 2], ['2', 0], ['', 0]]);
  assert.deepEqual(countProducts(ps, { kind: null, area: '2' }).kinds, [['柱', 0], ['仕口', 0], ['大梁', 1], ['小梁', 0], ['間柱', 1]]);
});

test('仕口: 梁の高さが違って管が上下に分かれていても、つながっていれば1台', () => {
  // 板・管・板・管・板に、高さの違う梁が2本付いた仕口
  const t4 = table([
    [-1, asm('1')], [0, row('本柱', 3000)], [0, row('通しダイア')], [0, row('仕口単管', 400)], [0, row('通しダイア')],
    [0, row('仕口単管', 200)], [0, row('通しダイア')], [0, row('ブラケット', 900)], [0, row('ブラケット', 900)],
  ]);
  const count = (at: Parameters<typeof placed>[0]) => countOf(listProducts(t4, placed(at)), { kind: '仕口', area: null });
  assert.equal(count({ 3: [3.225, 3.6], 5: [3, 3.2] }), 1);
  assert.equal(count({ 3: [3, 3.6], 5: [4.2, 4.8] }), 2); // 間に柱がある（同じ階に2か所ある場合も）
  assert.equal(count({ 3: [3, 3.6], 5: [3, 3.6, 8] }), 2); // 同じ高さでも、離れた場所にある
});

test('工区が1つも入っていないIFCでは、工区の一覧を出さない', () => {
  const t2 = table([[-1, asm('なし')], [0, row('大梁', 5000)]]);
  assert.deepEqual(countProducts(listProducts(t2, none), { kind: null, area: null }), { kinds: [['大梁', 1]], areas: [] });
});

test('表示する部材: 製品まるごと。仕口だけは柱の中の仕口の部材に限る', () => {
  assert.deepEqual(seen({ kind: '大梁', area: null }), [7, 8, 9, 10, 11, 12]);
  assert.deepEqual(seen({ kind: '大梁', area: '2' }), [11, 12]);
  assert.deepEqual(seen({ kind: '仕口', area: null }), [2, 3, 4, 6]);
  assert.deepEqual(seen({ kind: null, area: '2' }), [11, 12, 16, 17, 18]);
  assert.equal(seen({ kind: null, area: null }).length, m.p.length);
});

test('種類の情報が無い他のソフトのIFCは、柱と梁だけ分ける', () => {
  const t3 = table([[-1, { '@class': 'IFCCOLUMN' }], [-1, { '@class': 'IFCBEAM' }], [-1, { '@class': 'IFCSLAB' }]]);
  assert.deepEqual(countProducts(listProducts(t3, none), { kind: null, area: null }).kinds, [['柱', 1], ['梁', 1]]);
});
