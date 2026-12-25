// 照合。できあがった図面の表を、作った側（lib/dxfBuild.ts）とは別の読み方で、原本のDXFと1つずつ比べる。
// - そのまま置かれた図形: 原本に書かれた数字と、最後の1ビットまで同じか
// - ブロックの中の図形: 原本の数字を自分で置き換えて、同じ場所に来るか（計算の端数だけは許す）
import ACI from 'dxf-viewer/src/parser/AutoCadColorIndex.js';
import type { CadDrawing, DxfCheck } from './cadDrawing.ts';

/** 原本の記録1つ。at〜end は番号と値の組の位置。kids は折れ線の頂点と、ブロックに付いた文字 */
interface Rec { type: string; at: number; end: number; kids: Rec[] }
type Vec = [x: number, y: number, z: number];
/** 置いた側の情報。move=原本の座標 → 図面の座標（null はそのまま） */
interface Where { move: ((p: Vec) => Vec) | null; layer: string | null; rgb: number; dash: number[] | null; inside: string[] }

const name = (s: string | undefined) => (s ?? '').trim().toUpperCase();
const num = (s: string | undefined, none = NaN) => (s === undefined ? none : s.trim() === '' ? NaN : Number(s));
const rad = (deg: number) => (deg * Math.PI) / 180;
const LEAF = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'ELLIPSE', 'POLYLINE', 'LWPOLYLINE', 'TEXT', 'ATTRIB', 'ATTDEF']);

export function checkDrawing(text: string, d: CadDrawing): DxfCheck {
  // --- 原本を記録に分ける ---
  const rows = text.split(/\r\n|\r|\n/), codes = new Int32Array(rows.length >> 1);
  for (let i = 0; i < codes.length; i++) codes[i] = Number(rows[2 * i]);
  const get = (r: Rec, code: number): string | undefined => {
    for (let i = r.at + 1; i < r.end && codes[i] !== 101; i++) if (codes[i] === code) return rows[2 * i + 1];
  };
  const every = (r: Rec, code: number) => { const v: string[] = []; for (let i = r.at + 1; i < r.end; i++) if (codes[i] === code) v.push(rows[2 * i + 1]); return v; };

  const all: Rec[] = [];
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] !== 0) continue;
    if (all.length) all[all.length - 1].end = i;
    all.push({ type: rows[2 * i + 1].trim(), at: i, end: codes.length, kids: [] });
  }
  const layers = new Map<string, Rec>(), ltypes = new Map<string, number[]>(), blocks = new Map<string, { head: Rec; body: Rec[] }>(), entities: Rec[] = [];
  let section = '', into: Rec[] | null = null, parent: Rec | null = null;
  for (const r of all) {
    if (r.type === 'SECTION') { section = name(get(r, 2)); into = section === 'ENTITIES' ? entities : null; } else if (r.type === 'ENDSEC') { section = ''; into = null; }
    else if (r.type === 'LAYER' && section === 'TABLES') layers.set(name(get(r, 2)), r);
    else if (r.type === 'LTYPE' && section === 'TABLES') ltypes.set(name(get(r, 2)), every(r, 49).map(Number));
    else if (r.type === 'BLOCK' && section === 'BLOCKS') { into = []; blocks.set(name(get(r, 2)), { head: r, body: into }); } else if (r.type === 'ENDBLK') into = null;
    else if (r.type === 'SEQEND') parent = null;
    else if (parent && (r.type === 'VERTEX' || r.type === 'ATTRIB')) parent.kids.push(r);
    else if (into) { into.push(r); parent = r.type === 'POLYLINE' || r.type === 'INSERT' ? r : null; }
  }
  let ltscale = 1;
  for (let i = 0; i < codes.length && codes[i] !== 0 || i === 0; i++) if (codes[i] === 9 && rows[2 * i + 1].trim() === '$LTSCALE') ltscale = num(rows[2 * i + 3], 1) || 1;

  // --- 比べる ---
  let figures = 0, numbers = 0, wrong = 0, off = 0, hidden = 0, paper = 0, bad = false;
  const want: Record<string, number> = {}, loose: Record<string, number> = {}, missing: Record<string, number> = {};
  const next = { lines: 0, bulges: 0, arcs: 0, curves: 0, dots: 0, texts: 0 };
  /** 原本の数字と同じか。moved のときは計算の端数を許す */
  const same = (have: number, v: number, moved: boolean) => {
    numbers++;
    if (Object.is(have, v)) return;
    const gap = Math.abs(have - v);
    if (gap > off) off = gap;
    if (!moved || !(gap <= 1e-7 * Math.max(1, Math.abs(v) / 1e7))) bad = true;
  };
  const samePoint = (x: number, y: number, p: Vec) => { same(x, p[0], true); same(y, p[1], true); };

  const look = (r: Rec, w: Where) => {
    const own = name(get(r, 8)) || '0', layer = own === '0' && w.layer !== null ? w.layer : own, sheet = layers.get(layer);
    const index = num(get(r, 62), 256), full = get(r, 420), layerFull = sheet && get(sheet, 420);
    const rgb = index === 0 ? w.rgb : full !== undefined && index !== 256 || (full !== undefined && get(r, 62) === undefined) ? num(full) & 0xffffff
      : index !== 256 ? ACI[Math.abs(index)] : layerFull !== undefined ? num(layerFull) & 0xffffff : sheet ? ACI[Math.abs(num(get(sheet, 62), 7))] : 0xffffff;
    let kind = name(get(r, 6)) || 'BYLAYER';
    if (kind === 'BYLAYER') kind = name(sheet && get(sheet, 6));
    const steps = kind === 'BYBLOCK' ? w.dash : (ltypes.get(kind) ?? []).map((v) => v * ltscale * (num(get(r, 48), 1) || 1));
    return { layer, sheet, rgb, dash: steps?.some((v) => v < 0) ? steps : null };
  };
  const sameInk = (ink: number, { rgb, dash }: ReturnType<typeof look>) => {
    if ((ink & 0xffffff) !== rgb) bad = true;
    const have = d.info.dashes[ink >>> 24];
    if (dash ? !have || have.length !== dash.length || dash.some((v, i) => Math.abs(v - have[i]) > 1e-9 * Math.abs(v)) : ink >>> 24 !== 0) bad = true;
  };

  /** 図形の向き（押し出し方向）を加えた置き換え。原本の座標は、この向きから見た数字で書かれている */
  const placed = (r: Rec, w: Where): Where['move'] => {
    const n: Vec = [num(get(r, 210), 0), num(get(r, 220), 0), num(get(r, 230), 1)], size = Math.hypot(...n);
    if (n[0] === 0 && n[1] === 0 && n[2] > 0) return w.move;
    const [x, y, z] = n.map((v) => v / size), cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const ax0 = Math.abs(x) < 1 / 64 && Math.abs(y) < 1 / 64 ? cross([0, 1, 0], [x, y, z]) : cross([0, 0, 1], [x, y, z]), l = Math.hypot(...ax0);
    const ax = ax0.map((v) => v / l) as Vec, ay = cross([x, y, z], ax), out = w.move ?? ((p: Vec) => p);
    return (p) => out([ax[0] * p[0] + ay[0] * p[1] + x * p[2], ax[1] * p[0] + ay[1] * p[1] + y * p[2], ax[2] * p[0] + ay[2] * p[1] + z * p[2]]);
  };
  /** 円弧・楕円の、始まり・まん中・終わりの点が同じか。裏返ると始まりと終わりが入れ替わる */
  const sameArc = (have: (t: number) => [number, number], a: Vec, mid: Vec, b: Vec) => {
    const [s, m, e] = [have(0), have(0.5), have(1)], near = (p: [number, number], q: Vec) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const [p, q] = near(s, a) + near(e, b) <= near(s, b) + near(e, a) ? [a, b] : [b, a];
    samePoint(...s, p); samePoint(...m, mid); samePoint(...e, q);
  };
  const nextCurve = (l: ReturnType<typeof look>, a: Vec, mid: Vec, b: Vec) => {
    const i = next.curves++, [x, y, ux, uy, vx, vy, from, to] = d.curves.subarray(i * 8, i * 8 + 8), at = (t: number): [number, number] => {
      const k = from + (to - from) * t, c = Math.cos(k), s = Math.sin(k);
      return [x + ux * c + vx * s, y + uy * c + vy * s];
    };
    sameArc(at, a, mid, b); sameInk(d.curveInk[i], l);
  };
  const circle = (r: Rec, w: Where, l: ReturnType<typeof look>) => {
    const move = placed(r, w), whole = r.type === 'CIRCLE', x = num(get(r, 10)), y = num(get(r, 20)), z = num(get(r, 30), 0), rr = num(get(r, 40));
    const from = whole ? 0 : num(get(r, 50)), to = whole ? 360 : num(get(r, 51));
    const [cx, cy, cr, a, b] = d.arcs.subarray(next.arcs * 5, next.arcs * 5 + 5);
    if (!move) { [x, y, rr, from, to].forEach((v, i) => same([cx, cy, cr, a, b][i], v, false)); sameInk(d.arcInk[next.arcs++], l); return; }
    const turn = ((to - from) % 360 + 360) % 360 || 360, at = (deg: number) => move([x + rr * Math.cos(rad(deg)), y + rr * Math.sin(rad(deg)), z]);
    const round = Math.abs(gapOf(move, 1, 0) - gapOf(move, 0, 1)) < 1e-9 * gapOf(move, 1, 0) && Math.abs(gapOf(move, 1, 1) - gapOf(move, 1, -1)) < 1e-9 * gapOf(move, 1, 0);
    if (!round) { nextCurve(l, at(from), at(from + (whole ? 180 : (to - from) / 2)), at(to)); return; }
    const span = ((b - a) % 360 + 360) % 360 || 360, c = move([x, y, z]);
    samePoint(cx, cy, c);
    if (whole) { same(cr, gapOf(move, rr, 0), true); same(a, 0, false); same(b, 360, false); }
    else sameArc((t) => [cx + cr * Math.cos(rad(a + span * t)), cy + cr * Math.sin(rad(a + span * t))], at(from), at(from + turn / 2), at(from + turn));
    sameInk(d.arcInk[next.arcs++], l);
  };
  const gapOf = (move: (p: Vec) => Vec, x: number, y: number) => { const o = move([0, 0, 0]), p = move([x, y, 0]); return Math.hypot(p[0] - o[0], p[1] - o[1]); };

  const chain = (r: Rec, w: Where, l: ReturnType<typeof look>) => {
    const flags = num(get(r, 70), 0), light = r.type === 'LWPOLYLINE', z = num(get(r, light ? 38 : 30), 0);
    let vs: { x: number; y: number; bulge: number }[] = [];
    if (light) {
      for (let i = r.at + 1; i < r.end; i++) {
        const v = num(rows[2 * i + 1]);
        if (codes[i] === 10) vs.push({ x: v, y: NaN, bulge: 0 });
        else if (vs.length && codes[i] === 20) vs[vs.length - 1].y = v;
        else if (vs.length && codes[i] === 42) vs[vs.length - 1].bulge = v;
      }
    } else {
      const kids = flags & 4 ? r.kids.filter((k) => !(num(get(k, 70), 0) & 16)) : r.kids; // 曲線の「枠」の点は見えない
      vs = kids.map((k) => ({ x: num(get(k, 10)), y: num(get(k, 20)), bulge: num(get(k, 42), 0) }));
    }
    const move = flags & 8 && !light ? w.move : placed(r, w), last = vs[vs.length - 1];
    const edges = vs.slice(1).map((b, i) => [vs[i], b]);
    if (flags & 1 && vs.length > 0 && !(last.x === vs[0].x && last.y === vs[0].y && !(vs.length === 1))) edges.push([last, vs[0]]);
    for (const [a, b] of edges) {
      const p = move ? move([a.x, a.y, z]) : [a.x, a.y], q = move ? move([b.x, b.y, z]) : [b.x, b.y];
      if (!a.bulge) {
        const i = next.lines++;
        [p[0], p[1], q[0], q[1]].forEach((v, k) => same(d.lines[i * 4 + k], v, !!move)); sameInk(d.lineInk[i], l);
        continue;
      }
      // 円弧の辺は、両端と、いちばんふくらんだ点で比べる
      const top = (ax: number, ay: number, bx: number, by: number, k: number): [number, number] => [(ax + bx) / 2 + (k * (by - ay)) / 2, (ay + by) / 2 - (k * (bx - ax)) / 2];
      const t = top(a.x, a.y, b.x, b.y, a.bulge), i = next.bulges, [x1, y1, x2, y2, k] = d.bulges.subarray(i * 5, i * 5 + 5);
      if (!move) { [a.x, a.y, b.x, b.y, a.bulge].forEach((v, j) => same([x1, y1, x2, y2, k][j], v, false)); sameInk(d.bulgeInk[next.bulges++], l); continue; }
      const mid = move([t[0], t[1], z]);
      if (Math.abs(gapOf(move, 1, 0) - gapOf(move, 0, 1)) > 1e-9 * gapOf(move, 1, 0) || Math.abs(gapOf(move, 1, 1) - gapOf(move, 1, -1)) > 1e-9 * gapOf(move, 1, 0)) { nextCurve(l, p as Vec, mid, q as Vec); continue; }
      samePoint(x1, y1, p as Vec); samePoint(x2, y2, q as Vec); samePoint(...top(x1, y1, x2, y2, k), mid); sameInk(d.bulgeInk[next.bulges++], l);
    }
  };

  const letters = (r: Rec, w: Where, l: ReturnType<typeof look>, raw: string) => {
    const i = next.texts++, have = d.texts.subarray(i * 7, i * 7 + 7), how = d.textHow.subarray(i * 3, i * 3 + 3), move = placed(r, w);
    const across = num(get(r, 72), 0), up = num(get(r, r.type === 'TEXT' ? 73 : 74), 0), second = (across || up) && get(r, 11) !== undefined, two = across === 3 || across === 5;
    const [x, y, x2, y2, z] = [num(get(r, 10)), num(get(r, 20)), num(get(r, 11)), num(get(r, 21)), num(get(r, 30), 0)], flip = num(get(r, 71), 0);
    const h = num(get(r, 40), 0) * (flip & 4 ? -1 : 1), wf = (num(get(r, 41), 1) || 1) * (flip & 2 ? -1 : 1) * (flip & 4 ? -1 : 1), slant = num(get(r, 51), 0);
    const deg = second && two ? (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI : num(get(r, 50), 0), [px, py] = second && !two ? [x2, y2] : [x, y];
    if (how[0] !== across || how[1] !== up) bad = true;
    if ((have[6] > 0) !== (!!second && two)) bad = true;
    if (!move) { [px, py, h || have[2], deg, wf, slant].forEach((v, k) => same(have[k], v, false)); if (have[6]) same(have[6], Math.hypot(x2 - x, y2 - y), false); } else {
      // 置き場所と、横へ1字・上へ1字進んだ所の3点で比べる
      const spots = (o: number, q: number, hh: number, dd: number, ww: number, ss: number): [number, number][] => {
        const c = Math.cos(rad(dd)), s = Math.sin(rad(dd)), lean = hh * Math.tan(rad(ss));
        return [[o, q], [o + c * hh * ww, q + s * hh * ww], [o + c * lean - s * hh, q + s * lean + c * hh]];
      };
      const now = spots(have[0], have[1], have[2], have[3], have[4], have[5]);
      spots(px, py, h || 1, deg, wf, slant).forEach(([a, b], k) => samePoint(...now[k], move([a, b, z])));
    }
    if ((d.textInk[i] & 0xffffff) !== l.rgb || !sameLetters(raw, d.info.strings[i])) bad = true;
  };

  /** 図形1つを照合する */
  const check = (r: Rec, w: Where) => {
    const l = look(r, w);
    if (r.type === 'LINE') {
      const i = next.lines++, p: Vec = [num(get(r, 10)), num(get(r, 20)), num(get(r, 30), 0)], q: Vec = [num(get(r, 11)), num(get(r, 21)), num(get(r, 31), 0)];
      const [a, b] = w.move ? [w.move(p), w.move(q)] : [p, q];
      [a[0], a[1], b[0], b[1]].forEach((v, k) => same(d.lines[i * 4 + k], v, !!w.move)); sameInk(d.lineInk[i], l);
    } else if (r.type === 'CIRCLE' || r.type === 'ARC') circle(r, w, l);
    else if (r.type === 'POLYLINE' || r.type === 'LWPOLYLINE') chain(r, w, l);
    else if (r.type === 'POINT') {
      while ((d.dotInk[next.dots] ?? 0) >>> 24) next.dots++; // 模様の中の点は、原本の点ではない
      const i = next.dots++, p: Vec = [num(get(r, 10)), num(get(r, 20)), num(get(r, 30), 0)], q = w.move ? w.move(p) : p;
      same(d.dots[i * 2], q[0], !!w.move); same(d.dots[i * 2 + 1], q[1], !!w.move);
      if (d.dotInk[i] !== l.rgb) bad = true;
    } else if (r.type === 'ELLIPSE') {
      const v = [10, 20, 11, 21, 40, 41, 42].map((c) => num(get(r, c), c === 41 ? 0 : c === 42 ? 2 * Math.PI : NaN)), i = next.curves, have = d.curves.subarray(i * 8, i * 8 + 8);
      const side = num(get(r, 230), 1) < 0 ? -1 : 1, at = (k: number): Vec => {
        const c = Math.cos(k), s = Math.sin(k) * v[4] * side;
        return [v[0] + v[2] * c - v[3] * s, v[1] + v[3] * c + v[2] * s, num(get(r, 30), 0)];
      };
      if (!w.move) { [v[0], v[1], v[2], v[3]].forEach((n, k) => same(have[k], n, false)); same(have[6], v[5], false); same(have[7], v[6], false); }
      const move = w.move ?? ((p: Vec) => p);
      nextCurve(l, move(at(v[5])), move(at((v[5] + v[6]) / 2)), move(at(v[6])));
    } else letters(r, w, l, get(r, r.type === 'ATTDEF' && !w.inside.length ? 2 : 1) ?? '');
  };

  const walk = (list: Rec[], w: Where) => {
    for (const r of list) {
      const l = look(r, w), id = r.type === 'INSERT' || r.type === 'DIMENSION' ? name(get(r, 2)) : '', block = id ? blocks.get(id) : undefined;
      const placedBlock = r.type === 'INSERT' || !!block, frozen = !!l.sheet && (num(get(l.sheet, 70), 0) & 1) > 0, dark = !!l.sheet && num(get(l.sheet, 62), 7) < 0;
      if (r.type === 'VIEWPORT') continue; // 用紙に図面を映す窓。図形ではない
      if (r.type === 'ATTDEF' && w.inside.length && !(num(get(r, 70), 0) & 2)) continue; // 文字の入れ物。CADでも見えない
      if (num(get(r, 60), 0) & 1 || frozen || (dark && !placedBlock) || (r.type === 'ATTRIB' && num(get(r, 70), 0) & 1)) { hidden++; continue; }
      want[r.type] = (want[r.type] ?? 0) + 1;
      if (placedBlock) {
        if (block && !w.inside.includes(id)) {
          const v = (code: number, none: number) => num(get(r, code), none), plain = r.type === 'DIMENSION';
          const [ox, oy, oz, sx, sy, deg] = plain ? [0, 0, 0, 1, 1, 0] : [v(10, 0), v(20, 0), v(30, 0), v(41, 1) || 1, v(42, 1) || 1, v(50, 0)];
          const base = [10, 20].map((c) => num(get(block.head, c), 0)), out = placed(r, w) ?? ((p: Vec) => p), c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
          for (let row = 0; row < (plain ? 1 : Math.max(1, v(71, 1))); row++) for (let col = 0; col < (plain ? 1 : Math.max(1, v(70, 1))); col++) {
            const gx = col * v(44, 0), gy = row * v(45, 0);
            walk(block.body, { layer: l.layer, rgb: l.rgb, dash: l.dash, inside: [...w.inside, id], move: (p) => {
              const x = (p[0] - base[0]) * sx + gx, y = (p[1] - base[1]) * sy + gy;
              return out([ox + c * x - s * y, oy + s * x + c * y, oz + p[2]]);
            } });
          }
        }
        if (r.kids.length) walk(r.kids, { ...w, layer: l.layer, rgb: l.rgb, dash: l.dash }); // 付いている文字は、ブロックの外の座標で書かれている
        continue;
      }
      figures++;
      const flags = r.type === 'POLYLINE' ? num(get(r, 70), 0) : 0;
      if (!LEAF.has(r.type) || flags & 64) { if (d.info.drawn[r.type]) loose[r.type] = (loose[r.type] ?? 0) + 1; continue; }
      if (flags & 16) continue;
      bad = false;
      check(r, w);
      if (bad) wrong++;
    }
  };
  const model = entities.filter((r) => num(get(r, 67), 0) !== 1);
  if (model.length) paper = entities.filter((r) => num(get(r, 67), 0) === 1 && r.type !== 'VIEWPORT').length;
  walk(model.length ? model : entities, { move: null, layer: null, rgb: 0xffffff, dash: null, inside: [] });

  // 原本に無い図形が増えていないか・種類ごとの数が合うか
  while (next.dots < d.dotInk.length && d.dotInk[next.dots] >>> 24) next.dots++;
  const left = [d.lineInk.length - next.lines, d.bulgeInk.length - next.bulges, d.arcInk.length - next.arcs, d.curveInk.length - next.curves, d.dotInk.length - next.dots, d.textInk.length - next.texts];
  for (const n of left) wrong += Math.abs(n);
  for (const [type, n] of Object.entries(want)) if (n !== (d.info.drawn[type] ?? 0)) missing[type] = n - (d.info.drawn[type] ?? 0);
  return { figures, numbers, wrong, off, loose, missing, hidden, paper };
}

/** 文字の中身が同じか。「%%c」などの書き方は記号に直して比べる */
function sameLetters(raw: string, have: string | undefined): boolean {
  if (have === undefined) return false;
  if (!/%%|\\[UM]\+/i.test(raw)) return raw === have;
  const marks: Record<string, string> = { c: '∅', d: '°', p: '±', '%': '%', o: '', u: '', k: '' };
  const clean = raw.replace(/%%(\d{3}|[cdpouk%])|\\U\+([0-9a-f]{4})|\\M\+[1-5][0-9a-f]{4}/gi, (_, a, u) => (u ? String.fromCharCode(parseInt(u, 16)) : !a ? '' : marks[a.toLowerCase()] ?? String.fromCharCode(+a)));
  const shown = [...have].map((c) => (c >= '\uf800' && c <= '\uf8ff' ? String.fromCharCode(c.charCodeAt(0) - 0xf800) : c)).join('');
  return clean === shown || /\\M\+/i.test(raw); // 「\M+」は昔の漢字の番号。数だけの照合にする
}
