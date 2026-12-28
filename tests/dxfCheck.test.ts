import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrawing } from '../lib/dxfBuild.ts';
import { checkDrawing } from '../lib/dxfCheck.ts';
import type { CadDrawing } from '../lib/cadDrawing.ts';
import { FONT, bytesOf, dxf, ent, type Sheet } from './cad.ts';

const line = (x1: number, y1: number, x2: number, y2: number, ...more: (string | number)[]) => ent('LINE', ...more, 10, x1, 20, y1, 30, 0, 11, x2, 21, y2, 31, 0);
const shapes = [
  line(0.1, 252300.123456, -0.000001, 7, 6, 'H'), line(1, 1, 1, 1, 8, '壁'), ent('CIRCLE', 10, 1.1, 20, 2.2, 30, 0, 40, 0.3, 62, 3), ent('ARC', 10, 1, 20, 7.7, 30, 0, 40, 12.345678, 50, 330.1, 51, -45.7),
  ent('ARC', 10, 1, 20, 7.7, 30, 0, 40, 5, 50, 10, 51, 200, 210, 0, 220, 0, 230, -1), ent('CIRCLE', 10, 1, 20, 2, 30, 0, 40, 0),
  ent('LWPOLYLINE', 90, 3, 70, 1, 10, 0, 20, 0, 42, 0.3, 10, 8, 20, 0, 10, 8, 20, 9), ent('POINT', 10, 123456.789012, 20, -0.1, 30, 0),
  ent('POLYLINE', 66, 1, 70, 1, 10, 0, 20, 0, 30, 0) + [[0, 0], [5, 0], [5, 6], [0, 0]].map(([x, y]) => ent('VERTEX', 10, x, 20, y, 30, 0)).join('') + ent('SEQEND'),
  ent('ELLIPSE', 10, 5, 20, 6, 30, 0, 11, 3, 21, 10, 31, 0, 40, 0.5, 41, 0, 42, 3.5),
  ent('TEXT', 10, 1, 20, 2, 30, 0, 40, 3, 41, 0.8, 50, 30, 51, 15, 72, 1, 73, 2, 11, 50.5, 21, 60.25, 31, 0, 1, '大梁%%c20'), ent('TEXT', 10, 3, 20, 4, 30, 0, 40, 3, 1, ''),
];
const put = (...v: (string | number)[]) => ent('INSERT', 2, 'B', 10, 100, 20, 50, 30, 0, ...v);
const sheet: Sheet = {
  ltypes: { H: [1, -0.5] }, layers: [['壁', 62, 1, 6, 'H'], ['消', 62, -1]],
  blocks: { B: shapes, C: [put(41, 0.5, 42, 0.5, 50, 12)] },
  body: [...shapes, put(), put(41, 2, 42, 2, 50, 33), put(41, -1, 50, 20), put(41, 2, 42, 3, 50, 45), put(210, 0, 220, 0, 230, -1), put(70, 2, 71, 3, 44, 10, 45, 20, 50, 5), ent('INSERT', 2, 'C', 10, 7, 20, 8, 30, 0, 50, 90, 62, 5)],
};
const text = dxf(sheet), made = () => buildDrawing(bytesOf(text), FONT);

test('そのまま・回転・裏返し・縦横ちがう倍率・入れ子のどれも、原本と一致する', () => {
  const c = made().info.check!;
  assert.deepEqual([c.wrong, c.missing, c.loose, c.hidden, c.paper], [0, {}, {}, 0, 0]);
  assert.equal(c.figures, shapes.length * (1 + 5 + 6 + 1));
  assert.ok(c.numbers > 400 && c.off < 1e-9, `${c.numbers} ${c.off}`);
  assert.equal(buildDrawing(bytesOf(dxf({ ...sheet, body: shapes.filter((v) => !v.includes('\r\n-1\r\n')) })), FONT).info.check!.off, 0); // ブロックも裏向きの図形も無ければ、端数もない
});

test('どの数字が、最後の1ビットだけ違っても見つける', () => {
  const up = (v: number) => { const f = new Float64Array([v]), b = new BigInt64Array(f.buffer); b[0] += BigInt(1); return f[0]; };
  const spots: [keyof CadDrawing, number][] = [['lines', 1], ['lines', 2], ['arcs', 2], ['arcs', 8], ['bulges', 4], ['curves', 3], ['curves', 7], ['dots', 0], ['texts', 0], ['texts', 2], ['texts', 3], ['texts', 4], ['texts', 5]];
  for (const [name, i] of spots) {
    const d = made(), t = d[name] as Float64Array;
    t[i] = up(t[i]);
    assert.ok(checkDrawing(text, d).wrong > 0, `${name}[${i}]`);
  }
});

test('ブロックの中の図形が 0.00001 ずれていても見つける', () => {
  const d0 = made(), one = (name: 'lines' | 'texts' | 'dots') => d0[name].length / 14; // 14回置いたうちの1回分
  const arc = 5 * (4 * 3 + 1); // 4つずつある円・円弧の、3回目に置いたぶんの円弧
  for (const [name, i] of [['lines', one('lines') + 2], ['arcs', arc], ['arcs', arc + 2], ['arcs', arc + 3], ['arcs', arc + 4], ['texts', one('texts') * 3 + 3], ['texts', one('texts') + 1], ['dots', 7]] as [keyof CadDrawing, number][]) {
    const d = made();
    (d[name] as Float64Array)[i] += 1e-5;
    assert.ok(checkDrawing(text, d).wrong > 0, `${name}[${i}]`);
  }
});

test('色・線種・文字の中身・揃え・図形の数の違いも見つける', () => {
  const changed = (change: (d: CadDrawing) => void) => { const d = made(); change(d); return checkDrawing(text, d).wrong; };
  assert.ok(changed((d) => { d.lineInk[1] ^= 1; }) > 0);
  assert.ok(changed((d) => { d.lineInk[0] &= 0xffffff; }) > 0);
  assert.ok(changed((d) => { d.info.dashes[1][0] = 1.5; }) > 0);
  assert.ok(changed((d) => { d.info.strings[0] = '大梁∅21'; }) > 0);
  assert.ok(changed((d) => { d.textHow[0] = 2; }) > 0);
  assert.ok(changed((d) => { d.lines = d.lines.slice(0, -4); d.lineInk = d.lineInk.slice(0, -1); }) > 0);
  assert.ok(changed((d) => { d.lines = Float64Array.from([...d.lines, 0, 0, 1, 1]); d.lineInk = Uint32Array.from([...d.lineInk, 0xffffff]); }) > 0);
});

test('画面に出せない図形・形を計算した図形・隠した図形・別の用紙の図形を数える', () => {
  const c = buildDrawing(bytesOf(dxf({ ...sheet, body: [
    line(0, 0, 1, 1), ent('IMAGE', 10, 0, 20, 0), ent('IMAGE', 10, 0, 20, 0), ent('INSERT', 2, '無い', 10, 0, 20, 0), ent('SOLID', 10, 0, 20, 0, 11, 4, 21, 0, 12, 0, 22, 3, 13, 4, 23, 3),
    line(0, 0, 1, 1, 8, '消'), line(0, 0, 1, 1, 60, 1), line(0, 0, 1, 1, 67, 1), ent('VIEWPORT', 67, 1), ent('IMAGE', 10, 0, 20, 0, 60, 1),
  ] })), FONT).info.check!;
  assert.deepEqual([c.wrong, c.missing, c.loose, c.hidden, c.paper], [0, { IMAGE: 2, INSERT: 1 }, { SOLID: 1 }, 3, 1]);
});
