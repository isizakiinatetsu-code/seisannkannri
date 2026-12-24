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

export interface CadEntity {
  type?: string; layer?: string; hidden?: boolean;
  center?: Pt; radius?: number; startAngle?: number; endAngle?: number;
  extrusionDirection?: { z?: number };
  vertices?: (Pt & { bulge?: number })[]; shape?: boolean; closed?: boolean;
  name?: string; position?: Pt; xScale?: number; yScale?: number; rotation?: number;
}
interface Drawing {
  entities?: CadEntity[];
  blocks?: Record<string, { entities?: CadEntity[]; position?: Pt }>;
  tables?: { layer?: { layers?: Record<string, { frozen?: boolean; visible?: boolean }> } };
}
type Transform = (p: Pt) => Pt;

const MAX_VISITS = 1000000; // 安全弁（ブロックの入れ子で際限なく増える図面）
const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;
const isBackside = (e: CadEntity) => (e.extrusionDirection?.z ?? 1) < 0;

/**
 * 図面の図形を1つずつ visit に渡す。ブロックの中身は、置かれた位置・倍率・回転・裏返しを
 * tf（図形の座標 → 図面座標）にまとめて渡す。scale は長さの倍率で、縦横で違えば null。
 * 画面に出ない図形（隠した図形・消してある画層）は、表示(dxf-viewer)と同じ基準で飛ばす。
 */
export function eachEntity(dxf: unknown, visit: (e: CadEntity, tf: Transform, scale: number | null) => void): void {
  const d = dxf as Drawing | null;
  if (!d || !Array.isArray(d.entities)) return;
  const blocks = d.blocks ?? {}, layers = d.tables?.layer?.layers ?? {};
  let visits = 0;
  const walk = (entities: CadEntity[], parent: Transform, scale: number | null, path: string[]) => {
    for (const e of entities) {
      if (++visits > MAX_VISITS) return;
      const name = e.layer ?? '0', layer = layers[name];
      if (path.length < 2 && (e.hidden || (layer?.frozen && name !== '0'))) continue;
      if (path.length === 0 && layer?.visible === false) continue; // ブロックの中身の表示は、置いた側の画層で決まる
      // 裏向き(押し出し方向が-Z)の図形は X が反転して記録されている。線・点・楕円は元から図面座標
      const flipped = isBackside(e) && !['LINE', 'POINT', 'ELLIPSE'].includes(e.type ?? '');
      const tf: Transform = flipped ? (p) => parent({ x: -p.x, y: p.y }) : parent;
      if (e.type !== 'INSERT') { visit(e, tf, scale); continue; }
      const bl = e.name ? blocks[e.name] : undefined;
      if (!e.position || !e.name || !Array.isArray(bl?.entities) || path.includes(e.name)) continue;
      const xs = e.xScale || 1, ys = e.yScale || 1;
      const base = bl.position ?? { x: 0, y: 0 }, pos = e.position;
      const rot = ((e.rotation ?? 0) * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
      const uniform = Math.abs(Math.abs(xs) - Math.abs(ys)) <= Math.abs(xs) * 1e-6;
      walk(bl.entities, (p) => {
        const x = (p.x - base.x) * xs, y = (p.y - base.y) * ys;
        return tf({ x: x * cos - y * sin + pos.x, y: x * sin + y * cos + pos.y });
      }, scale !== null && uniform ? scale * Math.abs(xs) : null, [...path, e.name]);
    }
  };
  walk(d.entities, (p) => p, 1, []);
}

/** ポリラインの辺を順に渡す（閉じていれば最後→最初も）。 */
export function eachEdge(e: CadEntity, visit: (a: Pt & { bulge?: number }, b: Pt) => void): void {
  const vs = e.vertices ?? [];
  const n = (e.shape || e.closed) && vs.length > 2 ? vs.length : vs.length - 1;
  for (let i = 0; i < n; i++) visit(vs[i], vs[(i + 1) % vs.length]);
}

/** 図面内の円・円弧（ポリラインの膨らみ・ブロックの中身も含む）を集める。楕円になるものは除く。 */
export function collectCircles(dxf: unknown): Circle[] {
  const out: Circle[] = [];
  eachEntity(dxf, (e, tf, scale) => {
    if (scale === null) return; // 縦横で倍率が違うと楕円になり、半径が無い
    const add = (c: Pt, r: number, arc?: [number, number]) => {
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
    if ((e.type === 'CIRCLE' || e.type === 'ARC') && e.center && e.radius) {
      const s = e.startAngle ?? 0;
      const sweep = norm((e.endAngle ?? 0) - s) || TAU;
      add(e.center, e.radius, e.type === 'ARC' && sweep < TAU ? [s, sweep] : undefined);
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      eachEdge(e, (a, b) => {
        const bulge = a.bulge ?? 0, len = Math.hypot(b.x - a.x, b.y - a.y);
        if (!bulge || !len) return;
        const k = (1 - bulge * bulge) / (4 * bulge); // 弦の中点から中心までの距離 ÷ 弦の長さ
        const c = { x: (a.x + b.x) / 2 - (b.y - a.y) * k, y: (a.y + b.y) / 2 + (b.x - a.x) * k };
        add(c, Math.hypot(a.x - c.x, a.y - c.y), [Math.atan2(a.y - c.y, a.x - c.x), 4 * Math.atan(bulge)]);
      });
    }
  });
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
