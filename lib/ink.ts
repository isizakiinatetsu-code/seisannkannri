import { r2, type Box, type Frame } from './frame.ts';

// 書き込みを保存する形（ストローク）と、手書きの線のなめらかさ・太さの計算（画面には依存しない）。
// 座標は「紙」の論理座標。拡大・縮小しても同じ位置に同じ形で描ける。

export type PenKind = 'ball' | 'pencil' | 'marker';
/** 線の1点。3つ目は太さの倍率（筆圧による）。書いていなければ 1 */
export type InkPoint = [x: number, y: number, width?: number];
/** t: p=線 / e=消しゴム。k はペンの種類（ペンを選べるようになる前の線には無い） */
export interface LineStroke { t: 'p' | 'e'; c: string; w: number; pts: InkPoint[]; k?: PenKind }
export type ShapeKind = 'line' | 'arrow' | 'both' | 'rect' | 'round' | 'oval' | 'tri' | 'dia' | 'cloud';
/** 図形。線と矢印は、枠の幅が長さ・傾きが向き */
export interface ShapeStroke { t: 'g'; k: ShapeKind; c: string; w: number; f: Frame }
/** 文字・付箋 */
export interface TextStroke {
  t: 't';
  f: Frame;
  c: string;
  z: number;     // 文字の大きさ
  s: string;     // 入力した文字
  r: string[];   // 入力した端末で折り返した行。書体の違う端末で開いても、行の切れ目が変わらない
  b?: 1;         // 太字
  bg?: string;   // 地の色（付箋・白地）
  own?: 1;       // 折り返す幅を自分で決めた
  n?: 1;         // 付箋
}
/** 写真。src は社内サーバーに置いた画像（/slips/ink_…） */
export interface PhotoStroke { t: 'i'; f: Frame; src: string }
/** 石﨑印。k は大きさの倍率、a は傾き */
export interface StampStroke { t: 's'; x: number; y: number; k?: number; a?: number }
/** 書き込みの1つ。後ろにあるものほど上に重なる */
export type Stroke = LineStroke | ShapeStroke | TextStroke | PhotoStroke | StampStroke;

/** 筆圧(0〜1)から太さの倍率。筆圧のない道具（マウス）は 0.5 で来るので 1 になる */
export function pressureFactor(kind: PenKind, pressure: number): number {
  const p = Math.min(1, Math.max(0, pressure));
  if (kind === 'marker') return 1;
  return r2(kind === 'pencil' ? 0.5 + p : 0.75 + 0.5 * p);
}

export interface Trace {
  pts: InkPoint[];
  add(x: number, y: number, pressure: number): void;
  /** 書き終わり。間引いた最後の位置まで線を届かせる */
  finish(): void;
}

/**
 * 書いている途中の線を作る。scale は「論理座標1あたりの画面の画素数」。
 * 点を足すたびに1つ前の点の細かいふるえをならす。ペン先の点は動かさないので、線が遅れて付いてくることはない。
 * ならすのは点が詰まっている（ゆっくり書いた）ところだけ。速く書いた角は丸めない。
 */
export function startTrace(kind: PenKind, scale: number): Trace {
  const gap = 0.35 / scale, calm = 4 / scale;
  const pts: InkPoint[] = [];
  let raw = { x: 0, y: 0, f: 1 };                 // 最後に足した点（ならす前）
  let tail: { x: number; y: number; f: number } | null = null; // 近すぎて間引いた最後の位置
  const point = (x: number, y: number, f: number): InkPoint => (r2(f) === 1 ? [r2(x), r2(y)] : [r2(x), r2(y), r2(f)]);

  function push(x: number, y: number, f: number) {
    const n = pts.length;
    if (n > 1) {
      const before = pts[n - 2];
      const d = (Math.hypot(raw.x - before[0], raw.y - before[1]) + Math.hypot(x - raw.x, y - raw.y)) / 2;
      const k = 0.5 * Math.max(0, 1 - d / calm);
      pts[n - 1] = point(
        raw.x + ((before[0] + x) / 2 - raw.x) * k,
        raw.y + ((before[1] + y) / 2 - raw.y) * k,
        ((before[2] ?? 1) + 2 * raw.f + f) / 4,
      );
    }
    pts.push(point(x, y, f));
    raw = { x, y, f };
    tail = null;
  }

  return {
    pts,
    add(x, y, pressure) {
      const f = pressureFactor(kind, pressure);
      if (pts.length && Math.hypot(x - raw.x, y - raw.y) < gap) tail = { x, y, f };
      else push(x, y, f);
    },
    finish() {
      const last = pts[pts.length - 1];
      if (tail && (r2(tail.x) !== last[0] || r2(tail.y) !== last[1])) push(tail.x, tail.y, tail.f);
    },
  };
}

/** 同じ太さで続けて引ける区間。d は SVG の path */
export interface InkRun { d: string; w: number }

export function runsOf(s: LineStroke): InkRun[] {
  const p = s.pts;
  if (p.length === 0) return [];
  const at = (q: InkPoint) => `${q[0]} ${q[1]}`;
  const widthOf = (q: InkPoint) => (s.k ? Math.round((q[2] ?? 1) * 20) / 20 : 1);
  if (p.length === 1) return [{ d: `M${at(p[0])}L${r2(p[0][0] + 0.1)} ${r2(p[0][1] + 0.1)}`, w: r2(s.w * widthOf(p[0])) }];
  // 以前の線・消しゴムは、点をそのまま結ぶ（見た目を変えない）
  if (!s.k) return [{ d: 'M' + p.map(at).join('L'), w: s.w }];

  // 点と点の中間を通る曲線でつなぐ。太さが変わるところで区間を分ける
  const mid = (a: InkPoint, b: InkPoint) => `${r2((a[0] + b[0]) / 2)} ${r2((a[1] + b[1]) / 2)}`;
  const runs: InkRun[] = [];
  let width = widthOf(p[0]), from = at(p[0]), d = `M${from}`;
  const go = (command: string, to: string, w: number) => {
    if (w !== width) { runs.push({ d, w: r2(s.w * width) }); d = `M${from}`; width = w; }
    d += command + to;
    from = to;
  };
  go('L', mid(p[0], p[1]), width);
  for (let i = 1; i < p.length - 1; i++) go(`Q${at(p[i])} `, mid(p[i], p[i + 1]), widthOf(p[i]));
  go('L', at(p[p.length - 1]), widthOf(p[p.length - 1]));
  runs.push({ d, w: r2(s.w * width) });
  return runs;
}

/**
 * 筆圧で太さが変わる線を、1つの面（SVG の path）にする。
 * 太さの違う線を継ぎ足して描くと、半透明の鉛筆では継ぎ目が濃くなるため。
 */
export function pencilShape(s: LineStroke): string {
  const nodes = curveNodes(s);
  if (nodes.length === 0) return '';
  const shapes: string[] = [];
  let left: string[] = [], right: string[] = [];
  const dot = ({ x, y, r }: Node) => shapes.push(`M${r2(x - r)} ${r2(y)}A${r2(r)} ${r2(r)} 0 1 0 ${r2(x + r)} ${r2(y)}A${r2(r)} ${r2(r)} 0 1 0 ${r2(x - r)} ${r2(y)}`);
  const edge = ({ x, y, r }: Node, dx: number, dy: number) => {
    left.push(`${r2(x - dy * r)} ${r2(y + dx * r)}`);
    right.push(`${r2(x + dy * r)} ${r2(y - dx * r)}`);
  };
  const close = () => {
    if (left.length > 1) shapes.push(`M${left.join('L')}L${right.reverse().join('L')}`);
    left = []; right = [];
  };
  const way = nodes.slice(1).map((b, i) => {
    const a = nodes[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len, len };
  });
  nodes.forEach((n, i) => {
    const a = way[i - 1], b = way[i];
    if (!a || !b) {                       // 両端は丸く
      const only = a ?? b;
      if (only) edge(n, only.x, only.y);
      dot(n);
      return;
    }
    const turn = Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y)));
    if (turn > 0.6 || turn * n.r > Math.min(a.len, b.len)) { // 急な角は、いったん切って丸でつなぐ
      edge(n, a.x, a.y);
      close();
      dot(n);
      edge(n, b.x, b.y);
    } else {
      const x = a.x + b.x, y = a.y + b.y, len = Math.hypot(x, y);
      edge(n, x / len, y / len);
    }
  });
  close();
  return shapes.map((d) => d + 'Z').join('');
}

interface Node { x: number; y: number; r: number }

/** なめらかな線を細かい点の並びにする（r は半径） */
function curveNodes(s: LineStroke): Node[] {
  const p: Node[] = s.pts.map(([x, y, f]) => ({ x, y, r: (s.w * (f ?? 1)) / 2 }));
  const nodes: Node[] = [];
  const put = (n: Node) => {
    const last = nodes[nodes.length - 1];
    if (!last || Math.hypot(n.x - last.x, n.y - last.y) > 0.05) nodes.push(n);
  };
  const mid = (a: Node, b: Node): Node => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: (a.r + b.r) / 2 });
  if (p.length) put(p[0]);
  for (let i = 1; i < p.length - 1; i++) {
    const a = mid(p[i - 1], p[i]), c = p[i], b = mid(p[i], p[i + 1]);
    const steps = Math.min(16, Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.5)));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, u = 1 - t, at = (key: keyof Node) => u * u * a[key] + 2 * u * t * c[key] + t * t * b[key];
      put({ x: at('x'), y: at('y'), r: at('r') });
    }
  }
  if (p.length > 1) put(p[p.length - 1]);
  return nodes;
}

/** 線が占める範囲 [左, 上, 右, 下]。いちばん太くなったとき(1.5倍)の半分を余白に含める */
export function boxOf(s: LineStroke): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of s.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const m = s.w * 0.75;
  return [x0 - m, y0 - m, x1 + m, y1 + m];
}
