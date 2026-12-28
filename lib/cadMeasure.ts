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

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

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

// ---- 計測1件（画面での表示と、図面に残すときの保存データで共通） ----

export type MeasureMode = 'dist' | 'horiz' | 'vert' | 'radius' | 'angle' | 'slope';
/** 種類ごとの点の数。angle は2点目が頂点、radius は円の線上の1点＋circle。 */
export const MODE_POINTS: Record<MeasureMode, number> = { dist: 2, horiz: 2, vert: 2, radius: 1, angle: 3, slope: 2 };
export interface Measure { mode: MeasureMode; points: Pt[]; circle?: { x: number; y: number; r: number } }

/** 寸法・水平・垂直の長さ(mm)。それ以外の種類や点が足りないときは null。 */
export function lengthOf({ mode, points: [a, b] }: Measure): number | null {
  if (!a || !b) return null;
  if (mode === 'dist') return Math.hypot(b.x - a.x, b.y - a.y);
  if (mode === 'horiz') return Math.abs(b.x - a.x);
  if (mode === 'vert') return Math.abs(b.y - a.y);
  return null;
}

/** 2点目を頂点とする内角(0〜180°)。 */
export function angleOf({ mode, points: [a, b, c] }: Measure): number | null {
  if (mode !== 'angle' || !a || !b || !c) return null;
  const d = Math.abs(Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x)) * (180 / Math.PI);
  return d > 180 ? 360 - d : d;
}

/** 小数1桁まで（整数なら小数を付けない） */
export const mm1 = (v: number) => Number(v.toFixed(1)).toLocaleString('ja-JP');
export const ratioText = (n: number) => `1:${Number(n.toFixed(2)).toLocaleString('ja-JP')}`;

/** 図面の上や一覧に出す短い文字。長さの単位は mm。 */
export function measureText(m: Measure): string {
  const len = lengthOf(m);
  if (len !== null) return { dist: '', horiz: '水平 ', vert: '垂直 ' }[m.mode as 'dist'] + mm1(len);
  if (m.mode === 'radius') return m.circle ? `R${mm1(m.circle.r)} φ${mm1(m.circle.r * 2)}` : '';
  if (m.mode === 'angle') { const a = angleOf(m); return a === null ? '' : `${a.toFixed(1)}°`; }
  const s = m.points.length === 2 ? slopeOf(m.points[0], m.points[1]) : null;
  if (!s) return '';
  if (s.percent === null) return '垂直';
  return s.ratio === null ? '水平' : `${s.percent.toFixed(2)}%（${ratioText(s.ratio)}）`;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 外から来たデータを検証し、必要な項目だけにして返す。おかしければ null。 */
export function parseMeasure(v: unknown): Measure | null {
  const m = v as { mode?: unknown; points?: unknown; circle?: { x?: unknown; y?: unknown; r?: unknown } } | null;
  if (!m || typeof m !== 'object' || typeof m.mode !== 'string' || !Object.hasOwn(MODE_POINTS, m.mode)) return null;
  const mode = m.mode as MeasureMode;
  if (!Array.isArray(m.points) || m.points.length !== MODE_POINTS[mode]) return null;
  const points: Pt[] = [];
  for (const p of m.points as ({ x?: unknown; y?: unknown } | null)[]) {
    if (!isNum(p?.x) || !isNum(p?.y)) return null;
    points.push({ x: p.x, y: p.y });
  }
  if (mode !== 'radius') return { mode, points };
  const { x, y, r } = m.circle ?? {};
  if (!isNum(x) || !isNum(y) || !isNum(r) || r <= 0) return null;
  return { mode, points, circle: { x, y, r } };
}
