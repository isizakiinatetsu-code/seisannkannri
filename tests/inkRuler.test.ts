import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame } from '../lib/frame.ts';
import { along, angleText, marksOf, nextAngle, tidyAngle } from '../lib/inkRuler.ts';

const near = (a: number, b: number, e = 0.001) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const flat: Frame = [200, 100, 400, 80];

test('縁の近くから書き始めると、線は縁に沿う（線の太さの半分だけ外を通る）', () => {
  const top = along(flat, { x: 100, y: 52 }, 2, 28)!;
  assert.deepEqual(top({ x: 300, y: 10 }), { x: 300, y: 58 });
  const bottom = along(flat, { x: 100, y: 125 }, 1, 28)!; // 定規の上から書き始めても、近いほうの縁に沿う
  assert.deepEqual(bottom({ x: 150, y: 90 }), { x: 150, y: 141 });
});

test('傾けた定規でも、書いた点は必ず1本の直線に乗る', () => {
  const pull = along([200, 100, 400, 80, 30], { x: 200, y: 50 }, 1.5, 28)!;
  const [a, b, c] = [{ x: 100, y: 0 }, { x: 180, y: 90 }, { x: 320, y: 60 }].map(pull);
  near(((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / Math.hypot(c.x - a.x, c.y - a.y), 0);
  near((Math.atan2(c.y - a.y, c.x - a.x) * 180) / Math.PI, 30);
});

test('縁から離れた所から書き始めたら、沿わせない', () => {
  assert.equal(along(flat, { x: 100, y: 20 }, 1, 28), null);
  assert.equal(along(flat, { x: 700, y: 58 }, 1, 28), null);
});

test('角度は、水平からの 0〜180 度で出す（右上がりが＋）', () => {
  assert.equal(angleText(0), '0°');
  assert.equal(angleText(-30), '30°');
  assert.equal(angleText(30), '150°');
  assert.equal(angleText(180), '0°');
  assert.equal(angleText(-12.34), '12.3°');
});

test('水平・45度・垂直に近ければ、ぴったり止まる', () => {
  assert.equal(tidyAngle(1.2), 0);
  assert.equal(tidyAngle(-46), -45);
  assert.equal(tidyAngle(88.9), 90);
  assert.equal(tidyAngle(10), 10);
});

test('角度を押すと 0・45・90・135 度の順に替わる', () => {
  assert.equal(angleText(nextAngle(0)), '45°');
  assert.equal(angleText(nextAngle(-45)), '90°');
  assert.equal(angleText(nextAngle(-90)), '135°');
  assert.equal(angleText(nextAngle(45)), '0°');
  assert.equal(angleText(nextAngle(-20)), '45°');
});

test('目盛りは、詰まりすぎない間隔にする。長い目盛りと数字は、きりのよい所だけ', () => {
  const near10 = marksOf(4, 200);
  assert.deepEqual([near10[1].mm, near10[1].at], [1, 4]);
  assert.deepEqual(near10.filter((m) => m.label).map((m) => m.label).slice(0, 3), ['0', '10', '20']);
  const far = marksOf(0.8, 400);
  assert.ok(far[1].at >= 4 && far.filter((m) => m.label).every((m, i, all) => !i || m.at - all[i - 1].at >= 34));
  assert.deepEqual(marksOf(0, 400), []);
});
