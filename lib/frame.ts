// 場所の計算（画面には依存しない）。座標は紙の論理座標で、右と下が＋。角度は度で、右回りが＋。

export interface P { x: number; y: number }
/** 範囲 [左, 上, 右, 下] */
export type Box = [left: number, top: number, right: number, bottom: number];
/** 物の場所。中心・幅・高さと、傾き（0なら書かない） */
export type Frame = [x: number, y: number, w: number, h: number, angle?: number];
/** 形を崩さない動き（ずらす・回す・大きくする）。x' = a·x − b·y + x、y' = b·x + a·y + y */
export interface Move { a: number; b: number; x: number; y: number }

/** 小数2桁に丸める（−0 にはしない） */
export const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
const neat = (n: number) => Math.round(n * 1e12) / 1e12; // 90度ごとの角度で、ちょうど 0・1 になるように
export const cos = (deg = 0) => neat(Math.cos((deg * Math.PI) / 180));
export const sin = (deg = 0) => neat(Math.sin((deg * Math.PI) / 180));
export const angleTo = (a: P, b: P) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

// ---- 動き ----
export const slide = (dx: number, dy: number): Move => ({ a: 1, b: 0, x: dx, y: dy });
/** at を動かさずに、k 倍して deg 度回す */
export function spin(at: P, k: number, deg: number): Move {
  const a = k * cos(deg), b = k * sin(deg);
  return { a, b, x: at.x - a * at.x + b * at.y, y: at.y - b * at.x - a * at.y };
}
export const to = (m: Move, p: P): P => ({ x: m.a * p.x - m.b * p.y + m.x, y: m.b * p.x + m.a * p.y + m.y });
export const sizeOf = (m: Move) => Math.hypot(m.a, m.b);
export const turnOf = (m: Move) => (Math.atan2(m.b, m.a) * 180) / Math.PI;

// ---- 枠 ----
export function frame(x: number, y: number, w: number, h: number, deg = 0): Frame {
  const angle = r2(((((r2(deg) + 180) % 360) + 360) % 360) - 180);
  return angle ? [r2(x), r2(y), r2(w), r2(h), angle] : [r2(x), r2(y), r2(w), r2(h)];
}
export function moveFrame(f: Frame, m: Move): Frame {
  const c = to(m, { x: f[0], y: f[1] }), k = sizeOf(m);
  return frame(c.x, c.y, f[2] * k, f[3] * k, (f[4] ?? 0) + turnOf(m));
}
/** 紙の位置を、枠の中の位置（中心が0、傾きを戻した向き）にする */
export function into(f: Frame, p: P): P {
  const c = cos(f[4]), s = sin(f[4]), x = p.x - f[0], y = p.y - f[1];
  return { x: c * x + s * y, y: c * y - s * x };
}
/** 枠の中の位置を、紙の位置にする */
export function outOf(f: Frame, x: number, y: number): P {
  const c = cos(f[4]), s = sin(f[4]);
  return { x: f[0] + c * x - s * y, y: f[1] + s * x + c * y };
}
/** 四すみ（左上・右上・右下・左下） */
export const cornersOf = (f: Frame): P[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => outOf(f, (x * f[2]) / 2, (y * f[3]) / 2));
export function holds(f: Frame, p: P, room = 0): boolean {
  const q = into(f, p);
  return Math.abs(q.x) <= f[2] / 2 + room && Math.abs(q.y) <= f[3] / 2 + room;
}
/** 大きさを変える。sx, sy（−1・0・1）の角や辺は動かさない */
export function anchored(f: Frame, sx: number, sy: number, w: number, h: number): Frame {
  const keep = outOf(f, (sx * f[2]) / 2, (sy * f[3]) / 2);
  const c = outOf([keep.x, keep.y, 0, 0, f[4]], (-sx * w) / 2, (-sy * h) / 2);
  return frame(c.x, c.y, w, h, f[4]);
}

// ---- 点と範囲 ----
export function boxOfPoints(points: readonly P[], room = 0): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return [b[0] - room, b[1] - room, b[2] + room, b[3] + room];
}
export const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
export const apart = (a: Box, b: Box) => a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
/** 線分 a→b までの距離 */
export function away(p: P, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
/** 囲んだ線の中にあるか */
export function inside(loop: readonly P[], p: P): boolean {
  let hit = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}
