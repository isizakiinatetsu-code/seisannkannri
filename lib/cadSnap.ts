// 図面の計測で「どこに吸い付くか」を決める計算（純関数）。座標はすべて図面座標(mm)。
import { arcOfBulge, sweepOf, turn, type CadDrawing } from './cadDrawing.ts';
import { MODE_POINTS, nearestCircle, type Circle, type MeasureMode, type Pt } from './cadMeasure.ts';

/**
 * 吸い付いた相手。end=線の端 / cross=線の交わり / center=円の中心 / point=点の図形 / perp=直前の点から下ろした垂線 /
 * online=線の上 / ortho-h・ortho-v=直前の点と水平・垂直 / corner=2本の線から計算した角（角度） / free=吸い付きなし
 */
export type SnapKind = 'end' | 'cross' | 'center' | 'point' | 'perp' | 'online' | 'ortho-h' | 'ortho-v' | 'corner' | 'free';
export interface Line { x1: number; y1: number; x2: number; y2: number }
/** 計測で置く点。line・circle は吸い付いた線（画面で強調するため）。auto は、押した所からではなく計算で決めた点。 */
export interface Snap extends Pt { kind: SnapKind; line?: Line; circle?: Circle; auto?: true }

const POINT_KINDS = ['end', 'center', 'point'] as const;
/** 吸い付く相手の一覧。lines は図面の表そのもの（始点x,y 終点x,y）。points は線の端のほかの点で、x,y の繰り返し。 */
export interface SnapIndex { lines: Float64Array; points: Float64Array; kinds: Uint8Array; circles: Circle[] }

/** 準備した図面から、吸い付く相手を作る。数字は画面に描くものと同じで、写したり丸めたりしない。 */
export function snapIndexOf(d: CadDrawing): SnapIndex {
  const points: number[] = [], kinds: number[] = [], circles: Circle[] = [];
  const add = (x: number, y: number, kind: (typeof POINT_KINDS)[number]) => { points.push(x, y); kinds.push(POINT_KINDS.indexOf(kind)); };
  const rad = Math.PI / 180;
  for (let i = 0; i < d.arcs.length; i += 5) {
    const [x, y, r, from, to] = d.arcs.subarray(i, i + 5), sweep = sweepOf(from, to);
    add(x, y, 'center');
    if (sweep === 360) { if (r > 0) circles.push({ x, y, r }); continue; }
    for (const a of [from, to]) { const [c, s] = turn(a); add(x + r * c, y + r * s, 'end'); }
    if (r > 0) circles.push({ x, y, r, arc: { start: from * rad, mid: (from + sweep / 2) * rad, end: (from + sweep) * rad } });
  }
  for (let i = 0; i < d.bulges.length; i += 5) { // 折れ線の円弧の辺。両端を結んだ直線は描かれていない
    const [x1, y1, x2, y2, bulge] = d.bulges.subarray(i, i + 5), { x, y, r, start, sweep } = arcOfBulge(x1, y1, x2, y2, bulge);
    add(x1, y1, 'end'); add(x2, y2, 'end');
    if (r > 0) circles.push({ x, y, r, arc: { start, mid: start + sweep / 2, end: start + sweep } });
  }
  for (let i = 0; i < d.curves.length; i += 8) { // 楕円。半径は無い
    const [x, y, ux, uy, vx, vy, from, to] = d.curves.subarray(i, i + 8);
    add(x, y, 'center');
    if (Math.abs(to - from) < 2 * Math.PI - 1e-9) for (const a of [from, to]) add(x + ux * Math.cos(a) + vx * Math.sin(a), y + uy * Math.cos(a) + vy * Math.sin(a), 'end');
  }
  for (let i = 0; i < d.dotInk.length; i++) if (d.dotInk[i] >>> 24 === 0) add(d.dots[i * 2], d.dots[i * 2 + 1], 'point'); // 模様の中の点は除く
  return { lines: d.lines, points: Float64Array.from(points), kinds: Uint8Array.from(kinds), circles };
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const lineAt = (ix: SnapIndex, i: number): Line => ({ x1: ix.lines[i * 4], y1: ix.lines[i * 4 + 1], x2: ix.lines[i * 4 + 2], y2: ix.lines[i * 4 + 3] });
/** p から下ろした垂線の足が、線のどこか（0=始点, 1=終点。はみ出せば範囲外の値） */
const footAt = (p: Pt, l: Line) => {
  const vx = l.x2 - l.x1, vy = l.y2 - l.y1;
  return ((p.x - l.x1) * vx + (p.y - l.y1) * vy) / (vx * vx + vy * vy);
};
const pointAt = (l: Line, t: number): Pt => ({ x: l.x1 + (l.x2 - l.x1) * t, y: l.y1 + (l.y2 - l.y1) * t });
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

const PARALLEL = 1e-4; // sin(0.006°)。これより開きが小さければ平行とみなす
/** 2本の線（延長線）の交わり。平行なら null。t・u はそれぞれの線の上の位置。 */
function crossOf(a: Line, b: Line): (Pt & { t: number; u: number }) | null {
  const ax = a.x2 - a.x1, ay = a.y2 - a.y1, bx = b.x2 - b.x1, by = b.y2 - b.y1;
  const c = ax * by - ay * bx;
  if (Math.abs(c) <= PARALLEL * Math.hypot(ax, ay) * Math.hypot(bx, by)) return null;
  const t = ((b.x1 - a.x1) * by - (b.y1 - a.y1) * bx) / c, u = ((b.x1 - a.x1) * ay - (b.y1 - a.y1) * ax) / c;
  return { ...pointAt(a, t), t, u };
}

const MAX_NEAR = 200; // 一度に調べる線の数。縮小表示で線が密集しているときは、近いものだけにする
/** p から r 以内を通る線の番号を近い順に返す。多すぎるときは r を縮める。 */
function linesNear(ix: SnapIndex, p: Pt, r: number): { found: { i: number; d: number }[]; r: number } {
  const { lines } = ix, r2 = r * r;
  let found: { i: number; d: number }[] = [], limit = r2;
  for (let i = 0, k = 0; k < lines.length; i++, k += 4) {
    const x1 = lines[k] - p.x, y1 = lines[k + 1] - p.y, vx = lines[k + 2] - lines[k], vy = lines[k + 3] - lines[k + 1];
    const t = clamp01(-(x1 * vx + y1 * vy) / (vx * vx + vy * vy));
    const x = x1 + vx * t, y = y1 + vy * t, d = x * x + y * y;
    if (!(d <= limit)) continue; // 長さ0の線は d が数にならず、ここで外れる
    found.push({ i, d });
    if (found.length >= MAX_NEAR * 4) {
      found.sort((a, b) => a.d - b.d);
      found = found.slice(0, MAX_NEAR);
      limit = found[MAX_NEAR - 1].d;
    }
  }
  found.sort((a, b) => a.d - b.d);
  if (found.length > MAX_NEAR) { found = found.slice(0, MAX_NEAR); limit = found[MAX_NEAR - 1].d; }
  return { found, r: Math.sqrt(limit) };
}

const MAX_MARKS = 60;
/** p から r 以内にある、押さえられる点（端・交わり・中心）を近い順に返す。 */
export function nearbyMarks(ix: SnapIndex, p: Pt, r: number, near = linesNear(ix, p, r)): Snap[] {
  const all: { s: Snap; d: number }[] = [];
  const add = (s: Snap) => { const d = dist(s, p); if (d <= r) all.push({ s, d }); };
  const each = (xy: Float64Array, kind: (i: number) => SnapKind) => {
    for (let k = 0; k < xy.length; k += 2) if (Math.abs(xy[k] - p.x) <= r && Math.abs(xy[k + 1] - p.y) <= r) add({ x: xy[k], y: xy[k + 1], kind: kind(k / 2) });
  };
  each(ix.lines, () => 'end');
  each(ix.points, (i) => POINT_KINDS[ix.kinds[i]]);
  const ls = near.found.map((n) => lineAt(ix, n.i));
  for (let a = 0; a < ls.length; a++) for (let b = a + 1; b < ls.length; b++) {
    const c = crossOf(ls[a], ls[b]);
    if (c && c.t >= 0 && c.t <= 1 && c.u >= 0 && c.u <= 1) add({ x: c.x, y: c.y, kind: 'cross' });
  }
  // 同じ場所に重なったものは1つにする（端と交わりが重なれば「端」）
  const rank = (s: Snap) => (s.kind === 'end' ? 0 : s.kind === 'cross' ? 1 : 2);
  const same = r * 1e-3;
  all.sort((a, b) => a.d - b.d);
  const out: Snap[] = [];
  for (const { s } of all) {
    const i = out.findIndex((o) => Math.abs(o.x - s.x) <= same && Math.abs(o.y - s.y) <= same);
    if (i < 0) { if (out.length < MAX_MARKS) out.push(s); } else if (rank(s) < rank(out[i])) out[i] = s;
  }
  return out;
}

/** 吸い付いた所のすぐ近く（r 以内）に別の候補があって、押し分けにくいか。 */
export function isCrowded(ix: SnapIndex, s: Snap, r: number): boolean {
  const apart = r * 0.01;
  if (s.line) { const own = s.line; return linesNear(ix, s, r).found.some((n) => Math.sqrt(n.d) > apart && !crossOf(lineAt(ix, n.i), own)); }
  if (s.kind !== 'end' && s.kind !== 'cross' && s.kind !== 'center' && s.kind !== 'point') return false;
  return nearbyMarks(ix, s, r).some((m) => dist(m, s) > apart);
}

const ORTHO_DEG = 4; // これ以内の傾きなら、水平・垂直に揃える
const nearestOn = (p: Pt, l: Line) => pointAt(l, clamp01(footAt(p, l)));
/** p から線（延長線も含む）までの距離 */
const offLine = (p: Pt, l: Line) => dist(p, pointAt(l, footAt(p, l)));

/**
 * 押した所 p を、計測で使う点に直す。tol=吸い付く範囲、placed=いま置いてある点。
 * 半径・直径で円が近くに無いときだけ null。
 */
export function snapAt(ix: SnapIndex, p: Pt, tol: number, mode: MeasureMode, placed: Snap[] = []): Snap | null {
  const points = placed.length < MODE_POINTS[mode] ? placed : []; // 測り終わっていれば、新しい計測の1点目
  const circle = nearestCircle(ix.circles, p.x, p.y, tol);
  const onCircle = (c: Circle): Snap => {
    const a = Math.atan2(p.y - c.y, p.x - c.x);
    return { x: c.x + c.r * Math.cos(a), y: c.y + c.r * Math.sin(a), kind: 'online', circle: c };
  };
  if (mode === 'radius') return circle && onCircle(circle);

  const near = linesNear(ix, p, tol);
  const marks = nearbyMarks(ix, p, tol, near), lines = near.found.map((n) => lineAt(ix, n.i));
  const mark = mode === 'angle' ? angleMark(p, tol, points, marks, lines) : marks[0];
  if (mark) return mark;

  // 角度の3点目は、頂点を通る線を優先する
  const line = (mode === 'angle' && points[1] && lines.find((l) => offLine(points[1], l) <= tol * 1e-3)) || lines[0];
  if (line && !(circle && dist(onCircle(circle), p) < dist(nearestOn(p, line), p))) {
    // 垂線・水平垂直への吸い付きは「寸法」だけ。ほかの種類では、押していない所へ点が動いて値が変わってしまう
    const from = mode === 'dist' ? points[0] : undefined;
    if (from) {
      const t = footAt(from, line), foot = pointAt(line, t);
      // 基準の点が同じ線の上なら、垂線は引けない（長さ0になる）。
      // 足が線の外に出るときは、基準の点が平行な線の上にある場合だけ（＝平行な線どうしの間隔）
      if (dist(foot, from) > tol * 1e-3 && ((t >= -1e-9 && t <= 1 + 1e-9) || linesThrough(ix, from, tol).some((l) => !crossOf(l, line)))) {
        return { ...foot, kind: 'perp', line };
      }
    }
    return { ...nearestOn(p, line), kind: 'online', line };
  }
  if (circle) return onCircle(circle);
  if (mode === 'dist' && points[0]) {
    const from = points[0], deg = (Math.atan2(Math.abs(p.y - from.y), Math.abs(p.x - from.x)) * 180) / Math.PI;
    if (deg <= ORTHO_DEG) return { x: p.x, y: from.y, kind: 'ortho-h' };
    if (deg >= 90 - ORTHO_DEG) return { x: from.x, y: p.y, kind: 'ortho-v' };
  }
  return { x: p.x, y: p.y, kind: 'free' };
}

/**
 * 角度で吸い付く点。CADと同じく「線を選ぶ」のが基本なので、線の端や交わりは頂点（2点目）のときだけ使う。
 * 頂点になれるのは、1本目の線の上にある点だけ。円の中心は、線より優先して選べる。
 */
function angleMark(p: Pt, tol: number, points: Snap[], marks: Snap[], lines: Line[]): Snap | undefined {
  if (points.length === 1) {
    const first = points[0].line;
    const corner = first ? marks.find((m) => offLine(m, first) <= tol / 4) : marks[0];
    if (corner) return corner;
  }
  const center = marks.find((m) => m.kind === 'center' || m.kind === 'point');
  if (!lines.length) return marks[0];
  return center && dist(center, p) <= dist(nearestOn(p, lines[0]), p) + tol / 3 ? center : undefined;
}

/** 点 p を通る線。 */
const linesThrough = (ix: SnapIndex, p: Pt, tol: number) => linesNear(ix, p, tol * 1e-3).found.map((n) => lineAt(ix, n.i));

/**
 * 点を1つ置いたあとの点の並び。測り終わっていれば、新しい計測の1点目にする。
 * 角度は、2本の線を押したらその交わり（延長してもよい）を頂点にして完成させる。
 * 勾配は、線を1本押したらその線の傾きで完成させる。
 */
export function placePoint(placed: Snap[], p: Snap, mode: MeasureMode, tol: number): Snap[] {
  const points = placed.length < MODE_POINTS[mode] ? placed : [];
  if (mode === 'slope' && points.length === 0 && p.line) {
    // 2点目は、同じ線の長く残っている側に取る（三角形が画面からはみ出さない長さで）
    const { x1, y1, x2, y2 } = p.line, a = { x: x1, y: y1 }, b = { x: x2, y: y2 };
    const far = dist(a, p) > dist(b, p) ? a : b, k = Math.min(1, (tol * 10) / dist(far, p));
    return [p, { x: p.x + (far.x - p.x) * k, y: p.y + (far.y - p.y) * k, kind: 'online', auto: true }];
  }
  const [a] = points;
  if (mode === 'angle' && points.length === 1 && a.line && p.line) {
    const c = crossOf(a.line, p.line);
    // 押した所が相手の線の上なら、そこは頂点。辺の向きが決められないので3点目を待つ
    if (c && offLine(a, p.line) > tol && offLine(p, a.line) > tol) return [a, { x: c.x, y: c.y, kind: 'corner', auto: true }, p];
  }
  return [...points, p];
}

/** 最後に押した点を取り消す（計算で決めた点は、押した点と一緒に消す）。 */
export function undoPoint(points: Snap[]): Snap[] {
  const out = [...points], dropAuto = () => { while (out[out.length - 1]?.auto) out.pop(); };
  dropAuto(); out.pop(); dropAuto();
  return out;
}
