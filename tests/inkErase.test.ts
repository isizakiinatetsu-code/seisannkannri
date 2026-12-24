import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eraseLine, eraseAll } from '../lib/inkErase.ts';
import type { InkPoint, LineStroke, Stroke } from '../lib/ink.ts';

const line = (pts: InkPoint[], more: Partial<LineStroke> = {}): LineStroke => ({ t: 'p', k: 'ball', c: '#c0392b', w: 2, pts, ...more });
const across = line(Array.from({ length: 11 }, (_, i): InkPoint => [i * 10, 0]));
const near = (a: number, b: number, e = 0.1) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const at = (x: number, y: number) => ({ x, y });

test('触れていない線はそのまま（null）', () => {
  assert.equal(eraseLine(across, at(50, 30), at(60, 30), 10), null);
});

test('真ん中をこすると2本に分かれ、見た目のすき間は消しゴムの幅になる', () => {
  const [a, b, ...rest] = eraseLine(across, at(50, -20), at(50, 20), 10)!;
  assert.equal(rest.length, 0);
  assert.deepEqual(a.pts[0], [0, 0]);
  near(a.pts.at(-1)![0], 39); // 消しゴム10 + 線の太さの半分1（丸い端がその分はみ出すので、すき間は20）
  near(b.pts[0][0], 61);
  assert.deepEqual(b.pts.at(-1), [100, 0]);
});

test('分かれた線は、色・太さ・ペンの種類を引き継ぎ、筆圧も途中の値になる', () => {
  const s = line([[0, 0, 0.6], [100, 0, 1.4]], { k: 'pencil', w: 4, c: '#123456' });
  const [a, b] = eraseLine(s, at(50, -20), at(50, 20), 8)!;
  assert.deepEqual([a.k, a.w, a.c, a.t], ['pencil', 4, '#123456', 'p']);
  near(a.pts.at(-1)![2]!, 0.92, 0.02);
  near(b.pts[0][2]!, 1.08, 0.02);
});

test('端をこすれば短くなり、全部こすれば無くなる', () => {
  const left = eraseLine(across, at(0, 0), at(20, 0), 5)!;
  assert.equal(left.length, 1);
  near(left[0].pts[0][0], 26);
  assert.deepEqual(eraseLine(across, at(-10, 0), at(110, 0), 5), []);
});

test('速く動かして点が飛んでも、間を通った線は消える', () => {
  const [a, b] = eraseLine(across, at(50, -400), at(50, 400), 5)!;
  near(a.pts.at(-1)![0], 44);
  near(b.pts[0][0], 56);
});

test('短い切れ端（消え残りの点）は残さない', () => {
  assert.deepEqual(eraseLine(line([[0, 0], [10.5, 0]]), at(5, 0), at(5, 0), 4), []);
});

test('点は、触れたら消える', () => {
  const dot = line([[5, 5]]);
  assert.deepEqual(eraseLine(dot, at(5, 12), at(6, 12), 8), []);
  assert.equal(eraseLine(dot, at(5, 30), at(6, 30), 8), null);
});

test('太いマーカーは、見えている端に触れれば消える', () => {
  const marker = line([[0, 0], [100, 0]], { k: 'marker', w: 28 });
  assert.equal(eraseLine(marker, at(50, 25), at(50, 25), 10), null);
  assert.equal(eraseLine(marker, at(50, 23), at(50, 23), 10)!.length, 2);
});

// ---- 紙全体 ----
const old: LineStroke = { t: 'e', c: '#000000', w: 24, pts: [[50, 0], [50, 10]] };
const all: Stroke[] = [across, old, { t: 's', x: 300, y: 300 }, line([[0, 50], [100, 50]])];

test('当たった線だけが、同じ順番の場所で切り分けられる。ほかの線は作り直さない', () => {
  const r = eraseAll(all, at(50, -20), at(50, 5), 5, false)!;
  assert.equal(r.strokes.length, 5);
  assert.equal(r.strokes[2], old);        // 以前の消しゴムの跡には触れない
  assert.equal(r.strokes[4], all[3]);
  assert.ok(r.box[0] <= 0 && r.box[2] >= 100 && r.box[1] <= -1 && r.box[3] >= 1);
});

test('何にも当たらなければ null', () => {
  assert.equal(eraseAll(all, at(200, 0), at(210, 0), 5, false), null);
});

test('「線ごと」は、触れた線をまるごと消す', () => {
  const r = eraseAll(all, at(50, 40), at(50, 48), 5, true)!;
  assert.deepEqual(r.strokes, all.slice(0, 3));
});

test('石﨑印は、触れたらまるごと消える', () => {
  assert.equal(eraseAll(all, at(300, 260), at(300, 268), 6, false)!.strokes.length, 3);
  assert.equal(eraseAll(all, at(300, 250), at(300, 255), 6, false), null);
});
