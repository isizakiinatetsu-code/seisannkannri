import { column, DIAPHRAGMS, productsIn, said, type PartBox, type PartTable } from './ifcParts.ts';

// 部材ごとの階を決める（画面には依存しない）。
// 柱は1本で何階分も通るので、製品ではなく部材ごとに分ける。ボルトなど階の書かれていない部材は、
// 留めている（いちばん近い）部材の階にする。

/** names は上の階から順、tops はその階の高さ（m）、of は部材の番号順で names の位置（分からなければ -1） */
export interface Floors { names: string[]; tops: number[]; of: Int16Array }

const CELL = 2, NEAR = 0.5; // 近くを探す升目の大きさと、どこまでを「近く」とみなすか（m）
const AXES = ['x', 'y', 'z'] as const;
const gap = (a: PartBox, b: PartBox) => Math.hypot(...AXES.map((k) => Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k])));
const size = (b: PartBox) => Math.hypot(...AXES.map((k) => b.max[k] - b.min[k]));

/** 箱がかかっている升目 */
function cellsOf(b: PartBox, room: number): string[] {
  const [xs, ys, zs] = AXES.map((k) => {
    const from = Math.floor((b.min[k] - room) / CELL), to = Math.floor((b.max[k] + room) / CELL);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
  return xs.flatMap((x) => ys.flatMap((y) => zs.map((z) => `${x},${y},${z}`)));
}

// 継手とみなす上下の柱のすき間（図面では7mm）と、下の仕口から継手までの長さの上限（図面では約1m）（m）
const ROOT_GAP = 0.1, STUB = 2;
const HAIR = 0.01; // 仕口の上に載っているかを見るときの、測り方の誤差（m）

/**
 * 柱の継手（節の切れ目）で階を分ける。下の節のうち、いちばん上の仕口から継手までの短い柱と金物には
 * 上の階が書かれているが、下の節の柱なので、その仕口の階に直す。継手の無い階は、書かれている階のまま。
 */
function splitAtJoints(t: PartTable, boxes: ReadonlyMap<number, PartBox>, of: Int16Array) {
  const type = column(t, 'Data_ComponentType');
  const columns: { lo: number; hi: number; shafts: PartBox[]; bottom: number }[] = [];
  for (const [lo, hi] of productsIn(t)) {
    const shafts: PartBox[] = [];
    for (let i = lo; i <= hi; i++) { const b = boxes.get(i); if (b && said(type(i)) === '本柱') shafts.push(b); }
    if (shafts.length) columns.push({ lo, hi, shafts, bottom: Math.min(...shafts.map((b) => b.min.y)) });
  }
  const above = (a: PartBox, b: PartBox) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.z < b.max.z && b.min.z < a.max.z;
  for (const c of columns) {
    const highest = (is: (kind: string) => boolean) => {
      let best = -1;
      for (let i = c.lo; i <= c.hi; i++) if (of[i] >= 0 && boxes.has(i) && is(said(type(i))) && (best < 0 || boxes.get(i)!.max.y > boxes.get(best)!.max.y)) best = i;
      return best;
    };
    let core = highest((kind) => kind === '仕口単管');
    if (core < 0) core = highest((kind) => DIAPHRAGMS.has(kind)); // 柱が切れずに通っていて、管の無い仕口
    if (core < 0) continue;
    const from = boxes.get(core)!.max.y, top = c.shafts.reduce((a, b) => (b.max.y > a.max.y ? b : a));
    if (top.max.y <= from || top.max.y - from > STUB) continue;
    const joined = columns.some((u) => u !== c && Math.abs(u.bottom - top.max.y) < ROOT_GAP && u.shafts.some((b) => b.min.y === u.bottom && above(b, top)));
    if (joined) for (let i = c.lo; i <= c.hi; i++) if ((boxes.get(i)?.min.y ?? -Infinity) >= from - HAIR) of[i] = of[core];
  }
}

/** heights は、IFCに書かれている階の名前と高さ（以前の版の3Dモデルには無い） */
export function findFloors(t: PartTable, boxes: ReadonlyMap<number, PartBox>, heights: [string, number][] = []): Floors {
  const written = column(t, 'Data_Floor'), placed = column(t, '@floor'); // @floor は、IFCでその階に置かれているという情報
  const found: string[] = [];
  const of = Int16Array.from(t.p, (_, i) => {
    const name = said(written(i)) || said(placed(i));
    return !name || found.includes(name) ? found.indexOf(name) : found.push(name) - 1;
  });
  if (!found.length) return { names: [], tops: [], of };

  splitAtJoints(t, boxes, of);
  const labelled = [...boxes.keys()].filter((i) => of[i] >= 0), lost: [number, number][] = [];
  for (const [lo, hi] of productsIn(t)) {
    const floors = new Set(of.subarray(lo, hi + 1));
    if (!floors.delete(-1)) continue;
    const row = of[lo];
    for (let i = lo; i <= hi; i++) if (of[i] < 0) { if (floors.size === 1) of[i] = row >= 0 ? row : [...floors][0]; else lost.push([i, row]); }
  }
  if (lost.length) {
    const cells = new Map<string, number[]>();
    for (const i of labelled) for (const c of cellsOf(boxes.get(i)!, 0)) { const a = cells.get(c); if (a) a.push(i); else cells.set(c, [i]); }
    for (const [i, row] of lost) {
      const box = boxes.get(i);
      let best = row, near = NEAR, small = Infinity;
      // 同じ近さなら小さいほう（筋かいのように斜めの部材は、箱にすると関係の無い所まで入る）
      if (box) for (const j of new Set(cellsOf(box, NEAR).flatMap((c) => cells.get(c) ?? []))) {
        const b = boxes.get(j)!, d = gap(box, b), s = size(b);
        if (d < near || (d === near && s < small)) { best = of[j]; near = d; small = s; }
      }
      of[i] = best;
    }
  }

  // 高さの順に並べる。高さが書かれていなければ、部材の上端の真ん中の値を使う。形のある部材が無い階は出さない
  const tops: number[][] = found.map(() => []);
  for (const [i, box] of boxes) if (of[i] >= 0) tops[of[i]].push(box.max.y);
  const given = new Map(heights);
  const middle = tops.map((a, n) => (a.length ? given.get(found[n]) ?? a.sort((x, y) => x - y)[a.length >> 1] : undefined)) as number[];
  const order = [...found.keys()].filter((n) => middle[n] !== undefined).sort((a, b) => middle[b] - middle[a]);
  return { names: order.map((n) => found[n]), tops: order.map((n) => middle[n]), of: of.map((n) => (n < 0 ? -1 : order.indexOf(n))) };
}
