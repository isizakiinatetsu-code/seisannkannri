import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bake, eraseAll, eraseLine } from '../lib/inkErase.ts';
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

test('図形も切れる。切れたあとはふつうの線になり、色と太さはそのまま', () => {
  const box: Stroke = { t: 'g', k: 'rect', c: '#1f6fb0', w: 3, f: [50, 50, 100, 100] };
  const r = eraseAll([box], at(50, -20), at(50, 20), 10, false)!;
  assert.equal(r.strokes.length, 2);
  for (const s of r.strokes as LineStroke[]) assert.deepEqual([s.t, s.c, s.w], ['p', '#1f6fb0', 3]);
  assert.equal(eraseAll([box], at(50, 50), at(52, 50), 10, false), null); // 中は空いている
  assert.deepEqual(eraseAll([box], at(50, -20), at(50, 20), 10, true)!.strokes, []);
});

test('文字・付箋・写真は、消しゴムでは消えない', () => {
  const items: Stroke[] = [
    { t: 'i', f: [50, 0, 100, 100], src: '/slips/ink_1.jpg' },
    { t: 't', f: [50, 0, 100, 20], c: '#111111', z: 14, s: 'あ', r: ['あ'] },
  ];
  assert.equal(eraseAll(items, at(0, 0), at(100, 0), 20, true), null);
  const r = eraseAll([...items, across], at(50, -20), at(50, 20), 10, false)!;
  assert.deepEqual(r.strokes.slice(0, 2), items);
  assert.equal(r.strokes.length, 4);
});

test('以前の版の「塗って消した跡」を、本当に切った線に直す。後から書いた線は切らない', () => {
  const rub: Stroke = { t: 'e', c: '#000000', w: 20, pts: [[50, -20], [50, 20]] };
  const later = line([[40, 0], [60, 0]]), far = line([[0, 90], [100, 90]]);
  const out = bake([across, far, rub, later]);
  assert.equal(out.length, 4);
  assert.equal(out.some((s) => s.t === 'e'), false);
  assert.equal(out[2], far);
  assert.equal(out[3], later);
  near((out[0] as LineStroke).pts.at(-1)![0], 39);
  near((out[1] as LineStroke).pts[0][0], 61);
  const plain = [across, far];
  assert.equal(bake(plain), plain); // 跡が無ければ、同じ並びをそのまま返す
});

test('以前の版で塗って消した石﨑印は、復活しない。少しかすっただけの印は残り、見た目も変わらない', () => {
  const mark: Stroke = { t: 's', x: 0, y: 0 };
  const rubs = [-24, -8, 8, 24].map((y): Stroke => ({ t: 'e', c: '#000000', w: 24, pts: [[-40, y], [40, y]] }));
  assert.deepEqual(bake([mark, ...rubs]).filter((s) => s.t === 's'), []);
  const graze: Stroke = { t: 'e', c: '#000000', w: 10, pts: [[-40, 26], [40, 26]] };
  assert.deepEqual(bake([mark, graze]), [mark, graze]); // 一部を隠している跡は残す
  assert.deepEqual(bake([graze, mark]), [mark]);        // 押す前の跡は関係ない
});
