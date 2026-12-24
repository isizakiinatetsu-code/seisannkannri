import { column, productsIn, said, type PartBox, type PartTable } from './ifcParts.ts';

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

/** heights は、IFCに書かれている階の名前と高さ（以前の版の3Dモデルには無い） */
export function findFloors(t: PartTable, boxes: ReadonlyMap<number, PartBox>, heights: [string, number][] = []): Floors {
  const written = column(t, 'Data_Floor'), placed = column(t, '@floor'); // @floor は、IFCでその階に置かれているという情報
  const found: string[] = [];
  const of = Int16Array.from(t.p, (_, i) => {
    const name = said(written(i)) || said(placed(i));
    return !name || found.includes(name) ? found.indexOf(name) : found.push(name) - 1;
  });
  if (!found.length) return { names: [], tops: [], of };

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
