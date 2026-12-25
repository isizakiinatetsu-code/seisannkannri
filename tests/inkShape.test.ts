import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxOfPoints, type P } from '../lib/frame.ts';
import type { InkPoint, ShapeKind, ShapeStroke } from '../lib/ink.ts';
import { asLines, endsOf, guess, outlineOf, SHAPES, spanned } from '../lib/inkShape.ts';

const near = (a: number, b: number, e = 0.02) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const shape = (k: ShapeKind, a: P, b: P, square = false): ShapeStroke => ({ t: 'g', k, c: '#111111', w: 2, f: spanned(k, a, b, square) });
const O = { x: 0, y: 0 };
const pts = (list: P[]): InkPoint[] => list.map((p) => [p.x, p.y]);
/** 手で描いたような細かいふるえ（決まった並び） */
const shaky = (list: P[], by: number) => { let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * by; return list.map((p) => ({ x: p.x + r(), y: p.y + r() })); };
const along = (corners: P[], n = 30) => corners.slice(1).flatMap((b, i) => Array.from({ length: n }, (_, j) => ({ x: corners[i].x + ((b.x - corners[i].x) * j) / n, y: corners[i].y + ((b.y - corners[i].y) * j) / n })));

test('線は、引いた始まりと終わりをそのまま両端にする', () => {
  const [a, b] = endsOf(shape('line', { x: 10, y: 20 }, { x: 70, y: 100 }).f);
  near(a.x, 10); near(a.y, 20); near(b.x, 70); near(b.y, 100);
});

test('水平・垂直に近い線は、ぴったりにそろう。離れていればそのまま', () => {
  const [, h] = endsOf(spanned('line', O, { x: 200, y: 6 }, false));
  assert.deepEqual([h.x, h.y], [200, 0]);
  const [, v] = endsOf(spanned('arrow', O, { x: -5, y: -200 }, false));
  near(v.x, 0); near(v.y, -200);
  const [, free] = endsOf(spanned('line', O, { x: 200, y: 20 }, false));
  near(free.y, 20);
});

test('Shift を押している間は45度ごと', () => {
  const [, b] = endsOf(spanned('line', O, { x: 100, y: 80 }, true));
  near(b.x, b.y);
});

test('四角や丸は、引いた範囲にぴったり収まる。どちら向きに引いても同じ', () => {
  for (const [a, b] of [[O, { x: 100, y: 60 }], [{ x: 100, y: 60 }, O], [{ x: 0, y: 60 }, { x: 100, y: 0 }]] as const) assert.deepEqual(spanned('rect', a, b, false), [50, 30, 100, 60]);
});

test('正方形・正円に近ければそろう。Shift なら必ずそろい、始めた角は動かない', () => {
  assert.deepEqual(spanned('oval', O, { x: 100, y: 97 }, false).slice(2), [98.5, 98.5]);
  assert.deepEqual(spanned('rect', O, { x: -100, y: 40 }, true), [-50, 50, 100, 100]);
  assert.deepEqual(spanned('cloud', O, { x: 100, y: 97 }, false).slice(2), [100, 97]);
});

test('どの図形も、枠からはみ出さずに枠いっぱいに描く', () => {
  for (const { k } of SHAPES) {
    if (k === 'line' || k === 'arrow' || k === 'both') continue;
    const [x0, y0, x1, y1] = boxOfPoints(outlineOf(shape(k, O, { x: 200, y: 120 })).flat());
    near(x0, 0, 0.4); near(y0, 0, 0.4); near(x1, 200, 0.4); near(y1, 120, 0.4);
  }
});

test('矢印は先だけ、両矢印は両方に羽が付き、線の向きに合わせて傾く', () => {
  const tips = (k: ShapeKind) => outlineOf(shape(k, O, { x: 0, y: 100 })).filter((l) => l.length === 3).map((l) => l[1]);
  const [end, ...more] = tips('arrow');
  near(end.x, 0); near(end.y, 100); assert.equal(more.length, 0);
  assert.equal(tips('both').length, 2);
  assert.equal(tips('line').length, 0);
});

test('短い矢印でも、羽が線より長くならない', () => {
  const [x0, y0, x1, y1] = boxOfPoints(outlineOf(shape('arrow', O, { x: 9, y: 0 })).flat());
  assert.ok(x0 >= -0.01 && x1 <= 9.01 && y1 - y0 < 9);
});

test('傾けた図形は、輪郭も一緒に傾く', () => {
  const s = shape('rect', O, { x: 100, y: 20 });
  const [x0, y0, x1, y1] = boxOfPoints(outlineOf({ ...s, f: [50, 10, 100, 20, 90] }).flat());
  near(x1 - x0, 20); near(y1 - y0, 100);
});

test('消しゴムで切るために、図形をふつうの線に直せる', () => {
  const [a, ...rest] = asLines(shape('rect', O, { x: 100, y: 60 }));
  assert.equal(rest.length, 0);
  assert.deepEqual([a.t, a.k, a.c, a.w], ['p', undefined, '#111111', 2]);
  assert.deepEqual(a.pts, [[0, 0], [100, 0], [100, 60], [0, 60], [0, 0]]);
});

test('マーカーや鉛筆の線に直すときは、角が丸まらないように角の点を重ねる', () => {
  const [a] = asLines(shape('rect', O, { x: 100, y: 60 }), 'marker');
  assert.equal(a.k, 'marker');
  assert.deepEqual(a.pts.slice(0, 5), [[0, 0], [100, 0], [100, 0], [100, 60], [100, 60]]);
});

test('書いて止める: まっすぐに近い線は直線に。水平に近ければ水平に', () => {
  const g = guess(pts(shaky(along([O, { x: 300, y: 5 }]), 2)), 20)!;
  assert.equal(g.k, 'line');
  const [a, b] = endsOf(g.f);
  near(a.y, b.y);
  near(b.x - a.x, 290, 8);
});

test('書いて止める: ぐるっと囲んだ形は、丸か四角に', () => {
  const round = Array.from({ length: 80 }, (_, i) => ({ x: 100 + 60 * Math.cos(i / 12.6), y: 80 + 57 * Math.sin(i / 12.6) }));
  const oval = guess(pts(shaky(round, 2)), 20)!;
  assert.equal(oval.k, 'oval');
  near(oval.f[2], oval.f[3]); // ほぼ正円なので正円にそろう
  const box = along([O, { x: 220, y: 0 }, { x: 220, y: 90 }, { x: 0, y: 90 }, { x: 0, y: 6 }]);
  const rect = guess(pts(shaky(box, 3)), 20)!;
  assert.equal(rect.k, 'rect');
  near(rect.f[2], 220, 9); near(rect.f[3], 90, 9);
});

test('書いて止める: 文字のような形・小さい形・曲がった線は、書いたまま残す', () => {
  const zigzag = along([O, { x: 100, y: 0 }, { x: 0, y: 80 }, { x: 100, y: 80 }]);
  assert.equal(guess(pts(zigzag), 20), null);
  assert.equal(guess(pts(along([O, { x: 8, y: 1 }])), 20), null);
  const arc = Array.from({ length: 40 }, (_, i) => ({ x: 100 * Math.cos(i / 25), y: 100 * Math.sin(i / 25) }));
  assert.equal(guess(pts(arc), 20), null);
});
