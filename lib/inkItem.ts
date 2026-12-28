import { apart, away, boxOfPoints, cornersOf, holds, inside, moveFrame, outOf, r2, sizeOf, to, type Box, type Frame, type Move, type P } from './frame.ts';
import { boxOf, type InkPoint, type Stroke } from './ink.ts';
import { isLine, outlineOf } from './inkShape.ts';

// 書き込みの1つ1つを「物」として扱う計算（範囲・移動・押した所や囲んだ中にあるか）。画面には依存しない。
// 知らない種類（新しい版で足したもの）は、触らずにそのまま残す。

/** 重なりの段。下から base（写真・付箋・白地の文字）・marker・ink */
export type Layer = 'base' | 'marker' | 'ink';
export const layerOf = (s: Stroke): Layer =>
  s.t === 'i' || (s.t === 't' && s.bg) ? 'base' : s.t === 'p' && s.k === 'marker' ? 'marker' : 'ink';

/** 傾きのある枠を持つ物の枠。手書きの線には無い */
export function frameOf(s: Stroke): Frame | null {
  if (s.t === 'g' || s.t === 't' || s.t === 'i') return s.f;
  if (s.t !== 's') return null;
  const size = 60 * (s.k ?? 1);
  return s.a ? [s.x, s.y, size, size, s.a] : [s.x, s.y, size, size];
}

/** 描く範囲（線の太さ・矢印の羽の分も含む） */
export function boundsOf(s: Stroke): Box {
  if (s.t === 'p' || s.t === 'e') return boxOf(s);
  const f = frameOf(s);
  if (!f) return boxOfPoints([]);
  return boxOfPoints(cornersOf(f), s.t !== 'g' ? 4 : s.w / 2 + (isLine(s.k) ? 5 + s.w * 1.5 : 0.5));
}

export function moved(s: Stroke, m: Move): Stroke {
  const k = sizeOf(m), size = (n: number) => Math.max(0.1, r2(n * k));
  switch (s.t) {
    case 'p': case 'e': {
      const pts = s.pts.map(([x, y, f]): InkPoint => { const p = to(m, { x, y }); return f === undefined ? [r2(p.x), r2(p.y)] : [r2(p.x), r2(p.y), f]; });
      return { ...s, w: size(s.w), pts };
    }
    case 'g': return { ...s, w: size(s.w), f: moveFrame(s.f, m) };
    case 't': return { ...s, z: size(s.z), f: moveFrame(s.f, m) };
    case 'i': return { ...s, f: moveFrame(s.f, m) };
    case 's': {
      const [x, y, , , a] = moveFrame([s.x, s.y, 0, 0, s.a], m), big = size(s.k ?? 1);
      return { t: 's', x, y, ...(big !== 1 && { k: big }), ...(a && { a }) };
    }
    default: return s;
  }
}

/** 選んだ物を、いちばん上（か、いちばん下）に重ねる */
export function reordered(strokes: readonly Stroke[], picked: readonly Stroke[], front: boolean): Stroke[] {
  const set = new Set(picked), rest = strokes.filter((s) => !set.has(s)), some = strokes.filter((s) => set.has(s));
  return front ? [...rest, ...some] : [...some, ...rest];
}

/** p を押したとき、この物に当たるか。room は押し間違いのゆとり */
export function hits(s: Stroke, p: P, room: number): boolean {
  const near = (line: P[], w: number) => line.some((b, i) => away(p, line[Math.max(0, i - 1)], b) <= w / 2 + room);
  if (s.t === 'p') return near(s.pts.map(([x, y]) => ({ x, y })), s.w);
  if (s.t === 'g') return outlineOf(s).some((line) => near(line, s.w));
  const f = frameOf(s);
  return !!f && holds(f, p, room / 2);
}

/**
 * 押した所の、いちばん上にある物。線は近くを押しても選べる。
 * ただし付箋・写真・文字の真上では、線にほぼ触れているときだけにする（字を書いた付箋を、つかめるように）
 */
export function pickAt(strokes: readonly Stroke[], p: P, room: number): Stroke | null {
  const under = strokes.findLastIndex((s) => s.t !== 'g' && holds(frameOf(s) ?? [0, 0, -1, -1], p));
  return strokes.findLast((s, i) => hits(s, p, under >= 0 && i > under ? room * 0.4 : room)) ?? null;
}

/** 物の上に、まんべんなく置いた点（線は長さで等分する） */
function samples(s: Stroke): P[] {
  if (s.t === 'p' || s.t === 'g') {
    const lines = s.t === 'g' ? outlineOf(s) : [s.pts.map(([x, y]) => ({ x, y }))];
    const long = (a: P, b: P) => Math.hypot(b.x - a.x, b.y - a.y);
    const step = lines.reduce((sum, l) => l.reduce((n, p, i) => (i ? n + long(l[i - 1], p) : n), sum), 0) / 32;
    if (!step) return lines[0].slice(0, 1);
    let next = step / 2;
    return lines.flatMap((l) => l.flatMap((b, i) => {
      const a = l[i - 1], out: P[] = [];
      if (!a) return out;
      const len = long(a, b);
      for (; next < len; next += step) out.push({ x: a.x + ((b.x - a.x) * next) / len, y: a.y + ((b.y - a.y) * next) / len });
      next -= len;
      return out;
    }));
  }
  const f = frameOf(s), at = [-0.4, -0.2, 0, 0.2, 0.4];
  return f ? at.flatMap((y) => at.map((x) => outOf(f, x * f[2], y * f[3]))) : [];
}
const mostly = (s: Stroke, within: (p: P) => boolean) => {
  const p = samples(s);
  return p.length > 0 && p.filter(within).length * 2 >= p.length;
};

/** 囲んだ中に半分以上入っている物 */
export function caught(strokes: readonly Stroke[], loop: readonly P[]): Stroke[] {
  const area = boxOfPoints(loop);
  return strokes.filter((s) => !apart(boundsOf(s), area) && mostly(s, (p) => inside(loop, p)));
}

/** 選んだ付箋・写真の上に、後から書いた物。動かすときは一緒に動かす */
export function riders(strokes: readonly Stroke[], picked: readonly Stroke[]): Stroke[] {
  const own = new Set(picked), found = new Set<Stroke>();
  strokes.forEach((base, i) => {
    if (!own.has(base) || !(base.t === 'i' || (base.t === 't' && base.n))) return;
    for (const s of strokes.slice(i + 1)) if (!own.has(s) && mostly(s, (p) => holds(base.f, p))) found.add(s);
  });
  return strokes.filter((s) => found.has(s));
}
