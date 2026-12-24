import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTo, limitsOf, movedTo, partOf, toPx, toWorld, type XForm } from '../lib/cadView.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≒ ${b}`);
const all = { x0: 0, y0: 0, x1: 250000, y1: 90000 }, screen = { w: 1000, h: 800 };
const lim = limitsOf(all, screen);

test('図面座標と画面の画素は、行って戻っても同じ所。上が図面のプラス', () => {
  const f: XForm = { x0: 1000, y0: 5000, k: 0.25 };
  assert.deepEqual(toPx(f, { x: 1000, y: 5000 }), { cx: 0, cy: 0 });
  assert.deepEqual(toPx(f, { x: 1400, y: 4600 }), { cx: 100, cy: 100 });
  const p = toWorld(f, toPx(f, { x: 123456.789, y: -98765.4321 }));
  near(p.x, 123456.789); near(p.y, -98765.4321);
});

test('全体表示は、まわりに余白を残して、まん中に置く', () => {
  const f = fitTo(all, screen);
  const a = toPx(f, { x: 0, y: 90000 }), b = toPx(f, { x: 250000, y: 0 });
  near(a.cx, 50); near(b.cx, 950); near((a.cy + b.cy) / 2, 400);
  const tall = fitTo({ x0: 5, y0: 0, x1: 5, y1: 100 }, screen); // 縦線が1本だけの図面
  near(toPx(tall, { x: 5, y: 100 }).cy, 40); near(toPx(tall, { x: 5, y: 0 }).cx, 500);
  const dot = fitTo({ x0: 7, y0: 7, x1: 7, y1: 7 }, screen); // 点が1つだけの図面
  assert.ok(dot.k > 0 && Number.isFinite(dot.k)); near(toPx(dot, { x: 7, y: 7 }).cx, 500);
});

test('拡大・縮小しても、指やカーソルの下にあった所は動かない', () => {
  let f = fitTo(all, screen);
  const at = { cx: 700, cy: 300 }, p = toWorld(f, at);
  for (const by of [1.2, 3, 40, 0.5, 100]) { f = movedTo(f, at, at, by, lim); const q = toPx(f, p); near(q.cx, 700, 1e-4); near(q.cy, 300, 1e-4); }
});

test('動かすと、つかんだ所が指についてくる', () => {
  const f = movedTo(fitTo(all, screen), { cx: 500, cy: 400 }, { cx: 540, cy: 380 }, 1, lim);
  near(toPx(f, { x: 125000, y: 45000 }).cx, 540); near(toPx(f, { x: 125000, y: 45000 }).cy, 380);
});

test('図面を見失わない（まん中は図面の外に出ない・小さくなりすぎない・拡大しすぎない）', () => {
  const start = fitTo(all, screen), mid = { cx: 500, cy: 400 };
  const far = movedTo(start, mid, { cx: 90000, cy: -90000 }, 1, lim), c = toWorld(far, mid);
  near(c.x, 0); near(c.y, 0);
  near(movedTo(start, mid, mid, 1e-9, lim).k, start.k / 8, 1e-9);
  const deep = movedTo(start, mid, mid, 1e30, lim);
  assert.ok(deep.k >= 100 && Number.isFinite(deep.k), `${deep.k}`); // 1mmが100画素以上まで拡大できる
  // 遠くに1つだけ離れた図形があって全体がとても大きくても、1mmが1000画素になるまで拡大できる
  const wide = limitsOf({ x0: 0, y0: 0, x1: 1e9, y1: 10 }, screen);
  assert.ok(movedTo({ x0: 0, y0: 0, k: 1 }, mid, mid, 1e30, wide).k >= 1000);
});

test('拡大鏡は、狙った所をまん中に、決めた倍率で見せる', () => {
  const f = fitTo(all, screen), at = { cx: 321, cy: 123 }, z = partOf(f, at, 172, 4), c = toPx(z, toWorld(f, at));
  near(c.cx, 86, 1e-4); near(c.cy, 86, 1e-4); near(z.k, f.k * 4);
});
