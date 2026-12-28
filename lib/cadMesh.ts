// 図面の表（CadDrawing）→ GPUに渡す点。描くのは lib/cadView.ts。
//
// GPUは小数を7桁ほどしか持てないので、図面座標をそのまま渡すと、大きな図面を拡大したときに線がずれる。
// そこで「原点からの差」だけを渡す。拡大して図面全体が画面の約26万画素ぶんを超えたら、見ている所の近くだけを、
// そこを原点にして倍精度で切り出し直す。これで、どの倍率でも位置のずれは画面の1画素の1/10より小さい。
import { arcOfBulge, sweepOf, turn, type CadDrawing, type Glyph } from './cadDrawing.ts';
import { placeText } from './cadText.ts';

export interface Bounds { x0: number; y0: number; x1: number; y1: number }
/** 渡す範囲。中心と、中心から端までの長さ（図面の単位） */
export interface Region { ox: number; oy: number; half: number }
export const WHOLE: Region = { ox: 0, oy: 0, half: Infinity }; // 図面全体。原点は図面のまん中にする

const LIMIT = 2 ** 18; // 範囲の大きさの上限（画面の画素）
/** 見ている所 at（まん中 x,y・1単位の画素数 k・画面の大きさ w,h）を描くのに使う範囲。いまの now で足りれば now のまま。 */
export function regionFor(all: Bounds, at: { x: number; y: number; k: number; w: number; h: number }, now: Region): Region {
  const { x, y, k, w, h } = at;
  if (Math.max(all.x1 - all.x0, all.y1 - all.y0) * k <= LIMIT) return WHOLE;
  const fits = now.half * k <= LIMIT && Math.abs(x - now.ox) + w / 2 / k <= now.half && Math.abs(y - now.oy) + h / 2 / k <= now.half;
  return fits ? now : { ox: x, oy: y, half: LIMIT / 2 / k };
}

/**
 * 倍率が変わっても作り直さなくてよいもの（倍精度の図面座標）。
 * 曲線はすべて、90°以下に分けた「2次曲線」にそろえる。両端 P0・P2 と接線の交点 P1、重み w で、円弧も楕円も端数なく表せる。
 */
export interface Shapes {
  pieces: Float64Array; pieceInk: Uint32Array; // P0 P1 P2 w 手前までの長さ 長さ 全長（10個ずつ）。点線の直線も w=1 でここに入る
  letters: Float64Array; letterInk: Uint32Array; letterOf: Uint16Array; // 置き方6個ずつ。字の形の順に並ぶ
  glyphs: Glyph[]; faces: Uint32Array; // 字の形と、その三角形の番号（全部の字の点を並べた中での番号）
  bounds: Bounds | null;
}
const RAW = 10;
/** 2次曲線の、t(0〜1) の点 */
const onCurve = (p: ArrayLike<number>, i: number, t: number): [number, number] => {
  const a = (1 - t) ** 2, b = 2 * p[i + 6] * t * (1 - t), c = t * t, q = a + b + c;
  return [(a * p[i] + b * p[i + 2] + c * p[i + 4]) / q, (a * p[i + 1] + b * p[i + 3] + c * p[i + 5]) / q];
};

export function shapesOf(d: CadDrawing): Shapes {
  const raw: number[] = [], inks: number[] = [];
  const add = (ink: number, ...v: number[]) => { for (const n of v) raw.push(n); inks.push(ink); };
  const straight = (ink: number, x1: number, y1: number, x2: number, y2: number, before: number, total: number) =>
    add(ink, x1, y1, (x1 + x2) / 2, (y1 + y2) / 2, x2, y2, 1, before, Math.hypot(x2 - x1, y2 - y1), total);

  // 点線の直線。模様が折れ線を通して続くものは、手前の辺までの長さから始める
  for (let i = 0, r = 0; i < d.lineInk.length; i++) {
    const run = d.runs[r] === i ? (r += 3) - 3 : -1;
    if (d.lineInk[i] >>> 24 === 0) continue;
    const [x1, y1, x2, y2] = d.lines.subarray(i * 4, i * 4 + 4);
    straight(d.lineInk[i], x1, y1, x2, y2, run < 0 ? 0 : d.runs[run + 1], run < 0 ? Math.hypot(x2 - x1, y2 - y1) : d.runs[run + 2]);
  }
  for (let i = 0; i < d.softInk.length; i++) {
    const [x1, y1, x2, y2, before, total] = d.soft.subarray(i * 6, i * 6 + 6);
    if (d.softInk[i] >>> 24) straight(d.softInk[i], x1, y1, x2, y2, before, total);
  }
  for (let i = 0; i < d.arcInk.length; i++) {
    const [x, y, r, from, to] = d.arcs.subarray(i * 5, i * 5 + 5), sweep = sweepOf(from, to), n = Math.ceil(sweep / 90), step = sweep / n;
    const w = Math.cos((step * Math.PI) / 360), len = (r * step * Math.PI) / 180;
    for (let j = 0; j < n; j++) {
      const [a, m, b] = [0, 0.5, 1].map((t) => turn(from + (j + t) * step));
      add(d.arcInk[i], x + r * a[0], y + r * a[1], x + (r * m[0]) / w, y + (r * m[1]) / w, x + r * b[0], y + r * b[1], w, len * j, len, len * n);
    }
  }
  for (let i = 0; i < d.bulgeInk.length; i++) {
    const [x1, y1, x2, y2, bulge] = d.bulges.subarray(i * 5, i * 5 + 5), { x, y, r, start, sweep } = arcOfBulge(x1, y1, x2, y2, bulge);
    const n = Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9), half = sweep / n / 2, w = Math.cos(half), len = Math.abs((r * sweep) / n);
    if (n === 1) { // ごく浅い円弧は中心がとても遠いので、両端から直接求める
      const k = Math.tan(half) / 2;
      add(d.bulgeInk[i], x1, y1, (x1 + x2) / 2 + (y2 - y1) * k, (y1 + y2) / 2 - (x2 - x1) * k, x2, y2, w, 0, len, len);
      continue;
    }
    const at = (a: number, far = r): [number, number] => [x + far * Math.cos(a), y + far * Math.sin(a)];
    for (let j = 0; j < n; j++) {
      const a = start + half * 2 * j;
      add(d.bulgeInk[i], ...(j ? at(a) : [x1, y1]), ...at(a + half, r / w), ...(j < n - 1 ? at(a + half * 2) : [x2, y2]), w, len * j, len, len * n);
    }
  }
  for (let i = 0; i < d.curveInk.length; i++) {
    const [x, y, ux, uy, vx, vy, from, to] = d.curves.subarray(i * 8, i * 8 + 8), full = 2 * Math.PI, turned = (((to - from) % full) + full) % full;
    const sweep = turned < 1e-9 ? full : turned, n = Math.ceil(sweep / (Math.PI / 2) - 1e-9), step = sweep / n, w = Math.cos(step / 2);
    const at = (a: number, far = 1): [number, number] => [x + (ux * Math.cos(a) + vx * Math.sin(a)) * far, y + (uy * Math.cos(a) + vy * Math.sin(a)) * far];
    const size = (j: number) => { let s = 0; for (let q = 0; q < 8; q++) { const [p, e] = [at(from + step * (j + q / 8)), at(from + step * (j + (q + 1) / 8))]; s += Math.hypot(e[0] - p[0], e[1] - p[1]); } return s; };
    const lens = Array.from({ length: n }, (_, j) => size(j)), total = lens.reduce((a, b) => a + b, 0);
    let before = 0;
    for (let j = 0; j < n; j++) { const a = from + step * j; add(d.curveInk[i], ...at(a), ...at(a + step / 2, 1 / w), ...at(a + step), w, before, lens[j], total); before += lens[j]; }
  }

  // 文字。1字ずつの置き方を、字の形の順に並べる
  const glyphs = Object.values(d.info.glyphs), number = new Map(glyphs.map((g, i) => [g, i])), placed: number[] = [], of: number[] = [], color: number[] = [];
  d.info.strings.forEach((_, i) => placeText(d, i, (g, at) => {
    if (g.m) { for (const v of at) placed.push(v); of.push(number.get(g)!); color.push(d.textInk[i]); }
  }));
  const faces = Uint32Array.from(d.glyphIdx);
  for (const g of glyphs) for (let i = g.i; i < g.i + g.m; i++) faces[i] += g.p;
  const order = Uint32Array.from(of, (_, i) => i).sort((a, b) => of[a] - of[b] || a - b), letters = new Float64Array(placed.length);
  order.forEach((from, to) => { for (let k = 0; k < 6; k++) letters[to * 6 + k] = placed[from * 6 + k]; });

  const b: Bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const see = (x: number, y: number) => { if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y; };
  for (const xy of [d.lines, d.dots, d.fillPts]) for (let i = 0; i < xy.length; i += 2) see(xy[i], xy[i + 1]);
  for (let i = 0; i < d.soft.length; i += 6) { see(d.soft[i], d.soft[i + 1]); see(d.soft[i + 2], d.soft[i + 3]); }
  for (let i = 0; i < raw.length; i += RAW) for (const t of [0, 0.25, 0.5, 0.75, 1]) see(...onCurve(raw, i, t));
  for (let i = 0; i < of.length; i++) {
    const g = glyphs[of[i]];
    for (const u of [g.x0, g.x1]) for (const v of [0, 1]) see(placed[i * 6] * u + placed[i * 6 + 2] * v + placed[i * 6 + 4], placed[i * 6 + 1] * u + placed[i * 6 + 3] * v + placed[i * 6 + 5]);
  }
  return {
    pieces: Float64Array.from(raw), pieceInk: Uint32Array.from(inks), letters, letterInk: Uint32Array.from(order, (i) => color[i]), letterOf: Uint16Array.from(order, (i) => of[i]),
    glyphs, faces, bounds: b.x0 <= b.x1 ? b : null,
  };
}

/** GPUに渡す点。どれも「原点からの差」で、色は RGBA の4バイト。 */
export interface Mesh {
  ox: number; oy: number;
  lines: ArrayBuffer; // 実線。x y 色 が2点ずつ
  pieces: ArrayBuffer; pieceGroups: { dash: number; bend: number; from: number; count: number }[]; // P0 P1 P2 w 手前 長さ 全長 色
  dots: ArrayBuffer; // x y 色
  fills: ArrayBuffer; fillIdx: Uint32Array | null; // x y 色。番号が無ければ、3点ずつで三角形
  letters: ArrayBuffer; letterGroups: { glyph: number; from: number; count: number }[]; // 置き方6個 色
}
export const PIECE = 11, LETTER = 7;

/** 色を GPU の並び(RGBA)に。黒は、黒い背景で見えるように白で描く（CADと同じ） */
const paint = (ink: number) => { const c = ink & 0xffffff || 0xffffff; return (0xff000000 | ((c & 255) << 16) | (c & 0xff00) | (c >>> 16)) >>> 0; };

/** 数が前もって分からない点を、後ろに足していく入れ物 */
class Grow {
  f = new Float32Array(1024); u = new Uint32Array(this.f.buffer); n = 0;
  add(ink: number, ...v: number[]) {
    if (this.n + v.length + 1 > this.f.length) { const old = this.f; this.f = new Float32Array(old.length * 2); this.f.set(old); this.u = new Uint32Array(this.f.buffer); }
    for (const x of v) this.f[this.n++] = x;
    this.u[this.n++] = ink;
  }
  done = () => this.f.buffer.slice(0, this.n * 4) as ArrayBuffer;
}

/** 線（原点からの差）のうち、範囲 ±half に入っている部分。無ければ null */
function inside(x1: number, y1: number, x2: number, y2: number, half: number): [number, number] | null {
  let a = 0, b = 1;
  for (const [p, d] of [[x1, x2 - x1], [y1, y2 - y1]]) {
    if (d === 0) { if (Math.abs(p) > half) return null; continue; }
    const u = (-half - p) / d, v = (half - p) / d;
    a = Math.max(a, Math.min(u, v)); b = Math.min(b, Math.max(u, v));
  }
  return a < b ? [a, b] : null;
}

export function meshOf(d: CadDrawing, all: Shapes, { ox, oy, half }: Region): Mesh {
  const whole = half === Infinity;
  if (whole && all.bounds) { ox = (all.bounds.x0 + all.bounds.x1) / 2; oy = (all.bounds.y0 + all.bounds.y1) / 2; }

  const lines = new Float32Array((d.lineInk.length + d.softInk.length) * 6), lineInk = new Uint32Array(lines.buffer);
  let n = 0;
  const line = (x1: number, y1: number, x2: number, y2: number, ink: number) => {
    if (!whole && (Math.abs(x1) > half || Math.abs(y1) > half || Math.abs(x2) > half || Math.abs(y2) > half)) {
      if ((x1 < -half && x2 < -half) || (x1 > half && x2 > half) || (y1 < -half && y2 < -half) || (y1 > half && y2 > half)) return;
      const t = inside(x1, y1, x2, y2, half), dx = x2 - x1, dy = y2 - y1;
      if (!t) return;
      x2 = x1 + dx * t[1]; y2 = y1 + dy * t[1]; x1 += dx * t[0]; y1 += dy * t[0];
    }
    lines[n] = x1; lines[n + 1] = y1; lines[n + 3] = x2; lines[n + 4] = y2; lineInk[n + 2] = lineInk[n + 5] = paint(ink); n += 6;
  };
  for (let i = 0, k = 0; i < d.lineInk.length; i++, k += 4) if (d.lineInk[i] >>> 24 === 0) line(d.lines[k] - ox, d.lines[k + 1] - oy, d.lines[k + 2] - ox, d.lines[k + 3] - oy, d.lineInk[i]);
  for (let i = 0, k = 0; i < d.softInk.length; i++, k += 6) if (d.softInk[i] >>> 24 === 0) line(d.soft[k] - ox, d.soft[k + 1] - oy, d.soft[k + 2] - ox, d.soft[k + 3] - oy, d.softInk[i]);

  // 曲線と点線。線種と曲がりの大きさごとにまとめる（まとめて同じ数に分けて描く）
  const groups = new Map<number, Grow>();
  const piece = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, w: number, before: number, len: number, total: number, ink: number, depth: number) => {
    if (!whole) {
      const l = Math.min(x0, x1, x2), r = Math.max(x0, x1, x2), b = Math.min(y0, y1, y2), t = Math.max(y0, y1, y2);
      if (r < -half || l > half || t < -half || b > half) return;
      const out = Math.max(-l, r, -b, t);
      if (w === 1 && out > half) {
        const c = inside(x0, y0, x2, y2, half), dx = x2 - x0, dy = y2 - y0;
        if (!c) return;
        x2 = x0 + dx * c[1]; y2 = y0 + dy * c[1]; x0 += dx * c[0]; y0 += dy * c[0]; x1 = (x0 + x2) / 2; y1 = (y0 + y2) / 2; before += len * c[0]; len *= c[1] - c[0];
      } else if (out > half * 1.5 && depth < 50) { // 範囲から大きくはみ出す曲線は、半分ずつに分けて外側を捨てる
        const q = 1 + w, ax = (x0 + w * x1) / q, ay = (y0 + w * y1) / q, bx = (w * x1 + x2) / q, by = (w * y1 + y2) / q, mx = (ax + bx) / 2, my = (ay + by) / 2, v = Math.sqrt(q / 2);
        piece(x0, y0, ax, ay, mx, my, v, before, len / 2, total, ink, depth + 1);
        piece(mx, my, bx, by, x2, y2, v, before + len / 2, len / 2, total, ink, depth + 1);
        return;
      }
    }
    const bend = w === 1 ? 0 : Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), key = (ink >>> 24) * 256 + (bend > 0 ? Math.max(-100, Math.min(100, Math.ceil(Math.log2(bend)))) + 101 : 0);
    let g = groups.get(key);
    if (!g) groups.set(key, g = new Grow());
    g.add(paint(ink), x0, y0, x1, y1, x2, y2, w, before, len, total);
  };
  for (let i = 0, k = 0; i < all.pieceInk.length; i++, k += RAW) {
    const p = all.pieces;
    piece(p[k] - ox, p[k + 1] - oy, p[k + 2] - ox, p[k + 3] - oy, p[k + 4] - ox, p[k + 5] - oy, p[k + 6], p[k + 7], p[k + 8], p[k + 9], all.pieceInk[i], 0);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b), pieces = new Float32Array(keys.reduce((s, k) => s + groups.get(k)!.n, 0)), pieceGroups: Mesh['pieceGroups'] = [];
  let from = 0;
  for (const k of keys) {
    const g = groups.get(k)!;
    pieces.set(g.f.subarray(0, g.n), from * PIECE); // 色も、同じビットのまま写る
    pieceGroups.push({ dash: k >> 8, bend: k & 255 ? (k & 255) - 101 : -Infinity, from, count: g.n / PIECE });
    from += g.n / PIECE;
  }

  const dots = new Grow();
  for (let i = 0; i < d.dotInk.length; i++) {
    const x = d.dots[i * 2] - ox, y = d.dots[i * 2 + 1] - oy;
    if (Math.abs(x) <= half && Math.abs(y) <= half) dots.add(paint(d.dotInk[i]), x, y);
  }

  const fills = new Grow();
  if (whole) d.fillInk.forEach((c, i) => fills.add(paint(c), d.fillPts[i * 2] - ox, d.fillPts[i * 2 + 1] - oy));
  else for (let i = 0; i < d.fillIdx.length; i += 3) {
    let shape: [number, number][] = [0, 1, 2].map((k) => { const v = d.fillIdx[i + k] * 2; return [d.fillPts[v] - ox, d.fillPts[v + 1] - oy]; });
    for (const axis of [0, 1]) for (const side of [-1, 1]) { // 範囲の4辺で順に切る
      const kept: [number, number][] = [];
      shape.forEach((p, j) => {
        const q = shape[(j + 1) % shape.length], a = half - side * p[axis], b = half - side * q[axis];
        if (a >= 0) kept.push(p);
        if (a >= 0 !== b >= 0) { const t = a / (a - b); kept.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
      });
      shape = kept;
    }
    for (let j = 2; j < shape.length; j++) for (const p of [shape[0], shape[j - 1], shape[j]]) fills.add(paint(d.fillInk[d.fillIdx[i]]), ...p);
  }

  const letters = new Grow(), letterGroups: Mesh['letterGroups'] = [];
  for (let i = 0, k = 0; i < all.letterOf.length; i++, k += 6) {
    const [a, b, c, e] = all.letters.subarray(k, k + 4), x = all.letters[k + 4] - ox, y = all.letters[k + 5] - oy, size = 1.6 * (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(e));
    if (Math.abs(x) - size > half || Math.abs(y) - size > half) continue;
    const last = letterGroups[letterGroups.length - 1], glyph = all.letterOf[i];
    if (last?.glyph === glyph) last.count++; else letterGroups.push({ glyph, from: letters.n / LETTER, count: 1 });
    letters.add(paint(all.letterInk[i]), a, b, c, e, x, y);
  }
  return { ox, oy, lines: lines.buffer.slice(0, n * 4), pieces: pieces.buffer, pieceGroups, dots: dots.done(), fills: fills.done(), fillIdx: whole ? d.fillIdx : null, letters: letters.done(), letterGroups };
}

export const MAX_SEGMENTS = 2048;
/** 曲がりの大きさが 2^bend 以下の曲線を、倍率 k（1単位の画素数）で描くときに分ける数。ずれは1画素の1/10ほどに収まる */
export const segmentsOf = (bend: number, k: number) => Math.min(MAX_SEGMENTS, Math.max(1, Math.ceil(Math.sqrt(3 * 2 ** bend * k))));

const MIN_GAP = 2; // 点線の空きは、画面でこの画素数より細かくしない
/**
 * 点線の目を広げる倍率。図面の点線は1目が0.4mmほどで、実寸のままでは縮小したときに実線に見える。
 * CADの「線種の尺度」と同じ考えで、いちばん細かい空きが見える大きさになるまで2倍ずつ広げる（線種どうしの大きさの比は変えない）。
 */
export function dashZoom(dashes: number[][], k: number): number {
  let gap = Infinity;
  for (const p of dashes) for (const v of p) if (v < 0) gap = Math.min(gap, -v);
  return gap === Infinity ? 1 : 2 ** Math.max(0, Math.ceil(Math.log2(MIN_GAP / (gap * k))));
}
/** 線種の模様を、線・空き・線・空き…の長さの並びにする。点（長さ0）は dot の長さの線にする */
export function dashSteps(pattern: number[], zoom: number, dot: number): number[] {
  const steps: { on: boolean; len: number }[] = [];
  for (const v of pattern) {
    const on = v >= 0, len = v === 0 ? dot : Math.abs(v) * zoom, last = steps[steps.length - 1];
    if (last?.on === on) last.len += len; else steps.push({ on, len });
  }
  if (steps.length > 1 && !steps[0].on) steps.push(steps.shift()!); // 必ず線から始める
  for (let i = 1; i < steps.length; i++) if (steps[i].on === steps[i - 1].on) { steps[i - 1].len += steps[i].len; steps.splice(i--, 1); }
  return steps.map((s) => s.len);
}
