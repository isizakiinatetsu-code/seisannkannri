import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cornersOf, sizeOf, to, turnOf, type P } from '../lib/frame.ts';
import type { LineStroke, PhotoStroke, ShapeStroke, TextStroke } from '../lib/ink.ts';
import { frameFor, gripsFor, pull } from '../lib/inkSelect.ts';
import { endsOf } from '../lib/inkShape.ts';

const near = (a: number, b: number, e = 0.02) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const same = (a: P, b: P) => { near(a.x, b.x); near(a.y, b.y); };
const at = (x: number, y: number): P => ({ x, y });
const box: ShapeStroke = { t: 'g', k: 'rect', c: '#111111', w: 2, f: [50, 50, 100, 60] };
const arrow: ShapeStroke = { t: 'g', k: 'arrow', c: '#111111', w: 2, f: [50, 0, 100, 0] };
const photo: PhotoStroke = { t: 'i', f: [100, 100, 160, 120], src: '/slips/ink_1.jpg' };
const word: TextStroke = { t: 't', f: [60, 10, 100, 20], c: '#111111', z: 14, s: '寸法確認', r: ['寸法確認'] };
const pen: LineStroke = { t: 'p', c: '#111111', w: 2, pts: [[0, 0], [100, 0]] };
const names = (s: Parameters<typeof gripsFor>[0]) => gripsFor(s, frameFor(s, 0), 30, 0).map((g) => g.g).sort().join(' ');

test('枠: 1つなら物の傾きのまま、いくつかなら全部を囲む水平な四角', () => {
  assert.deepEqual(frameFor([{ ...photo, f: [100, 100, 160, 120, 30] }], 5), [100, 100, 160, 120, 30]);
  const [x, y, w, h, turn] = frameFor([pen, photo], 5);
  near(x - w / 2, -6.5); near(y - h / 2, -6.5); near(x + w / 2, 189, 0.5); near(y + h / 2, 169, 0.5);
  assert.equal(turn, undefined);
});

test('つまみ: 線と矢印は両端だけ、文字には折り返しの幅、ほかは四すみと回す', () => {
  assert.equal(names([arrow]), 'from till');
  assert.equal(names([word]), 'ne nw se side sw turn');
  assert.equal(names([{ ...word, n: 1 }]), 'ne nw se sw turn');
  for (const s of [box, photo, pen]) assert.equal(names([s]), 'ne nw se sw turn');
  assert.equal(names([arrow, word]), 'ne nw se sw turn');
});

test('小さい物は、つまみを外へ離す（指で本体をつかめるように）', () => {
  const small: ShapeStroke = { ...box, f: [0, 0, 10, 100] };
  const se = gripsFor([small], small.f, 30, 22).find((g) => g.g === 'se')!;
  same(se.at, at(22, 50));
});

test('動かす: Shift なら縦か横だけ', () => {
  const m = pull([box], box.f, 'body', at(10, 10), at(40, 22), false).move!;
  same(to(m, at(0, 0)), at(30, 12));
  same(to(pull([box], box.f, 'body', at(10, 10), at(40, 22), true).move!, at(0, 0)), at(30, 0));
});

test('写真・手書き・まとめて選んだ物の角: 縦横の割合を保ち、反対の角は動かない', () => {
  const nw = cornersOf(photo.f)[0];
  const m = pull([photo], photo.f, 'se', at(180, 160), at(340, 280), false).move!;
  near(sizeOf(m), 2); same(to(m, nw), nw);
  // つまみの真ん中を外して押しても、押した瞬間に大きさが変わらない
  near(sizeOf(pull([photo], photo.f, 'se', at(186, 151), at(186, 151), false).move!), 1);
  // つぶれて消えたり、裏返ったりしない
  assert.ok(sizeOf(pull([photo], photo.f, 'se', at(180, 160), at(-900, -900), false).move!) > 0);
});

test('図形と付箋の角: 縦横を別々に変えられる。正方形に近ければそろい、Shift なら割合を保つ', () => {
  const wide = pull([box], box.f, 'se', at(100, 80), at(150, 90), false).swap as ShapeStroke;
  assert.deepEqual(wide.f, [75, 55, 150, 70]);
  assert.deepEqual((pull([box], box.f, 'nw', at(0, 20), at(-20, 0), false).swap as ShapeStroke).f, [40, 40, 120, 80]);
  assert.deepEqual((pull([box], box.f, 'se', at(100, 80), at(100, 119), false).swap as ShapeStroke).f, [50, 70, 100, 100]);
  assert.deepEqual((pull([box], box.f, 'se', at(100, 80), at(200, 80), true).swap as ShapeStroke).f, [100, 80, 200, 120]);
  const least = pull([box], box.f, 'se', at(100, 80), at(-300, -300), false).swap as ShapeStroke;
  assert.ok(least.f[2] >= 8 && least.f[3] >= 8);
  same(cornersOf(least.f)[0], cornersOf(box.f)[0]);
});

test('文字の横のつまみ: 折り返す幅だけが変わり、左上と文字の大きさは変わらない', () => {
  const s = pull([word], word.f, 'side', at(110, 10), at(70, 14), false).swap as TextStroke;
  assert.deepEqual([s.f[2], s.own, s.z], [60, 1, 14]);
  same(cornersOf(s.f)[0], cornersOf(word.f)[0]);
});

test('矢印の端: つかんだ端だけが動き、向き（どちらが先か）は変わらない', () => {
  const tip = pull([arrow], arrow.f, 'till', at(100, 0), at(100, 100), false).swap as ShapeStroke;
  same(endsOf(tip.f)[0], at(0, 0)); same(endsOf(tip.f)[1], at(100, 100));
  const tail = pull([arrow], arrow.f, 'from', at(0, 0), at(0, 50), false).swap as ShapeStroke;
  same(endsOf(tail.f)[0], at(0, 50)); same(endsOf(tail.f)[1], at(100, 0));
  const flat = pull([arrow], arrow.f, 'from', at(0, 0), at(-50, 1), false).swap as ShapeStroke;
  same(endsOf(flat.f)[0], at(-50, 0)); same(endsOf(flat.f)[1], at(100, 0)); // 水平に近ければ水平
});

test('回す: 枠の中心で回り、まっすぐに近い所でぴったり止まる', () => {
  const m = pull([photo], photo.f, 'turn', at(100, 0), at(200, 100), false).move!;
  near(turnOf(m), 90); same(to(m, at(100, 100)), at(100, 100));
  near(turnOf(pull([photo], photo.f, 'turn', at(100, 0), at(103, 0), false).move!), 0);
  const tilted: PhotoStroke = { ...photo, f: [100, 100, 160, 120, 20] };
  near(turnOf(pull([tilted], tilted.f, 'turn', at(134, 6), at(101, 0), false).move!), -20); // 傾いた物を、まっすぐに戻せる
});
