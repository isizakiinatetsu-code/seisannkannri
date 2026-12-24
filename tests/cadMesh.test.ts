import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIECE, WHOLE, dashSteps, dashZoom, meshOf, regionFor, segmentsOf, shapesOf, type Mesh, type Region } from '../lib/cadMesh.ts';
import { inkOf, type CadDrawing } from '../lib/cadDrawing.ts';
import { buildDrawing } from '../lib/dxfBuild.ts';
import { FONT, bytesOf, dxf, emptyDrawing, ent } from './cad.ts';

const drawing = (more: Partial<CadDrawing>): CadDrawing => ({ ...emptyDrawing(), ...more });
const f64 = (...v: number[]) => Float64Array.from(v), u32 = (...v: number[]) => Uint32Array.from(v);
const mesh = (d: CadDrawing, region: Region = WHOLE) => meshOf(d, shapesOf(d), region);
/** 直線の点を、図面座標に戻す */
const points = (m: Mesh) => { const f = new Float32Array(m.lines), out: [number, number][] = []; for (let i = 0; i < f.length; i += 3) out.push([m.ox + f[i], m.oy + f[i + 1]]); return out; };
/** 曲線1つの、t(0〜1) の点。ink は色の青の値（どの図形かの目印）。画面を描くとき（lib/cadView.ts）と同じ式 */
const pieces = (m: Mesh) => {
  const f = new Float32Array(m.pieces), u = new Uint32Array(m.pieces), out = [];
  for (let i = 0; i < f.length; i += PIECE) {
    const [x0, y0, x1, y1, x2, y2, w, s0, len, total] = f.subarray(i, i + PIECE);
    out.push({ ink: (u[i + PIECE - 1] >>> 16) & 255, s0, len, total, w, at: (t: number): [number, number] => {
      const a = (1 - t) ** 2, b = 2 * w * t * (1 - t), c = t * t, q = a + b + c;
      return [m.ox + (a * x0 + b * x1 + c * x2) / q, m.oy + (a * y0 + b * y1 + c * y2) / q];
    } });
  }
  return out;
};
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} ≒ ${b}（${eps}）`);

test('大きな図面をどれだけ拡大しても、線の位置のずれは画面の1画素の1/10より小さい', () => {
  const w = 252300.123457, d = drawing({ lines: f64(0, 0, w, 90000.654321, 123456.789012, 44040.901234, 123457.789012, 44040.901234), lineInk: u32(1, 2) });
  const all = shapesOf(d);
  for (const k of [0.004, 0.1, 1, 10, 100, 4000]) { // 図面1mmが、画面で何画素か
    const at = { x: 123456.9, y: 44040.3, k, w: 1600, h: 1200 }, region = regionFor(all.bounds!, at, WHOLE), p = points(meshOf(d, all, region));
    const [x1, y1, x2, y2] = d.lines, len = Math.hypot(x2 - x1, y2 - y1);
    assert.equal(p.length, 4);
    for (const [x, y] of p.slice(0, 2)) near(((x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)) / len * k, 0, 0.1); // 長い線は、切られていても元の線の上
    const [a, b] = p.slice(-2);
    near((a[0] - 123456.789012) * k, 0, 0.1); near((a[1] - 44040.901234) * k, 0, 0.1); near((b[0] - a[0] - 1) * k, 0, 0.1);
    for (const [x, y] of p) assert.ok(Math.max(Math.abs(x - region.ox), Math.abs(y - region.oy)) * k <= 2 ** 18, `${k}`);
  }
});

test('見ている範囲は、外に出るか大きく拡大するまで作り直さない', () => {
  const all = { x0: 0, y0: 0, x1: 250000, y1: 90000 }, view = (x: number, y: number, k: number) => ({ x, y, k, w: 1000, h: 800 });
  assert.equal(regionFor(all, view(5, 5, 0.01), WHOLE), WHOLE);
  const r = regionFor(all, view(1000, 1000, 10), WHOLE);
  assert.notEqual(r, WHOLE);
  assert.equal(regionFor(all, view(1500, 900, 12), r), r);
  assert.notEqual(regionFor(all, view(90000, 900, 10), r), r); // 外に出た
  assert.notEqual(regionFor(all, view(1000, 1000, 50), r), r); // 拡大した
  assert.equal(regionFor(all, view(1000, 1000, 0.01), r), WHOLE);
});

test('円・円弧・折れ線の円弧・楕円は、どこを取っても元の曲線の上にある', () => {
  const d = drawing({
    arcs: f64(1000, 2000, 50, 0, 360, 1000, 2000, 80, 350, 20.5), arcInk: u32(1, 2),
    bulges: f64(0, 0, 100, 0, 1, 0, 0, 100, 0, -0.02), bulgeInk: u32(3, 4),
    curves: f64(500, 500, 30, 40, -8, 6, 1, 0.5), curveInk: u32(5),
  });
  const p = pieces(mesh(d)), of = (ink: number) => p.filter((q) => q.ink === ink).sort((a, b) => a.s0 - b.s0);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => of(i).length), [4, 1, 2, 1, 4]);
  const [arc] = of(2), [upper] = of(4);
  for (const t of [0, 0.1, 0.37, 0.5, 0.92, 1]) {
    for (const q of of(1)) near(Math.hypot(q.at(t)[0] - 1000, q.at(t)[1] - 2000), 50, 1e-4);
    near(Math.hypot(arc.at(t)[0] - 1000, arc.at(t)[1] - 2000), 80, 1e-4);
    for (const q of of(3)) { near(Math.hypot(q.at(t)[0] - 50, q.at(t)[1]), 50, 1e-4); assert.ok(q.at(t)[1] < 1e-4); } // ふくらみが正なら、進む向きの右側
    near(upper.at(t)[1], 100 * 0.02 / 2 * 4 * t * (1 - t), 2e-3); // 負なら左側。浅い円弧は放物線とほぼ同じ形
    for (const q of of(5)) {
      const [x, y] = q.at(t), u = ((x - 500) * 30 + (y - 500) * 40) / 2500, v = ((x - 500) * -8 + (y - 500) * 6) / 100;
      near(u * u + v * v, 1, 1e-4);
    }
  }
  near(arc.at(0)[0], 1000 + 80 * Math.cos((350 * Math.PI) / 180), 1e-4); near(arc.at(1)[1], 2000 + 80 * Math.sin((20.5 * Math.PI) / 180), 1e-4);
  near(arc.total, 80 * (30.5 * Math.PI) / 180, 1e-3);
  for (const i of [1, 3, 5]) of(i).forEach((q, n, all) => { if (n) for (const k of [0, 1]) near(q.at(0)[k], all[n - 1].at(1)[k], 1e-4); }); // つなぎ目が離れない
});

test('とても大きな円も、見ている範囲だけを細かく分けて正しく描く', () => {
  const r = 5e6, d = drawing({ arcs: f64(0, 0, r, 0, 360), arcInk: u32(1) }), k = 200, a = 0.7;
  const at = { x: r * Math.cos(a), y: r * Math.sin(a), k, w: 1600, h: 1200 }, all = shapesOf(d);
  const m = meshOf(d, all, regionFor(all.bounds!, at, WHOLE)), p = pieces(m);
  assert.ok(p.length > 0 && p.length < 20, `${p.length}`);
  for (const q of p) for (const t of [0, 0.3, 0.5, 1]) near((Math.hypot(...q.at(t)) - r) * k, 0, 0.1);
  assert.ok(p.some((q) => Math.hypot(q.at(0.5)[0] - at.x, q.at(0.5)[1] - at.y) * k < 2 ** 18));
});

test('曲線を分ける数は、ずれが画面の1/10画素に収まる数', () => {
  for (const r of [0.3, 5, 11, 400, 90000]) for (const k of [0.01, 1, 2.5]) {
    const m = mesh(drawing({ arcs: f64(0, 0, r, 0, 360), arcInk: u32(1) })), [g] = m.pieceGroups, n = segmentsOf(g.bend, k), [q] = pieces(m);
    for (let i = 0; i < n; i += Math.max(1, n >> 3)) {
      const [x1, y1] = q.at(i / n), [x2, y2] = q.at((i + 1) / n);
      assert.ok((r - Math.hypot((x1 + x2) / 2, (y1 + y2) / 2)) * k < 0.13, `r=${r} k=${k} n=${n}`);
    }
  }
  assert.equal(segmentsOf(-Infinity, 100), 1); // まっすぐな線
});

test('点線は、範囲で切られても、模様の続きから描ける', () => {
  const d = drawing({ lines: f64(0, 0, 100000, 0, 0, 0, 0, 10), lineInk: u32(inkOf(1, 1), 1) });
  d.info.dashes = [[], [0.25, -0.125]];
  const m = mesh(d, { ox: 50000, oy: 0, half: 100 }), [p] = pieces(m);
  near(p.at(0)[0], 49900, 0.01); near(p.at(1)[0], 50100, 0.01); near(p.s0, 49900, 0.01); near(p.len, 200, 0.01); near(p.total, 100000, 0.01);
  assert.deepEqual(m.pieceGroups.map((g) => [g.dash, g.count]), [[1, 1]]);
  assert.equal(m.lines.byteLength, 0); // もう1本の実線は、範囲の外
});

test('折れ線を通して続く点線は、手前の辺までの長さから始まる', () => {
  const d = drawing({ lines: f64(0, 0, 3, 4, 3, 4, 3, 10), lineInk: u32(inkOf(1, 1), inkOf(1, 1)), runs: f64(0, 0, 11, 1, 5, 11) });
  d.info.dashes = [[], [1, -1]];
  assert.deepEqual(pieces(mesh(d)).map((p) => [p.s0, p.len, p.total]), [[0, 5, 11], [5, 6, 11]]);
});

test('点線の目は、見える大きさまで2倍ずつ広げる。実寸より細かくはしない', () => {
  const dashes = [[], [0.25, -0.125], [1.25, -0.25, 0.25, -0.25]];
  assert.equal(dashZoom(dashes, 1000), 1);
  for (const k of [0.005, 0.02, 0.7, 3]) {
    const f = dashZoom(dashes, k);
    assert.ok(Number.isInteger(Math.log2(f)) && 0.125 * f * k >= 2 && 0.125 * f * k < 4, `${k} ${f}`);
  }
  assert.equal(dashZoom([[]], 1), 1);
  // 線と空きが交互になるように並べる。0は点なので、見える長さにする
  assert.deepEqual(dashSteps([0.5, -0.25, 0, -0.25], 4, 0.5), [2, 1, 0.5, 1]);
  assert.deepEqual(dashSteps([1, 1, -0.5, -0.5], 1, 0.1), [2, 1]);
  assert.deepEqual(dashSteps([-1, 2], 1, 0.1), [2, 1]);
});

test('文字は字の形ごとにまとめ、原本の図面の位置に置く', () => {
  const d = buildDrawing(bytesOf(dxf({ body: [ent('TEXT', 10, 1000, 20, 500, 40, 100, 1, 'ABA'), ent('TEXT', 10, 90000, 20, 0, 40, 100, 1, 'B')] })), FONT);
  const all = shapesOf(d), m = meshOf(d, all, WHOLE);
  assert.deepEqual(m.letterGroups.map((g) => g.count).sort(), [2, 2]);
  assert.ok(all.bounds!.x0 > 990 && all.bounds!.x0 < 1050 && all.bounds!.y1 > 580 && all.bounds!.y1 < 620, JSON.stringify(all.bounds));
  assert.deepEqual(meshOf(d, all, { ox: 1100, oy: 550, half: 400 }).letterGroups.reduce((n, g) => n + g.count, 0), 3);
  for (const g of all.glyphs) { // 三角形の番号は、全部の字の点を並べた中での番号。ほかの字の点を指さない
    const faces = all.faces.subarray(g.i, g.i + g.m);
    assert.ok(Math.min(...faces) === g.p && Math.max(...faces) === g.p + g.n - 1, JSON.stringify(g));
  }
});

test('塗りつぶしも、範囲で切って正しい形のまま渡す', () => {
  const d = drawing({ fillPts: f64(0, 0, 1e6, 0, 0, 1e6), fillInk: u32(1, 1, 1), fillIdx: u32(0, 1, 2) });
  const area = (m: Mesh) => { const f = new Float32Array(m.fills), id = m.fillIdx ?? Uint32Array.from({ length: f.length / 3 }, (_, i) => i); let s = 0; for (let i = 0; i < id.length; i += 3) { const [a, b, c] = [id[i] * 3, id[i + 1] * 3, id[i + 2] * 3]; s += Math.abs((f[b] - f[a]) * (f[c + 1] - f[a + 1]) - (f[c] - f[a]) * (f[b + 1] - f[a + 1])) / 2; } return s; };
  near(area(mesh(d)) / 5e11, 1, 1e-6);
  near(area(mesh(d, { ox: 0, oy: 0, half: 100 })), 10000, 1e-3); // 角の1/4
  near(area(mesh(d, { ox: 5e5, oy: 5e5, half: 100 })), 20000, 1); // 斜めの辺で半分に切れる
  assert.equal(mesh(d, { ox: -5000, oy: 0, half: 100 }).fills.byteLength, 0);
});

test('黒い線は、黒い背景で見えるように白で描く。点線と、何も無い図面も扱える', () => {
  const m = mesh(drawing({ lines: f64(0, 0, 1, 1, 0, 0, 1, 1), lineInk: u32(0x000000, 0x112233) })), c = new Uint8Array(m.lines);
  assert.deepEqual([...c.subarray(8, 12)], [255, 255, 255, 255]);
  assert.deepEqual([...c.subarray(24 + 8, 24 + 12)], [0x11, 0x22, 0x33, 255]);
  assert.equal(shapesOf(emptyDrawing()).bounds, null);
  assert.equal(mesh(emptyDrawing()).lines.byteLength, 0);
});
