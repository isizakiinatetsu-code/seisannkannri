import { boxOf, type InkPoint, type LineStroke, type Stroke } from './ink.ts';

// 消しゴム。消した跡を上から塗るのではなく、線そのものを切り分ける。
// 残った線はふつうの線なので、あとから動かしたり、もう一度消したりしても崩れない。

interface P { x: number; y: number }
type Box = [number, number, number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 点から、消しゴムが動いた道のり（a→b の線分）までの距離 */
function away(x: number, y: number, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
  return Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
}

/** 線の1区間 p→q のうち、消える範囲 [始め, 終わり]（0〜1）。触れなければ null */
function hitRange(p: InkPoint, q: InkPoint, reach: number, a: P, b: P): [number, number] | null {
  const d = (t: number) => away(lerp(p[0], q[0], t), lerp(p[1], q[1], t), a, b) - reach;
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
  if (pts.length === 1) return away(pts[0][0], pts[0][1], a, b) < reach(pts[0][2]) ? [] : null;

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
 * whole なら、触れた線をまるごと消す。以前の版の「塗って消した跡」(t: 'e') には触れない。
 */
export function eraseAll(strokes: readonly Stroke[], a: P, b: P, r: number, whole: boolean): { strokes: Stroke[]; box: Box } | null {
  const left = Math.min(a.x, b.x) - r, right = Math.max(a.x, b.x) + r, top = Math.min(a.y, b.y) - r, bottom = Math.max(a.y, b.y) + r;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const out: Stroke[] = [];
  let hit = false;
  for (const s of strokes) {
    const own: Box | null = s.t === 'e' ? null : s.t === 's' ? [s.x - 32, s.y - 32, s.x + 32, s.y + 32] : boxOf(s);
    if (!own || own[2] < left || own[0] > right || own[3] < top || own[1] > bottom) { out.push(s); continue; }
    const rest = s.t === 's' ? (away(s.x, s.y, a, b) < r + 28 ? [] : null) : eraseLine(s as LineStroke, a, b, r);
    if (!rest) { out.push(s); continue; }
    hit = true;
    if (!whole) out.push(...rest);
    box[0] = Math.min(box[0], own[0]); box[1] = Math.min(box[1], own[1]);
    box[2] = Math.max(box[2], own[2]); box[3] = Math.max(box[3], own[3]);
  }
  return hit ? { strokes: out, box } : null;
}
