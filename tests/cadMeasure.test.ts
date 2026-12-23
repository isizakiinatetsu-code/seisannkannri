import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slopeOf, collectCircles, nearestCircle } from '../lib/cadMeasure.ts';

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
  const cs = collectCircles({ entities: [
    { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 11 },
    { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 20 },
  ] });
  assert.equal(nearestCircle(cs, 11.5, 0, 2)?.r, 11);
  assert.equal(nearestCircle(cs, 0, 19, 2)?.r, 20);
  assert.equal(nearestCircle(cs, 0, 0, 2), null);
});

test('円弧: 描かれている側だけを拾う（0°をまたぐ弧も）', () => {
  const cs = collectCircles({ entities: [
    { type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: (330 * Math.PI) / 180, endAngle: Math.PI / 6 },
  ] });
  assert.equal(nearestCircle(cs, 10, 0, 1)?.r, 10);
  assert.equal(nearestCircle(cs, -10, 0, 1), null);
});

test('ブロック内の円: 拡大・回転・移動を反映し、歪む縮尺は対象外', () => {
  const blocks = { B: { position: { x: 1, y: 0 }, entities: [{ type: 'CIRCLE', center: { x: 3, y: 0 }, radius: 1 }] } };
  const at = (xScale: number, yScale: number) =>
    collectCircles({ blocks, entities: [{ type: 'INSERT', name: 'B', position: { x: 100, y: 50 }, xScale, yScale, rotation: 90 }] });
  const [c] = at(5, 5);
  near(c.x, 100); near(c.y, 60); near(c.r, 5);
  assert.equal(at(-5, 5).length, 1); // 反転は円のまま
  assert.equal(at(5, 2).length, 0); // 楕円になる
});

test('ポリラインの膨らみ(bulge)も円弧として半径が分かる', () => {
  // (0,0)→(10,0) の半円。bulge=1 は反時計回りの半円なので、弧は y<0 側
  const cs = collectCircles({ entities: [{ type: 'LWPOLYLINE', vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }] }] });
  near(cs[0].r, 5);
  assert.ok(nearestCircle(cs, 5, -5, 0.5));
  assert.equal(nearestCircle(cs, 5, 5, 0.5), null);
});
