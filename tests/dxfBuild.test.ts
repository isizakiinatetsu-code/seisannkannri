import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrawing } from '../lib/dxfBuild.ts';
import { dashOf, type CadDrawing } from '../lib/cadDrawing.ts';
import { FONT, bytesOf, dxf, ent, type Sheet } from './cad.ts';

const build = (s: Sheet) => buildDrawing(bytesOf(dxf(s)), FONT);
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≒ ${b}`);
const nearAll = (a: ArrayLike<number>, b: number[], eps = 1e-9) => { assert.equal(a.length, b.length); b.forEach((v, i) => near(a[i], v, eps)); };
const line = (x1: number, y1: number, x2: number, y2: number, ...more: (string | number)[]) => ent('LINE', ...more, 10, x1, 20, y1, 30, 0, 11, x2, 21, y2, 31, 0);
const colors = (d: CadDrawing) => [...d.lineInk].map((v) => (v & 0xffffff).toString(16));

test('線・円・円弧・点は、原本に書かれた数字をそのまま持つ', () => {
  const d = build({ body: [
    line(0.1, 252300.123456, -0.000001, 1e-7), ent('CIRCLE', 10, 1.1, 20, 2.2, 30, 0, 40, 0.3),
    ent('ARC', 10, 1 / 3, 20, 7.7, 30, 0, 40, 12.345678, 50, 30.1, 51, -45.7), ent('POINT', 10, 123456.789012, 20, -0.1, 30, 0),
  ] });
  assert.deepEqual([...d.lines], [0.1, 252300.123456, -0.000001, 1e-7]);
  assert.deepEqual([...d.arcs], [1.1, 2.2, 0.3, 0, 360, 1 / 3, 7.7, 12.345678, 30.1, -45.7]);
  assert.deepEqual([...d.dots], [123456.789012, -0.1]);
});

const poly = (flag: number, ...v: number[][]) => ent('POLYLINE', 66, 1, 70, flag, 10, 0, 20, 0, 30, 0) + v.map(([x, y, b = 0]) => ent('VERTEX', 10, x, 20, y, 30, 0, 42, b)).join('') + ent('SEQEND');

test('折れ線: 閉じる辺を足す。最後の点が最初と同じなら足さない', () => {
  const d = build({ body: [poly(1, [0, 0], [10, 0], [10, 5]), poly(1, [0, 0], [10, 0], [10, 5], [0, 0]), poly(0, [1, 1], [2, 2])] });
  assert.deepEqual([...d.lines], [0, 0, 10, 0, 10, 0, 10, 5, 10, 5, 0, 0, 0, 0, 10, 0, 10, 0, 10, 5, 10, 5, 0, 0, 1, 1, 2, 2]);
});

test('折れ線の円弧の辺は、直線とは別に持つ。2点だけの円も両側が出る', () => {
  const d = build({ body: [poly(0, [0, 0], [10, 0, 0.5], [20, 0], [30, 0]), ent('LWPOLYLINE', 90, 2, 70, 1, 10, 0, 20, 0, 42, 1, 10, 8, 20, 0, 42, 1)] });
  assert.deepEqual([...d.lines], [0, 0, 10, 0, 20, 0, 30, 0]);
  assert.deepEqual([...d.bulges], [10, 0, 20, 0, 0.5, 0, 0, 8, 0, 1, 8, 0, 0, 0, 1]);
});

test('色: 図形の色 → 画層の色 → 置いた側の色', () => {
  const d = build({
    layers: [['赤', 62, 1], ['0', 62, 3]],
    blocks: { B: [line(0, 0, 1, 0, 8, '0'), line(0, 0, 1, 0, 8, '0', 62, 0), line(0, 0, 1, 0, 8, '赤'), line(0, 0, 1, 0, 8, '0', 62, 5)] },
    body: [line(0, 0, 1, 0, 8, '赤'), line(0, 0, 1, 0, 8, '赤', 62, 2), line(0, 0, 1, 0, 8, '赤', 62, 7, 420, 0x123456), ent('INSERT', 8, '赤', 62, 4, 2, 'B', 10, 0, 20, 0, 30, 0)],
  });
  assert.deepEqual(colors(d), ['ff0000', 'ffff00', '123456', 'ff0000', 'ffff', 'ff0000', 'ff']);
});

test('消してある画層・凍結した画層・隠した図形・別の用紙の図形は出さない', () => {
  const d = build({ layers: [['消', 62, -1], ['凍', 62, 1, 70, 1]], body: [
    line(1, 0, 1, 1, 8, '消'), line(2, 0, 2, 1, 8, '凍'), line(3, 0, 3, 1, 60, 1), line(4, 0, 4, 1, 67, 1), line(5, 0, 5, 1, 8, 'なし'),
  ] });
  assert.deepEqual([...d.lines], [5, 0, 5, 1]);
  assert.deepEqual([...build({ body: [line(4, 0, 4, 1, 67, 1)] }).lines], [4, 0, 4, 1]); // 用紙にしか無ければ出す
});

test('線種: 図形 → 画層の順に決め、倍率を掛ける。実線は0', () => {
  const d = build({
    head: ['$LTSCALE', 40, 2], ltypes: { HIDDEN: [0.25, -0.125], CONTINUOUS: [] }, layers: [['破', 62, 7, 6, 'hidden']],
    body: [line(0, 0, 1, 0, 8, '破'), line(0, 0, 1, 0, 8, '破', 6, 'CONTINUOUS'), line(0, 0, 1, 0, 6, 'HIDDEN', 48, 10), line(0, 0, 1, 0, 6, 'BYLAYER', 8, '破')],
  });
  const kinds = [...d.lineInk].map(dashOf);
  assert.equal(kinds[1], 0);
  assert.equal(kinds[0], kinds[3]);
  assert.deepEqual(d.info.dashes[kinds[0]], [0.5, -0.25]);
  assert.deepEqual(d.info.dashes[kinds[2]], [5, -2.5]);
});

test('模様が折れ線を通して続くものは、辺ごとに手前までの長さを持つ', () => {
  const d = build({ ltypes: { H: [1, -1] }, body: [line(9, 9, 8, 8), poly(128, [0, 0], [3, 4], [3, 10]).replace('POLYLINE', 'POLYLINE\r\n6\r\nH')] });
  assert.deepEqual([...d.runs], [1, 0, 11, 2, 5, 11]);
});

test('ブロック: 位置・倍率・回転・裏返し・入れ子・並べて置く', () => {
  const put = (...v: (string | number)[]) => ent('INSERT', 2, 'B', 10, 100, 20, 50, 30, 0, ...v);
  const blocks = { B: [line(1, 2, 3, 2), ent('ARC', 10, 0, 20, 0, 30, 0, 40, 5, 50, 0, 51, 90)], C: [put()] };
  const one = (...v: (string | number)[]) => build({ blocks, body: [put(...v)] });
  assert.deepEqual([...one().lines], [101, 52, 103, 52]);
  assert.deepEqual([...one(41, 2, 42, 2, 50, 90).lines], [96, 52, 96, 56]); // 90°は端数なし
  assert.deepEqual([...one(41, 2, 42, 2, 50, 90).arcs], [100, 50, 10, 90, 180]);
  nearAll(one(41, -1).arcs, [100, 50, 5, 90, 180]); // 左右の裏返し
  assert.deepEqual([...one(210, 0, 220, 0, 230, -1).lines], [-101, 52, -103, 52]);
  assert.deepEqual([...build({ blocks, body: [ent('INSERT', 2, 'C', 10, 1000, 20, 0, 30, 0)] }).lines], [1101, 52, 1103, 52]);
  assert.deepEqual([...one(70, 2, 71, 2, 44, 10, 45, 20).lines].filter((_, i) => i % 4 < 2), [101, 52, 111, 52, 101, 72, 111, 72]);
  const flat = one(41, 2, 42, 1); // 縦横の倍率が違えば楕円になる
  assert.equal(flat.arcs.length, 0);
  nearAll(flat.curves, [100, 50, 10, 0, 0, 5, 0, Math.PI / 2]);
});

test('ブロックが自分自身を置いていても、終わる', () => {
  const self = ent('INSERT', 2, 'B', 10, 1, 20, 0, 30, 0);
  assert.deepEqual([...build({ blocks: { B: [line(0, 0, 1, 0), self] }, body: [self] }).lines], [1, 0, 2, 0]);
});

test('文字: 揃えの点・幅・傾き・書体を持つ', () => {
  const d = build({ styles: { STANDARD: 'TXT', G: 'ＭＳ ゴシック' }, body: [
    ent('TEXT', 10, 1, 20, 2, 30, 0, 40, 3, 1, 'ABC'),
    ent('TEXT', 7, 'G', 10, 1, 20, 2, 30, 0, 40, 3, 41, 0.8, 50, 30, 51, 15, 72, 1, 73, 2, 11, 50.5, 21, 60.25, 31, 0, 1, '大梁'),
    ent('TEXT', 10, 0, 20, 0, 30, 0, 40, 3, 72, 5, 11, 0, 21, 40, 31, 0, 1, 'fit'),
  ] });
  assert.deepEqual([...d.texts], [1, 2, 3, 0, 1, 0, 0, 50.5, 60.25, 3, 30, 0.8, 15, 0, 0, 0, 3, 90, 1, 0, 40]);
  assert.deepEqual([...d.textHow], [0, 0, 0, 1, 2, 1, 5, 0, 0]);
  assert.deepEqual(d.info.strings, ['ABC', '大梁', 'fit']);
  assert.deepEqual(d.info.fonts.map((f) => f.fixed), [true, false]);
  assert.ok(d.info.glyphs['梁'].m > 0 && d.info.glyphs.A.m > 0);
});

test('文字: 記号の書き方と、書体に無い字', () => {
  const d = build({ body: [ent('TEXT', 10, 0, 20, 0, 40, 3, 1, '%%c20%%p0 45%%d %%u下線%%u'), ent('TEXT', 10, 0, 20, 0, 40, 3, 1, '\u2300')] });
  assert.equal(d.info.strings[0].normalize(), '∅20\uf8b10 45\uf8b0 下線');
  for (const c of d.info.strings[0]) if (c !== ' ') assert.ok(d.info.glyphs[c].m > 0, c);
  assert.equal(d.info.blank, '\u2300');
  assert.ok(d.info.glyphs['\u2300'].m > 0); // 「〓」を出す
});

test('ブロックの中の文字と、属性の文字', () => {
  const d = build({ blocks: { B: [ent('TEXT', 10, 10, 20, 0, 30, 0, 40, 3, 1, 'T')] }, body: [
    ent('INSERT', 66, 1, 2, 'B', 10, 100, 20, 0, 30, 0, 41, 2, 42, 2, 50, 90) + ent('ATTRIB', 10, 7, 20, 8, 30, 0, 40, 4, 1, 'A1', 2, 'NO', 70, 0) + ent('ATTRIB', 10, 7, 20, 8, 30, 0, 40, 4, 1, '隠', 2, 'X', 70, 1) + ent('SEQEND'),
    ent('INSERT', 2, 'B', 10, 0, 20, 0, 30, 0, 41, -1),
  ] });
  nearAll(d.texts.subarray(0, 7), [100, 20, 6, 90, 1, 0, 0]);
  nearAll(d.texts.subarray(7, 14), [7, 8, 4, 0, 1, 0, 0]);
  assert.deepEqual(d.info.strings, ['T', 'A1', 'T']);
  // 裏返し: 位置は左右反対になり、字も裏返る
  const [x, , h, rot, wf] = d.texts.subarray(14, 21);
  near(x, -10); near(Math.cos((rot * Math.PI) / 180) * h * wf, -3); near(Math.abs(h), 3);
});

test('楕円・スプライン・塗りつぶし・寸法・複数行の文字も出す', () => {
  const d = build({
    styles: { STANDARD: 'TXT' },
    blocks: { '*D1': [line(0, 0, 500, 0)] },
    body: [
      ent('ELLIPSE', 10, 5, 20, 6, 30, 0, 11, 0, 21, 10, 31, 0, 40, 0.5, 41, 0, 42, 3.5),
      ent('SPLINE', 70, 8, 71, 3, 72, 8, 73, 4, ...[0, 0, 0, 0, 1, 1, 1, 1].flatMap((k) => [40, k]), 10, 0, 20, 0, 30, 0, 10, 0, 20, 10, 30, 0, 10, 10, 20, 10, 30, 0, 10, 10, 20, 0, 30, 0),
      ent('SOLID', 10, 0, 20, 0, 30, 0, 11, 4, 21, 0, 31, 0, 12, 0, 22, 3, 32, 0, 13, 4, 23, 3, 33, 0),
      ent('DIMENSION', 2, '*D1', 10, 0, 20, 0, 30, 0, 70, 0), ent('MTEXT', 10, 0, 20, 0, 30, 0, 40, 5, 41, 0, 71, 1, 1, '一行目\\P二行目'),
    ],
  });
  nearAll(d.curves, [5, 6, 0, 10, -5, 0, 0, 3.5]);
  assert.deepEqual([d.soft[0], d.soft[1], d.soft[d.soft.length - 4], d.soft[d.soft.length - 3]], [0, 0, 10, 0]);
  assert.deepEqual([...d.lines], [0, 0, 500, 0]);
  assert.ok(d.fillIdx.length > 6);
  const ys = [...d.fillPts].filter((_, i) => i % 2 === 1 && i > 7);
  assert.ok(Math.min(...ys) < -5 && Math.max(...ys) <= 0.5, '2行になる');
});

test('日本語の図面（Shift_JIS）を読める', () => {
  const text = dxf({ ver: 'AC1009', body: [ent('TEXT', 10, 0, 20, 0, 40, 3, 1, '@@')] }), [a, b] = text.split('@@');
  const d = buildDrawing(Uint8Array.from([...bytesOf(a), 0x91, 0xe5, 0x97, 0xc0, ...bytesOf(b)]), FONT);
  assert.deepEqual([d.info.strings[0], d.info.sjis], ['大梁', true]);
});

test('DXFでないもの・読めない形式は、何が悪いのかを日本語で知らせる', () => {
  for (const bad of ['', 'これはDXFではありません', '%PDF-1.7\n1 0 obj']) assert.throws(() => buildDrawing(bytesOf(bad), FONT), /DXFとして読めませんでした/);
  assert.throws(() => buildDrawing(bytesOf('AutoCAD Binary DXF\r\n\x1a\0abc'), FONT), /バイナリ形式のDXF/);
});
