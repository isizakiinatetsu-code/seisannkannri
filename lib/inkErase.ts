import { apart, away, join, r2, type Box, type P } from './frame.ts';
import type { InkPoint, LineStroke, Stroke } from './ink.ts';
import { boundsOf } from './inkItem.ts';
import { asLines } from './inkShape.ts';

// 消しゴム。消した跡を上から塗るのではなく、線そのものを切り分ける。
// 残った線はふつうの線なので、あとから動かしたり、もう一度消したりしても崩れない。

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 線の1区間 p→q のうち、消える範囲 [始め, 終わり]（0〜1）。触れなければ null */
function hitRange(p: InkPoint, q: InkPoint, reach: number, a: P, b: P): [number, number] | null {
  const d = (t: number) => away({ x: lerp(p[0], q[0], t), y: lerp(p[1], q[1], t) }, a, b) - reach;
  // 距離は「近づいて、離れる」の1回だけなので、いちばん近い所から両側へ境目を探す
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const m = (hi - lo) / 3;
    if (d(lo + m) < d(hi - m)) hi -= m; else lo += m;
  }
  const best = [0, 1, (lo + hi) / 2].reduce((m, t) => (d(t) < d(m) ? t : m));
  if (d(best) >= 0) return null;
  const edge = (end: number) => {
    if (d(end) < 0) return end;
    let inside = best, outside = end;
    for (let i = 0; i < 24; i++) { const m = (inside + outside) / 2; if (d(m) < 0) inside = m; else outside = m; }
    return outside;
  };
  return [edge(0), edge(1)];
}

const lengthOf = (pts: InkPoint[]) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/**
 * 半径 r の消しゴムが a→b と動いたあとの線。触れなければ null、全部消えれば []。
 * 線の太さの分も含めて当たりを見るので、残った線の丸い端が消した所へはみ出さない。
 */
export function eraseLine(s: LineStroke, a: P, b: P, r: number): LineStroke[] | null {
  const reach = (f = 1) => r + (s.w * f) / 2;
  const { pts } = s;
  if (pts.length === 1) return away({ x: pts[0][0], y: pts[0][1] }, a, b) < reach(pts[0][2]) ? [] : null;

  const pieces: InkPoint[][] = [];
  let piece: InkPoint[] = [];
  let hit = false;
  const cut = (p: InkPoint, q: InkPoint, t: number): InkPoint => {
    const x = r2(lerp(p[0], q[0], t)), y = r2(lerp(p[1], q[1], t)), f = r2(lerp(p[2] ?? 1, q[2] ?? 1, t));
    return f === 1 ? [x, y] : [x, y, f];
  };
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    if (i === 1) piece.push(p);
    const range = hitRange(p, q, reach(((p[2] ?? 1) + (q[2] ?? 1)) / 2), a, b);
    if (!range) { piece.push(q); continue; }
    hit = true;
    if (range[0] > 0 && piece.length) piece.push(cut(p, q, range[0]));
    if (piece.length) pieces.push(piece);
    piece = range[1] < 1 ? [cut(p, q, range[1]), q] : [];
  }
  if (!hit) return null;
  if (piece.length) pieces.push(piece);
  const least = Math.max(1, s.w / 2);
  return pieces.filter((p) => p.length > 1 && lengthOf(p) >= least).map((p) => ({ ...s, pts: p }));
}

/**
 * 紙全体に消しゴムをかける。何にも当たらなければ null。box は描き直す範囲。
 * whole なら、触れた線をまるごと消す。文字・付箋・写真と、以前の版の「塗って消した跡」(t: 'e') には触れない。
 */
export function eraseAll(strokes: readonly Stroke[], a: P, b: P, r: number, whole: boolean, stamps = true): { strokes: Stroke[]; box: Box } | null {
  const swept: Box = [Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r];
  /** 消したあとに残るもの。触れなければ null */
  const rest = (s: Stroke): Stroke[] | null => {
    if (s.t === 'p') return eraseLine(s, a, b, r);
    if (s.t === 's') return stamps && away(s, a, b) < r + 28 * (s.k ?? 1) ? [] : null;
    if (s.t !== 'g') return null;
    const lines = asLines(s), cut = lines.map((l) => eraseLine(l, a, b, r));
    return cut.some(Boolean) ? lines.flatMap((l, i) => cut[i] ?? [l]) : null;
  };
  let box: Box | null = null;
  const out = strokes.flatMap((s) => {
    const own = boundsOf(s), left = apart(own, swept) ? null : rest(s);
    if (!left) return [s];
    box = box ? join(box, own) : own;
    return whole ? [] : left;
  });
  return box && { strokes: out, box };
}

/**
 * 以前の版の「塗って消した跡」を、本当に切った線に直す（跡のままだと、線を動かしたときに消したはずの所が出てくる）。
 * 石﨑印は切れないので、ほとんど塗られていれば取り除き、一部なら跡を残して見た目を保つ。
 */
export function bake(strokes: Stroke[]): Stroke[] {
  if (!strokes.some((s) => s.t === 'e')) return strokes;
  let out: Stroke[] = [];
  const seen = new Map<Stroke, P[]>(); // 印の中の、まだ見えている点
  for (const s of strokes) {
    if (s.t === 's') {
      const grid = Array.from({ length: 49 }, (_, i) => ({ x: ((i % 7) - 3) * 9, y: (Math.floor(i / 7) - 3) * 9 }));
      seen.set(s, grid.filter((p) => Math.hypot(p.x, p.y) < 29).map((p) => ({ x: s.x + p.x, y: s.y + p.y })));
    }
    if (s.t !== 'e') { out.push(s); continue; }
    const p = s.pts.map(([x, y]) => ({ x, y })), r = s.w / 2;
    const steps = p.map((b, i) => [p[Math.max(0, i - 1)], b]);
    for (const [a, b] of steps) out = eraseAll(out, a, b, r, false, false)?.strokes ?? out;
    let hides = false;
    for (const [mark, dots] of seen) {
      const left = dots.filter((q) => !steps.some(([a, b]) => away(q, a, b) < r));
      if (left.length === dots.length) continue;
      if (left.length < dots.length * 0.15) { out = out.filter((x) => x !== mark); seen.delete(mark); }
      else { seen.set(mark, left); hides = true; }
    }
    if (hides) out.push(s);
  }
  return out;
}
