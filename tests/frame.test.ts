import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchored, away, boxOfPoints, cornersOf, holds, inside, into, moveFrame, outOf, sizeOf, slide, spin, to, turnOf, type Frame } from '../lib/frame.ts';

const near = (a: number, b: number, e = 0.011) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const same = (a: { x: number; y: number }, b: { x: number; y: number }) => { near(a.x, b.x); near(a.y, b.y); };

test('回す・大きくするとき、中心にした所は動かない', () => {
  const at = { x: 30, y: -12 };
  same(to(spin(at, 2.5, 70), at), at);
  same(to(spin({ x: 0, y: 0 }, 2, 90), { x: 1, y: 0 }), { x: 0, y: 2 }); // 右回り（紙は下が＋）
  near(sizeOf(spin(at, 2.5, 70)), 2.5);
  near(turnOf(spin(at, 2.5, 70)), 70);
});

test('枠の動かし方: 場所・大きさ・傾きが一緒に変わる。傾きが0なら書かない', () => {
  assert.deepEqual(moveFrame([10, 20, 40, 8], slide(5, -5)), [15, 15, 40, 8]);
  assert.deepEqual(moveFrame([10, 0, 40, 8, 80], spin({ x: 0, y: 0 }, 2, 100)), [-3.47, 19.7, 80, 16, -180]);
  assert.deepEqual(moveFrame([0, 0, 40, 8, 30], spin({ x: 0, y: 0 }, 1, -30)), [0, 0, 40, 8]);
});

test('四すみは、傾けても枠と一緒に回る', () => {
  const f: Frame = [100, 100, 40, 20, 90];
  const [nw, ne, se, sw] = cornersOf(f);
  same(nw, { x: 110, y: 80 }); same(ne, { x: 110, y: 120 }); same(se, { x: 90, y: 120 }); same(sw, { x: 90, y: 80 });
  assert.deepEqual(boxOfPoints([nw, ne, se, sw], 1).map(Math.round), [89, 79, 111, 121]);
});

test('紙の位置と、傾いた物の中の位置を行き来できる', () => {
  const f: Frame = [50, 60, 40, 20, 33];
  const p = { x: 57, y: 71 };
  const q = into(f, p);
  same(outOf(f, q.x, q.y), p);
});

test('押した所が枠の中か（傾いていても正しい・ゆとりを足せる）', () => {
  const f: Frame = [0, 0, 100, 10, 45];
  assert.equal(holds(f, { x: 30, y: 30 }), true);
  assert.equal(holds(f, { x: 30, y: -30 }), false);
  assert.equal(holds([0, 0, 100, 10], { x: 0, y: 8 }), false);
  assert.equal(holds([0, 0, 100, 10], { x: 0, y: 8 }, 4), true);
});

test('大きさを変えても、押さえた角は動かない（傾いていても）', () => {
  const f: Frame = [50, 50, 60, 30, 40], g = anchored(f, -1, -1, 90, 80); // 左上を押さえる
  same(cornersOf(g)[0], cornersOf(f)[0]);
  assert.deepEqual([g[2], g[3], g[4]], [90, 80, 40]);
  same(cornersOf(anchored(f, 1, 1, 10, 10))[2], cornersOf(f)[2]); // 右下を押さえる
});

test('囲んだ中かどうか。へこんだ囲みの外側は中ではない', () => {
  const u = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 20, y: 30 }, { x: 20, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 30 }, { x: 0, y: 30 }];
  assert.equal(inside(u, { x: 5, y: 20 }), true);
  assert.equal(inside(u, { x: 15, y: 20 }), false);
  assert.equal(inside(u, { x: 25, y: 20 }), true);
});

test('線分までの距離', () => {
  near(away({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  near(away({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
  near(away({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }), 5);
});
