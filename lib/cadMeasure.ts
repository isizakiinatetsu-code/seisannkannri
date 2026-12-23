// 図面の計測で使う計算（純関数）。座標はすべて図面座標(mm)。

export interface Pt { x: number; y: number }

/**
 * 2点を結ぶ線の勾配。向き（右上がり/左上がり、押した順）は問わない。
 * deg=水平からの角度 / percent=％（垂直なら null） / ratio=1:n の n（水平なら null）
 */
export function slopeOf(a: Pt, b: Pt): { deg: number; percent: number | null; ratio: number | null } | null {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  if (w === 0 && h === 0) return null;
  return {
    deg: (Math.atan2(h, w) * 180) / Math.PI,
    percent: w === 0 ? null : (h / w) * 100,
    ratio: h === 0 ? null : w / h,
  };
}

/** 円・円弧。円弧は弧の始点・途中・終点の向き(ラジアン)を持つ。 */
export interface Circle { x: number; y: number; r: number; arc?: { start: number; mid: number; end: number } }

interface Entity {
  type?: string;
  center?: Pt; radius?: number; startAngle?: number; endAngle?: number;
  extrusionDirection?: { z?: number };
  vertices?: (Pt & { bulge?: number })[]; shape?: boolean; closed?: boolean;
  name?: string; position?: Pt; xScale?: number; yScale?: number; rotation?: number;
}
interface Drawing { entities?: Entity[]; blocks?: Record<string, { entities?: Entity[]; position?: Pt }> }

const MAX_CIRCLES = 100000; // 安全弁（巨大図面）
const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/** 図面内の円・円弧（ポリラインの膨らみ・ブロックの中身も含む）を集める。 */
export function collectCircles(dxf: unknown): Circle[] {
  const out: Circle[] = [];
  const d = dxf as Drawing | null;
  if (!d || !Array.isArray(d.entities)) return out;
  const blocks = d.blocks ?? {};

  const add = (c: Pt, r: number, tf: (p: Pt) => Pt, scale: number, arc?: [number, number]) => {
    const o = tf(c);
    const radius = r * scale;
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y) || !(radius > 0)) return;
    if (!arc) { out.push({ x: o.x, y: o.y, r: radius }); return; }
    // 反転・回転があっても正しく扱えるよう、弧の3点を変換してから向きを求める
    const dir = (a: number) => {
      const p = tf({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
      return Math.atan2(p.y - o.y, p.x - o.x);
    };
    const [s, sweep] = arc;
    out.push({ x: o.x, y: o.y, r: radius, arc: { start: dir(s), mid: dir(s + sweep / 2), end: dir(s + sweep) } });
  };

  const walk = (entities: Entity[], tf: (p: Pt) => Pt, scale: number, path: string[]) => {
    for (const e of entities) {
      if (out.length >= MAX_CIRCLES) return;
      if ((e.type === 'CIRCLE' || e.type === 'ARC') && e.center && e.radius) {
        // 裏向き(押し出し方向が-Z)の図形は X が反転して記録されている
        const etf = (e.extrusionDirection?.z ?? 1) < 0 ? (p: Pt) => tf({ x: -p.x, y: p.y }) : tf;
        const s = e.startAngle ?? 0;
        const sweep = norm((e.endAngle ?? 0) - s) || TAU;
        add(e.center, e.radius, etf, scale, e.type === 'ARC' && sweep < TAU ? [s, sweep] : undefined);
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.vertices) {
        const vs = e.vertices;
        const n = e.shape || e.closed ? vs.length : vs.length - 1;
        for (let i = 0; i < n; i++) {
          const a = vs[i], b = vs[(i + 1) % vs.length], bulge = a.bulge ?? 0;
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          if (!bulge || !len) continue;
          const sweep = 4 * Math.atan(bulge);
          const k = (1 - bulge * bulge) / (4 * bulge); // 弦の中点から中心までの距離 ÷ 弦の長さ
          const c = { x: (a.x + b.x) / 2 - (b.y - a.y) * k, y: (a.y + b.y) / 2 + (b.x - a.x) * k };
          add(c, Math.hypot(a.x - c.x, a.y - c.y), tf, scale, [Math.atan2(a.y - c.y, a.x - c.x), sweep]);
        }
      } else if (e.type === 'INSERT' && e.position && e.name) {
        const bl = blocks[e.name];
        if (!bl?.entities || path.length >= 4 || path.includes(e.name)) continue;
        const xs = e.xScale || 1, ys = e.yScale || 1;
        if (Math.abs(Math.abs(xs) - Math.abs(ys)) > Math.abs(xs) * 1e-6) continue; // 楕円になるので半径が無い
        const base = bl.position ?? { x: 0, y: 0 }, pos = e.position;
        const rot = ((e.rotation ?? 0) * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
        walk(bl.entities, (p) => {
          const x = (p.x - base.x) * xs, y = (p.y - base.y) * ys;
          return tf({ x: x * cos - y * sin + pos.x, y: x * sin + y * cos + pos.y });
        }, scale * Math.abs(xs), [...path, e.name]);
      }
    }
  };
  walk(d.entities, (p) => p, 1, []);
  return out;
}

/** 点(x,y)から tol 以内を通る円・円弧のうち、いちばん近いもの。 */
export function nearestCircle(circles: Circle[], x: number, y: number, tol: number): Circle | null {
  let best: Circle | null = null, bestD = tol;
  for (const c of circles) {
    const d = Math.abs(Math.hypot(x - c.x, y - c.y) - c.r);
    if (d > bestD || (best && d === bestD)) continue;
    if (c.arc) {
      const { start, mid, end } = c.arc;
      const a = Math.atan2(y - c.y, x - c.x);
      const sweep = norm(end - start), at = norm(a - start);
      const ccw = norm(mid - start) <= sweep; // 途中の点を通る回り方を選ぶ
      if (ccw ? at > sweep : at !== 0 && at < sweep) continue;
    }
    best = c; bestD = d;
  }
  return best;
}
