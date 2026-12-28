import { angleTo, away, boxOfPoints, cos, frame, outOf, r2, sin, type Frame, type P } from './frame.ts';
import type { InkPoint, LineStroke, PenKind, ShapeKind, ShapeStroke } from './ink.ts';

// 図形。形は点の並びで作るので、描く・消しゴムで切る・押した所を調べるのに、どれも同じ形を使える。

export const SHAPES: { k: ShapeKind; name: string }[] = [
  { k: 'line', name: '直線' }, { k: 'arrow', name: '矢印' }, { k: 'both', name: '両矢印' },
  { k: 'rect', name: '四角' }, { k: 'round', name: '角丸' }, { k: 'oval', name: '丸' },
  { k: 'tri', name: '三角' }, { k: 'dia', name: 'ひし形' }, { k: 'cloud', name: '雲' },
];
export const isLine = (k: ShapeKind) => k === 'line' || k === 'arrow' || k === 'both';

/** a から b まで引いたときの枠。水平・垂直・正方形に近ければそろえる。square（Shift）なら必ずそろえる */
export function spanned(k: ShapeKind, a: P, b: P, square: boolean): Frame {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (isLine(k)) {
    const deg = angleTo(a, b), step = square ? 45 : 90, tidy = Math.round(deg / step) * step;
    const snap = square || Math.abs(deg - tidy) < 2, angle = snap ? tidy : deg;
    const len = Math.hypot(dx, dy) * (snap ? cos(deg - tidy) : 1);
    return frame(a.x + (len * cos(angle)) / 2, a.y + (len * sin(angle)) / 2, len, 0, angle);
  }
  let w = Math.abs(dx), h = Math.abs(dy);
  if (square) w = h = Math.max(w, h);
  else if (k !== 'cloud' && Math.abs(w - h) < 0.06 * Math.max(w, h)) w = h = (w + h) / 2;
  return frame(a.x + (dx < 0 ? -w : w) / 2, a.y + (dy < 0 ? -h : h) / 2, w, h);
}

/** 線・矢印の両端 */
export const endsOf = (f: Frame): [P, P] => [outOf(f, -f[2] / 2, 0), outOf(f, f[2] / 2, 0)];

type XY = [number, number];

/** 弧を、見分けがつかない細かさ（ずれ0.01以下）の点にする */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, till: number): XY[] {
  const step = (2 * Math.acos(1 - Math.min(0.5, 0.01 / Math.max(rx, ry))) * 180) / Math.PI;
  const n = Math.max(2, Math.ceil((till - from) / step));
  return Array.from({ length: n + 1 }, (_, i): XY => { const t = from + ((till - from) * i) / n; return [cx + rx * cos(t), cy + ry * sin(t)]; });
}

/** 図面の訂正で囲む「雲」。同じくらいの大きさのこぶを並べる */
function cloud(x: number, y: number): XY[] {
  const c = Math.min(24, 0.68 * Math.min(x, y)), out = 0.35 * c, cut = c / Math.SQRT2, ix = x - out, iy = y - out;
  const stops: XY[] = [];
  const side = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / c));
    for (let i = 0; i <= n; i++) stops.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  };
  side(cut - ix, -iy, ix - cut, -iy); side(ix, cut - iy, ix, iy - cut); side(ix - cut, iy, cut - ix, iy); side(-ix, iy - cut, -ix, cut - iy);
  return stops.flatMap(([px, py], i) => {
    const [qx, qy] = stops[(i + 1) % stops.length], len = Math.hypot(qx - px, qy - py);
    const r = (len * len / 4 + out * out) / (2 * out), back = (r - out) / len; // 弦と高さから、弧の半径と中心
    const at = { x: (px + qx) / 2 - (qy - py) * back, y: (py + qy) / 2 + (qx - px) * back };
    const from = angleTo(at, { x: px, y: py });
    let till = angleTo(at, { x: qx, y: qy });
    while (till <= from) till += 360;
    return arc(at.x, at.y, r, r, from, till);
  });
}

/** 図形の線（紙の座標） */
export function outlineOf({ k, f, w }: ShapeStroke): P[][] {
  const x = Math.max(f[2], 0.1) / 2, y = Math.max(f[3], 0.1) / 2;
  const ring = (...p: XY[]) => [[...p, p[0]]];
  const wing = (tip: number, way: number): XY[] => { // 矢印の羽。短い線では小さくする
    const len = Math.min(x * 1.2, 8 + w * 3), wide = len * 0.45;
    return [[tip - way * len, -wide], [tip, 0], [tip - way * len, wide]];
  };
  const lines = ((): XY[][] => {
    switch (k) {
      case 'line': return [[[-x, 0], [x, 0]]];
      case 'arrow': return [[[-x, 0], [x, 0]], wing(x, 1)];
      case 'both': return [[[-x, 0], [x, 0]], wing(x, 1), wing(-x, -1)];
      case 'rect': return ring([-x, -y], [x, -y], [x, y], [-x, y]);
      case 'tri': return ring([0, -y], [x, y], [-x, y]);
      case 'dia': return ring([0, -y], [x, 0], [0, y], [-x, 0]);
      case 'oval': return ring(...arc(0, 0, x, y, 0, 360));
      case 'round': {
        const r = Math.min(40, 0.44 * Math.min(x, y)), i = x - r, j = y - r;
        return ring(...arc(-i, -j, r, r, 180, 270), ...arc(i, -j, r, r, 270, 360), ...arc(i, j, r, r, 0, 90), ...arc(-i, j, r, r, 90, 180));
      }
      case 'cloud': return ring(...cloud(x, y));
    }
  })();
  return lines.map((line) => line.map(([px, py]) => outOf(f, px, py)));
}

/** ふつうの線に直す（消しゴムで切るとき、書いて止めた線を整えるとき） */
export function asLines(s: ShapeStroke, kind?: PenKind): LineStroke[] {
  return outlineOf(s).map((line) => {
    const pts = line.flatMap((p, i): InkPoint[] => {
      const at: InkPoint = [r2(p.x), r2(p.y)], a = line[i - 1], b = line[i + 1];
      // ペンの線は点と点をなめらかにつなぐので、角は点を重ねて残す
      const corner = kind && a && b && Math.abs(((angleTo(p, b) - angleTo(a, p) + 540) % 360) - 180) > 20;
      return corner ? [at, [...at]] : [at];
    });
    return { t: 'p', c: s.c, w: s.w, pts, ...(kind && { k: kind }) };
  });
}

/** 書いて止めた線が、直線・丸・四角のどれか。どれとも違えば null。least より小さいものは、字の一部なので整えない */
export function guess(pts: readonly InkPoint[], least: number): { k: ShapeKind; f: Frame } | null {
  const p = pts.map(([x, y]) => ({ x, y })), a = p[0], b = p[p.length - 1];
  const [x0, y0, x1, y1] = boxOfPoints(p), w = x1 - x0, h = y1 - y0, size = Math.hypot(w, h);
  if (p.length < 2 || size < least) return null;
  const reach = Math.hypot(b.x - a.x, b.y - a.y);
  if (reach > size * 0.9) return p.every((q) => away(q, a, b) < reach * 0.05) ? { k: 'line', f: spanned('line', a, b, false) } : null;
  if (reach > size * 0.25 || Math.min(w, h) < least / 2) return null;
  // 丸と四角のどちらに近いか（大きさに対するずれの平均）
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, mean = (f: (q: P) => number) => p.reduce((sum, q) => sum + f(q), 0) / p.length;
  const round = mean((q) => Math.abs(Math.hypot((q.x - x) / (w / 2), (q.y - y) / (h / 2)) - 1));
  const square = mean((q) => 1 - Math.max(Math.abs(q.x - x) / (w / 2), Math.abs(q.y - y) / (h / 2)));
  if (Math.min(round, square) > 0.1) return null;
  if (square < round) return { k: 'rect', f: spanned('rect', { x: x0, y: y0 }, { x: x1, y: y1 }, false) };
  const even = Math.abs(w - h) < 0.12 * Math.max(w, h) ? (w + h) / 2 : 0;
  return { k: 'oval', f: frame(x, y, even || w, even || h) };
}
