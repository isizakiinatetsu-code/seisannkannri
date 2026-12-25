import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countOf, countProducts, describePart, listProducts, productRange, visibleParts, type Filter } from '../lib/ifcParts.ts';
import { findFloors } from '../lib/ifcFloors.ts';
import { table } from './helpers/ifc.ts';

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

test('重量: 部材はその重量、製品は合計重量を出し、「場所・製作」には生の名前で出さない', () => {
  // REAL4のIFCは部材にも製品(組立)にも Data_Weight(kg)（kg・質量）を書く。既にPartTableに取り込まれている
  const w = table([
    [-1, { '@class': 'IFCELEMENTASSEMBLY', '@name': 'K-1', Data_Length: 8620, 'Data_Weight(kg)': 4680.6 }],
    [0, { '@class': 'IFCCOLUMN', '@name': 'C1', '@desc': '□-550x550x22', Data_ComponentType: '本柱', Data_Length: 2455, Data_Floor: '2FL', 'Data_Weight(kg)': 864.2 }],
  ]);
  const d = describePart(w, 1);
  const sec = Object.fromEntries(d.sections.map((x) => [x.title, x.rows]));
  assert.deepEqual(sec['部材'], [['符号', 'C1'], ['断面', '□-550x550x22'], ['長さ', '2,455 mm'], ['重量', '864.2 kg']]);
  assert.deepEqual(sec['製品'], [['製品符号', 'K-1'], ['製品の長さ', '8,620 mm'], ['製品の重量', '4,680.6 kg']]);
  assert.deepEqual(sec['場所・製作'], [['階', '2FL']]); // 重量は正しく出すので、生の名前では重複させない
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
// 部材の場所 [下端, 上端, 横の位置]（m）。画面では3Dの形から測る
const placed = (at: Record<number, [number, number, number?]>) => new Map(Object.entries(at).map(([i, [y0, y1, x = 0]]) =>
  [Number(i), { min: { x, y: y0, z: 0 }, max: { x: x + 0.4, y: y1, z: 0.4 } }]));
const list = (t: ReturnType<typeof table>, at: Parameters<typeof placed>[0]) => { const b = placed(at), floors = findFloors(t, b); return { floors, ps: listProducts(t, b, floors) }; };
const f = (o: Partial<Filter>): Filter => ({ kind: null, area: null, floor: null, ...o });
const numbers = (v: Uint8Array) => [...v].flatMap((on, i) => (on ? [i] : []));
const { floors, ps: products } = list(m, { 2: [3, 3.5], 6: [6, 6.5] });
const seen = (o: Partial<Filter>) => numbers(visibleParts(m, products, floors, f(o)));

test('製品の種類: 本柱があれば柱、無ければいちばん長い主材で決める', () => {
  assert.deepEqual(products.map((p) => [p.lo, p.hi, p.kind, p.area]), [
    [0, 6, '柱', '1'], [7, 10, '大梁', '1'], [11, 12, '大梁', '2'], [13, 15, '小梁', ''], [16, 18, '間柱', '2'], [19, 19, '', ''],
  ]);
});

test('台数: 種類ごと・工区ごとに数え、選んだ条件でお互いを絞る。仕口は柱の中の仕口の数', () => {
  const ps = products;
  assert.deepEqual(countProducts(ps, f({})), {
    kinds: [['柱', 1], ['仕口', 2], ['大梁', 2], ['小梁', 1], ['間柱', 1]],
    areas: [['1', 2], ['2', 2], ['', 1]],
    floors: [],
  });
  assert.deepEqual(countProducts(ps, f({ kind: '大梁' })).areas, [['1', 1], ['2', 1], ['', 0]]);
  assert.deepEqual(countProducts(ps, f({ kind: '仕口' })).areas, [['1', 2], ['2', 0], ['', 0]]);
  assert.deepEqual(countProducts(ps, f({ area: '2' })).kinds, [['柱', 0], ['仕口', 0], ['大梁', 1], ['小梁', 0], ['間柱', 1]]);
});

test('仕口: 梁の高さが違って管が上下に分かれていても、つながっていれば1台', () => {
  // 板・管・板・管・板に、高さの違う梁が2本付いた仕口
  const t4 = table([
    [-1, asm('1')], [0, row('本柱', 3000)], [0, row('通しダイア')], [0, row('仕口単管', 400)], [0, row('通しダイア')],
    [0, row('仕口単管', 200)], [0, row('通しダイア')], [0, row('ブラケット', 900)], [0, row('ブラケット', 900)],
  ]);
  const count = (at: Parameters<typeof placed>[0]) => countOf(list(t4, at).ps, f({ kind: '仕口' }));
  assert.equal(count({ 3: [3.225, 3.6], 5: [3, 3.2] }), 1);
  assert.equal(count({ 3: [3, 3.6], 5: [4.2, 4.8] }), 2); // 間に柱がある（同じ階に2か所ある場合も）
  assert.equal(count({ 3: [3, 3.6], 5: [3, 3.6, 8] }), 2); // 同じ高さでも、離れた場所にある
});

test('仕口: 柱が切れずに通っていて管の無い仕口も、1か所を1台と数える', () => {
  // 1本の柱に3か所。下は管あり、中は板2枚とブラケット、上は板2枚だけ。柱の頭の蓋（板1枚）は数えない
  const t5 = table([
    [-1, asm('1')], [0, row('本柱', 12000)],
    [0, row('通しダイア')], [0, row('仕口単管', 700)], [0, row('通しダイア')], [0, row('ブラケット', 900)],
    [0, row('内ダイア')], [0, row('内ダイア')], [0, row('ブラケット', 900)],
    [0, row('内ダイア')], [0, row('内ダイア')], [0, row('通しダイア')],
    /* 12 ダイアフラムの付いた大梁 */ [-1, asm('1')], [12, row('大梁', 5000)], [12, row('通しダイア')], [12, row('ブラケット', 900)],
  ]);
  const { ps } = list(t5, {
    1: [0, 12], 2: [3, 3.02], 3: [3.03, 3.7], 4: [3.71, 3.73], 5: [3, 3.73, 0.4],
    6: [6, 6.02], 7: [6.4, 6.42], 8: [6, 6.42, 0.4], 9: [9, 9.02], 10: [9.7, 9.72], 11: [12, 12.02], 13: [3, 3.7, 9], 14: [3, 3.02, 9], 15: [3, 3.7, 9],
  });
  assert.equal(countOf(ps, f({ kind: '仕口' })), 3);
  assert.equal(countOf(ps, f({ kind: '柱' })), 1);
  assert.deepEqual(ps[0].joints, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('工区が1つも入っていないIFCでは、工区の一覧を出さない', () => {
  const t2 = table([[-1, asm('なし')], [0, row('大梁', 5000)]]);
  assert.deepEqual(countProducts(list(t2, {}).ps, f({})), { kinds: [['大梁', 1]], areas: [], floors: [] });
});

test('表示する部材: 製品まるごと。仕口だけは柱の中の仕口の部材に限る', () => {
  assert.deepEqual(seen({ kind: '大梁' }), [7, 8, 9, 10, 11, 12]);
  assert.deepEqual(seen({ kind: '大梁', area: '2' }), [11, 12]);
  assert.deepEqual(seen({ kind: '仕口' }), [2, 3, 4, 6]);
  assert.deepEqual(seen({ area: '2' }), [11, 12, 16, 17, 18]);
  assert.equal(seen({}).length, m.p.length);
});

test('種類の情報が無い他のソフトのIFCは、柱と梁だけ分ける', () => {
  const t3 = table([[-1, { '@class': 'IFCCOLUMN' }], [-1, { '@class': 'IFCBEAM' }], [-1, { '@class': 'IFCSLAB' }]]);
  assert.deepEqual(countProducts(list(t3, {}).ps, f({})).kinds, [['柱', 1], ['梁', 1]]);
});

// ---- 階 ----
const on = (type: string, floor: string) => ({ Data_ComponentType: type, Data_Floor: floor });
const t5 = table([
  /* 0 2階と3階を通る柱 */ [-1, { ...asm('1'), Data_Floor: '2FL' }], [0, on('本柱', '2FL')], [0, on('仕口単管', '2FL')], [0, on('ブラケット', '2FL')],
  /* 4 */ [0, on('本柱', '3FL')], [0, on('仕口単管', '3FL')], [0, on('エレクションピース', '4FL')],
  /* 7 3階の大梁 */ [-1, { ...asm('2'), Data_Floor: '3FL' }], [7, on('大梁', '3FL')], [7, on('スチフナー', '3FL')],
]);
const tall = list(t5, { 1: [0, 3], 2: [3, 3.5], 3: [3, 3.5, 0.4], 4: [3.5, 6], 5: [6, 6.5], 6: [7, 7.2], 8: [6, 6.5, 0.4], 9: [6, 6.5, 2] });
const at = (o: Partial<Filter>) => numbers(visibleParts(t5, tall.ps, tall.floors, f(o)));

test('階を選ぶと、その階の部材だけを出す（柱は継手から継手まで1本で出す）', () => {
  // 柱はエレクションピースからエレクションピースまでが1本なので、通っている階のどれを選んでも切らずに出す
  assert.deepEqual(at({ floor: '2FL' }), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(at({ floor: '3FL' }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('階は、種類や工区と組み合わせられる', () => {
  assert.deepEqual(at({ floor: '3FL', kind: '柱' }), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(at({ floor: '3FL', kind: '仕口' }), [5]);
  assert.deepEqual(at({ floor: '3FL', area: '2' }), [7, 8, 9]);
});

test('階ごとの台数: 柱は通っている階ごとに、仕口はその階にある数を数える。柱の金物だけがある階には数えない', () => {
  const rows = (o: Partial<Filter>) => countProducts(tall.ps, f(o), tall.floors.names).floors;
  assert.deepEqual(rows({}), [['4FL', 0], ['3FL', 2], ['2FL', 1]]);
  assert.deepEqual(rows({ kind: '仕口' }), [['4FL', 0], ['3FL', 1], ['2FL', 1]]);
  assert.deepEqual(rows({ area: '2' }), [['4FL', 0], ['3FL', 1], ['2FL', 0]]);
  assert.deepEqual(countProducts(tall.ps, f({ floor: '2FL' })).kinds, [['柱', 1], ['仕口', 1], ['大梁', 0]]);
  assert.equal(countOf(tall.ps, f({})), 2); // すべての階では、柱も1台
});

test('部材の情報: 階が書かれていない他のソフトのIFCでは、置かれている階を出す', () => {
  const t6 = table([[-1, { '@class': 'IFCBEAM', '@name': 'G1', '@floor': '2F' }]]);
  assert.deepEqual(describePart(t6, 0).sections[1], { title: '場所・製作', rows: [['階', '2F']] });
});

test('部材の情報: 階を渡せば、書かれている階より優先する（継手の下の短い柱など）', () => {
  const rows = describePart(t, 1, '3FL').sections.find((x) => x.title === '場所・製作')!.rows;
  assert.deepEqual(rows[0], ['階', '3FL']);
});

test('柱の継手: 継手のある階でも、柱は1台と数える', () => {
  const t7 = table([
    [-1, asm('1')], [0, on('仕口単管', '3FL')], [0, on('本柱', '4FL')],
    [-1, asm('1')], [3, on('本柱', '4FL')], [3, on('仕口単管', '4FL')],
  ]);
  const { floors: fl, ps } = list(t7, { 1: [6.9, 7.5], 2: [7.5, 8.65], 4: [8.657, 10.2], 5: [10.2, 10.8] });
  assert.deepEqual(countProducts(ps, f({ kind: '柱' }), fl.names).floors, [['4FL', 1], ['3FL', 1]]);
});
