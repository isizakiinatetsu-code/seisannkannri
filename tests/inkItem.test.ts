import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slide, spin, type P } from '../lib/frame.ts';
import type { LineStroke, PhotoStroke, ShapeStroke, StampStroke, Stroke, TextStroke } from '../lib/ink.ts';
import { boundsOf, caught, hits, layerOf, moved, pickAt, reordered, riders } from '../lib/inkItem.ts';
import { outlineOf } from '../lib/inkShape.ts';

const pen: LineStroke = { t: 'p', k: 'ball', c: '#c0392b', w: 2, pts: [[0, 0], [50, 0, 1.2], [100, 0]] };
const box: ShapeStroke = { t: 'g', k: 'rect', c: '#111111', w: 2, f: [50, 50, 100, 60] };
const arrow: ShapeStroke = { t: 'g', k: 'arrow', c: '#111111', w: 4, f: [0, 0, 200, 0, 30] };
const word: TextStroke = { t: 't', f: [60, 10, 100, 20], c: '#111111', z: 14, s: '寸法確認', r: ['寸法確認'] };
const note: TextStroke = { t: 't', n: 1, f: [100, 100, 100, 100], c: '#111111', z: 14, bg: '#fff3a3', s: '', r: [] };
const photo: PhotoStroke = { t: 'i', f: [200, 200, 160, 120], src: '/slips/ink_1.jpg' };
const stamp: StampStroke = { t: 's', x: 300, y: 40 };
const O = { x: 0, y: 0 };
const strange = { t: 'あとで足した種類' } as unknown as Stroke;

test('動かすと、どの物も同じだけ動く。元の物は変えない', () => {
  const m = slide(10, -5);
  assert.deepEqual((moved(pen, m) as LineStroke).pts, [[10, -5], [60, -5, 1.2], [110, -5]]);
  assert.deepEqual((moved(box, m) as ShapeStroke).f, [60, 45, 100, 60]);
  assert.deepEqual((moved(word, m) as TextStroke).f, [70, 5, 100, 20]);
  assert.deepEqual((moved(photo, m) as PhotoStroke).f, [210, 195, 160, 120]);
  assert.deepEqual(moved(stamp, m), { t: 's', x: 310, y: 35 });
  assert.deepEqual(pen.pts[0], [0, 0]);
});

test('大きくすると、線の太さと文字の大きさも同じ割合で変わる。折り返した行は変わらない', () => {
  const m = spin(O, 2, 0);
  assert.equal((moved(pen, m) as LineStroke).w, 4);
  assert.equal((moved(box, m) as ShapeStroke).w, 4);
  const big = moved(word, m) as TextStroke;
  assert.deepEqual([big.z, big.f[2], big.r], [28, 200, ['寸法確認']]);
  assert.deepEqual(moved(stamp, m), { t: 's', x: 600, y: 80, k: 2 });
});

test('回すと、手書きの線は点が回り、物は傾く', () => {
  const m = spin(O, 1, 90);
  assert.deepEqual((moved(pen, m) as LineStroke).pts.at(-1), [0, 100]);
  assert.deepEqual((moved(word, m) as TextStroke).f, [-10, 60, 100, 20, 90]);
  assert.deepEqual(moved(stamp, m), { t: 's', x: -40, y: 300, a: 90 });
});

test('描き直す範囲には、傾き・線の太さ・矢印の羽まで入る', () => {
  const holdsAll = (s: Stroke, points: P[], room: number) => {
    const [x0, y0, x1, y1] = boundsOf(s);
    for (const p of points) assert.ok(p.x - room >= x0 && p.y - room >= y0 && p.x + room <= x1 && p.y + room <= y1);
  };
  holdsAll(arrow, outlineOf(arrow).flat(), arrow.w / 2);
  holdsAll(box, outlineOf(box).flat(), box.w / 2);
  const [x0, y0, x1, y1] = boundsOf({ ...word, f: [0, 0, 100, 20, 90] });
  assert.ok(x1 - x0 >= 20 && x1 - x0 < 40 && y1 - y0 >= 100 && y1 - y0 < 120);
});

test('押した所: 線と図形は線の近くだけ、文字・写真・印は中のどこでも', () => {
  assert.equal(hits(pen, { x: 50, y: 6 }, 6), true);
  assert.equal(hits(pen, { x: 50, y: 9 }, 6), false);
  assert.equal(hits(box, { x: 0, y: 40 }, 6), true);
  assert.equal(hits(box, { x: 50, y: 50 }, 6), false); // 四角の中は、下の物を押せるように空けておく
  assert.equal(hits(photo, { x: 200, y: 200 }, 0), true);
  assert.equal(hits(stamp, { x: 310, y: 50 }, 0), true);
  assert.equal(hits({ ...word, f: [60, 10, 100, 20, 90] }, { x: 60, y: 55 }, 0), true);
  assert.equal(hits(strange, O, 100), false);
});

test('重なっていれば、上（後から置いた物）を選ぶ', () => {
  const list: Stroke[] = [photo, { ...pen, pts: [[150, 200], [250, 200]] }, stamp];
  assert.equal(pickAt(list, { x: 200, y: 201 }, 4), list[1]);
  assert.equal(pickAt(list, { x: 200, y: 230 }, 4), photo);
  assert.equal(pickAt([list[1], photo], { x: 200, y: 201 }, 4), photo); // 写真の下に隠れた線は選ばない
  assert.equal(pickAt(list, { x: 900, y: 900 }, 4), null);
});

test('付箋や写真の上では、線にほぼ触れているときだけ線を選ぶ（字を書いた付箋を、つかみやすく）', () => {
  const line: LineStroke = { t: 'p', c: '#111111', w: 2, pts: [[60, 100], [140, 100]] };
  assert.equal(pickAt([note, line], { x: 100, y: 110 }, 14), note);
  assert.equal(pickAt([note, line], { x: 100, y: 105 }, 14), line);
  assert.equal(pickAt([line], { x: 100, y: 110 }, 14), line); // 紙の上では、少し離れていても選べる
  assert.equal(pickAt([line, note], { x: 100, y: 100 }, 14), note);
});

test('囲む: 半分以上が中に入った物だけを選ぶ', () => {
  const loop = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  assert.deepEqual(caught([pen, box, stamp, strange], loop(-10, -10, 60, 10)), [pen]);
  assert.deepEqual(caught([pen, box, stamp], loop(-10, -10, 40, 10)), []);
  assert.deepEqual(caught([box], loop(-10, 10, 120, 90)), [box]);
  assert.deepEqual(caught([photo, word], loop(110, 130, 300, 280)), [photo]);
});

test('点が少ない長い線でも、長さで半分かどうかを見る', () => {
  const long: LineStroke = { t: 'p', c: '#111111', w: 2, pts: [[0, 0], [1, 0], [2, 0], [100, 0]] };
  assert.deepEqual(caught([long], [{ x: -5, y: -5 }, { x: 20, y: -5 }, { x: 20, y: 5 }, { x: -5, y: 5 }]), []);
});

test('付箋や写真を動かすと、その上に後から書いた物も一緒に動く', () => {
  const over: LineStroke = { ...pen, pts: [[80, 100], [120, 100]] }, before: LineStroke = { ...over };
  const out: LineStroke = { ...pen, pts: [[140, 100], [200, 100]] };
  assert.deepEqual(riders([before, note, over, out], [note]), [over]);
  assert.deepEqual(riders([note, over], [note, over]), []);  // もう選んであるものは数えない
  assert.deepEqual(riders([box, over], [box]), []);          // 図形は囲むだけなので、中の字は連れて行かない
});

test('前へ・後ろへ: 選んだ物どうしの順番は変わらない', () => {
  const [a, b, c, d] = [pen, box, word, photo];
  assert.deepEqual(reordered([a, b, c, d], [c, a], true), [b, d, a, c]);
  assert.deepEqual(reordered([a, b, c, d], [d, b], false), [b, d, a, c]);
});

test('重なりの段: 写真・付箋・白地の文字は下、マーカーは真ん中、ペン・図形・文字・印は上', () => {
  assert.deepEqual([photo, note, { ...word, bg: '#ffffff' }].map(layerOf), ['base', 'base', 'base']);
  assert.equal(layerOf({ ...pen, k: 'marker' }), 'marker');
  assert.deepEqual([pen, box, word, stamp].map(layerOf), ['ink', 'ink', 'ink', 'ink']);
});
