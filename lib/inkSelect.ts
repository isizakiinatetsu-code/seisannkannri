import { anchored, angleTo, boxOfPoints, cornersOf, frame, into, outOf, slide, spin, type Frame, type Move, type P } from './frame.ts';
import type { Stroke } from './ink.ts';
import { boundsOf, frameOf } from './inkItem.ts';
import { endsOf, isLine, spanned } from './inkShape.ts';

// 選んだ物を囲む枠と、つまみを引っぱったときの変わり方（画面には依存しない）。

export type Grip = 'nw' | 'ne' | 'se' | 'sw' | 'side' | 'from' | 'till' | 'turn';
/** 引っぱった結果。move は選んだ物の全部に効く動き、swap は1つだけのときの新しい形 */
export interface Pull { move?: Move; swap?: Stroke }

const CORNERS: Partial<Record<Grip | 'body', [number, number]>> = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };
const LEAST = 8; // これより小さくはしない

/** 枠。1つなら物の傾きのまま、手書きの線やいくつかまとめてなら水平な四角（pad は線からのゆとり） */
export function frameFor(picked: readonly Stroke[], pad: number): Frame {
  const own = picked.length === 1 ? frameOf(picked[0]) : null;
  if (own) return own;
  const [x0, y0, x1, y1] = boxOfPoints(picked.flatMap((s) => { const b = boundsOf(s); return [{ x: b[0], y: b[1] }, { x: b[2], y: b[3] }]; }), pad);
  return frame((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0);
}

/** つまみの場所。up は回すつまみを枠から離す長さ、room は四すみを中心からいちばん近くてもどれだけ離すか */
export function gripsFor(picked: readonly Stroke[], f: Frame, up: number, room: number): { g: Grip; at: P }[] {
  const only = picked.length === 1 ? picked[0] : null;
  if (only?.t === 'g' && isLine(only.k)) { const [a, b] = endsOf(f); return [{ g: 'from', at: a }, { g: 'till', at: b }]; }
  const x = Math.max(f[2] / 2, room), y = Math.max(f[3] / 2, room);
  const grips = (['nw', 'ne', 'se', 'sw'] as Grip[]).map((g) => ({ g, at: outOf(f, CORNERS[g]![0] * x, CORNERS[g]![1] * y) }));
  if (only?.t === 't' && !only.n) grips.push({ g: 'side', at: outOf(f, x, 0) });
  return [...grips, { g: 'turn', at: outOf(f, 0, -y - up) }];
}

/** つまみ（body は物そのもの）を from から till まで引っぱったときの変わり方。even は Shift を押しているか */
export function pull(picked: readonly Stroke[], f: Frame, g: Grip | 'body', from: P, till: P, even: boolean): Pull {
  const dx = till.x - from.x, dy = till.y - from.y, only = picked.length === 1 ? picked[0] : null;
  if (g === 'body') return { move: !even ? slide(dx, dy) : Math.abs(dx) > Math.abs(dy) ? slide(dx, 0) : slide(0, dy) };

  if (g === 'turn') {
    const c = { x: f[0], y: f[1] }, own = f[4] ?? 0, step = even ? 15 : 45;
    const angle = own + angleTo(c, till) - angleTo(c, from), tidy = Math.round(angle / step) * step;
    return { move: spin(c, 1, (even || Math.abs(angle - tidy) < 3 ? tidy : angle) - own) };
  }

  if ((g === 'from' || g === 'till') && only?.t === 'g') {
    const [a, b] = endsOf(f), [end, keep] = g === 'till' ? [b, a] : [a, b];
    const [x, y, len, , angle = 0] = spanned(only.k, keep, { x: end.x + dx, y: end.y + dy }, even);
    return { swap: { ...only, f: frame(x, y, len, 0, g === 'till' ? angle : angle + 180) } };
  }

  // 角・横。押した所の角からのずれは、そのまま保つ
  const [sx, sy] = CORNERS[g] ?? [1, 0], [w, h] = [f[2], f[3]];
  const corner = outOf(f, (sx * w) / 2, (sy * h) / 2), q = into(f, { x: corner.x + dx, y: corner.y + dy });
  if (g === 'side' && only?.t === 't') return { swap: { ...only, own: 1, f: anchored(f, -1, -1, Math.max(only.z * 2, q.x + w / 2), h) } };
  if (only?.t === 'g' || (only?.t === 't' && only.n)) {
    let nw = Math.max(LEAST, sx * q.x + w / 2), nh = Math.max(LEAST, sy * q.y + h / 2);
    if (even && w && h) { const k = Math.max(nw / w, nh / h); nw = w * k; nh = h * k; }
    else if (Math.abs(nw - nh) < 0.04 * Math.max(nw, nh)) nw = nh = Math.max(nw, nh);
    return { swap: { ...only, f: anchored(f, -sx, -sy, nw, nh) } };
  }
  const keep = cornersOf(f)[(['nw', 'ne', 'se', 'sw'].indexOf(g) + 2) % 4];
  const ax = corner.x - keep.x, ay = corner.y - keep.y, long = Math.hypot(ax, ay) || 1;
  return { move: spin(keep, Math.max(LEAST / long, 1 + (dx * ax + dy * ay) / (long * long)), 0) };
}
