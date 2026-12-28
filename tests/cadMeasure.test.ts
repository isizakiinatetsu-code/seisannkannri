import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slopeOf, nearestCircle, measureText, parseMeasure } from '../lib/cadMeasure.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≒ ${b}`);

test('勾配: 向きに関係なく、角度・％・1:n を返す', () => {
  for (const [a, b] of [[{ x: 0, y: 0 }, { x: 100, y: 1 }], [{ x: 100, y: 1 }, { x: 0, y: 0 }], [{ x: 0, y: 1 }, { x: 100, y: 0 }]]) {
    const s = slopeOf(a, b)!;
    near(s.percent!, 1); near(s.ratio!, 100); near(s.deg, 0.5729386976834859);
  }
});

test('勾配: 水平は1:nなし、垂直は％なし、同じ点は計測なし', () => {
  assert.deepEqual(slopeOf({ x: 0, y: 5 }, { x: 10, y: 5 }), { deg: 0, percent: 0, ratio: null });
  assert.deepEqual(slopeOf({ x: 3, y: 0 }, { x: 3, y: 9 }), { deg: 90, percent: null, ratio: 0 });
  assert.equal(slopeOf({ x: 1, y: 1 }, { x: 1, y: 1 }), null);
});

test('円: 円周の近くを指したときだけ拾い、重なっていれば近い方を選ぶ', () => {
  const cs = [{ x: 0, y: 0, r: 11 }, { x: 0, y: 0, r: 20 }];
  assert.equal(nearestCircle(cs, 11.5, 0, 2)?.r, 11);
  assert.equal(nearestCircle(cs, 0, 19, 2)?.r, 20);
  assert.equal(nearestCircle(cs, 0, 0, 2), null);
});

test('円弧: 描かれている側だけを拾う（どちら回りに作られた弧でも）', () => {
  for (const arc of [{ start: -0.5, mid: 0, end: 0.5 }, { start: 0.5, mid: 0, end: -0.5 }]) {
    assert.equal(nearestCircle([{ x: 0, y: 0, r: 10, arc }], 10, 0, 1)?.r, 10);
    assert.equal(nearestCircle([{ x: 0, y: 0, r: 10, arc }], -10, 0, 1), null);
  }
});

const P = (...v: number[]) => { const o = []; for (let i = 0; i < v.length; i += 2) o.push({ x: v[i], y: v[i + 1] }); return o; };

test('計測の表示文字: 種類ごとに測った値を出す', () => {
  assert.equal(measureText({ mode: 'dist', points: P(0, 0, 3000, 4000) }), '5,000');
  assert.equal(measureText({ mode: 'horiz', points: P(0, 0, 3000, 4000) }), '水平 3,000');
  assert.equal(measureText({ mode: 'vert', points: P(0, 0, 3000, 4000) }), '垂直 4,000');
  assert.equal(measureText({ mode: 'radius', points: P(5, 0), circle: { x: 0, y: 0, r: 75.5 } }), 'R75.5 φ151');
  assert.equal(measureText({ mode: 'angle', points: P(1, 0, 0, 0, 0, 1) }), '90.0°');
  assert.equal(measureText({ mode: 'slope', points: P(0, 0, 100, 2) }), '2.00%（1:50）');
  assert.equal(measureText({ mode: 'slope', points: P(0, 0, 100, 0) }), '水平');
  assert.equal(measureText({ mode: 'slope', points: P(0, 0, 0, 9) }), '垂直');
});

test('保存データの検証: 正しいものは必要な項目だけ残し、おかしいものは拒否する', () => {
  assert.deepEqual(
    parseMeasure({ mode: 'dist', points: [{ x: 1, y: 2, cx: 9 }, { x: 3, y: 4 }], evil: '<script>' }),
    { mode: 'dist', points: P(1, 2, 3, 4) },
  );
  assert.deepEqual(
    parseMeasure({ mode: 'radius', points: P(5, 0), circle: { x: 0, y: 0, r: 5, arc: {} } }),
    { mode: 'radius', points: P(5, 0), circle: { x: 0, y: 0, r: 5 } },
  );
  for (const bad of [
    null, 'x', {}, { mode: 'dist' },
    { mode: 'nope', points: P(0, 0, 1, 1) },
    { mode: 'toString', points: P(0, 0, 1, 1) },
    { mode: 'dist', points: P(0, 0) }, // 点が足りない
    { mode: 'angle', points: P(0, 0, 1, 1, 2, 2, 3, 3) }, // 点が多い
    { mode: 'dist', points: [{ x: '1', y: 0 }, { x: 1, y: 1 }] },
    { mode: 'dist', points: [{ x: NaN, y: 0 }, { x: 1, y: 1 }] },
    { mode: 'dist', points: [null, { x: 1, y: 1 }] },
    { mode: 'radius', points: P(5, 0) }, // 円が無い
    { mode: 'radius', points: P(5, 0), circle: { x: 0, y: 0, r: 0 } },
  ]) assert.equal(parseMeasure(bad), null, JSON.stringify(bad));
});
