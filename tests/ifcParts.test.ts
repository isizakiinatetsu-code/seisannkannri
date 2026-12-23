import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePart, productRange, type PartTable } from '../lib/ifcParts.ts';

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
