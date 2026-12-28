// DXF → 図面の表（CadDrawing）。原本に書かれた座標は、丸めずそのままの数で入れる。
// サーバーの準備(scripts/prepare-dxf.mjs)で使い、準備できなかったときは画面でも同じものを使う。
// 線・円・文字・ブロックは自分で開き、めずらしい図形（ハッチング・寸法・複数行の文字など）の形は dxf-viewer の計算を借りる。
import DxfParser from 'dxf-viewer/src/parser/DxfParser.js';
import { checkCommonEntityProperties, parsePoint, skipEmbeddedObject } from 'dxf-viewer/src/parser/ParseHelpers.js';
import { DxfScene } from 'dxf-viewer/src/DxfScene.js';
import { OcsBasis } from 'dxf-viewer/src/math/Ocs.js';
import { ParseSpecialChars, TextRenderer } from 'dxf-viewer/src/TextRenderer.js';
import { Vector2 } from 'three';
import { arcOfBulge, inkOf, turn, type CadDrawing, type Glyph } from './cadDrawing.ts';
import { letterMaker, type Letter } from './cadGlyph.ts';
import { HALF_MARK, fontRule, seat, type FontRule } from './cadText.ts';
import { checkDrawing } from './dxfCheck.ts';

interface P { x: number; y: number; z?: number }
/** 読んだままの図形。どの項目があるかは種類による */
interface Figure {
  type: string; layer?: string; hidden?: boolean; inPaperSpace?: boolean; extrusionDirection?: P; elevation?: number;
  colorIndex?: number; color?: number; lineType?: string; lineTypeScale?: number;
  vertices?: (P & { bulge?: number; splineControlPoint?: boolean })[]; shape?: boolean; hasContinuousLinetypePattern?: boolean;
  isPolyfaceMesh?: boolean; is3dPolygonMesh?: boolean; is3dPolyline?: boolean; includesSplineFitVertices?: boolean;
  center?: P; radius?: number; from?: number; to?: number; position?: P;
  majorAxisEndPoint?: P; axisRatio?: number; startAngle?: number; endAngle?: number;
  controlPoints?: P[]; knotValues?: number[]; degreeOfSplineCurve?: number;
  name?: string; block?: string; xScale?: number; yScale?: number; rotation?: number;
  columnCount?: number; rowCount?: number; columnSpacing?: number; rowSpacing?: number;
  x?: number; y?: number; z?: number; x2?: number; y2?: number; h?: number; wf?: number; rot?: number; slant?: number;
  flip?: number; across?: number; up?: number; text?: string; style?: string; styleName?: string; tag?: string; flags?: number;
}
interface Layer { visible?: boolean; frozen?: boolean; color?: number; lineType?: string }
interface Style { font?: string; bigFont?: string; fixedTextHeight?: number; widthFactor?: number; styleName?: string }
interface Parsed {
  header?: Record<string, unknown>; entities?: Figure[]; blocks?: Record<string, { name: string; position?: P; entities?: Figure[] }>;
  tables?: { layer?: { layers?: Record<string, Layer> }; lineType?: { lineTypes?: Record<string, { pattern?: number[] }> }; style?: { styles?: Record<string, Style> }; dimstyle?: { dimStyles?: Record<string, { name: string }> } };
}
/** dxf-viewer が返す形 */
interface Part { type: number; vertices: P[]; indices: number[] | null; color: number; shape: boolean }
const PART = { POINTS: 0, LINE_SEGMENTS: 1, POLYLINE: 2, TRIANGLES: 3 };

/** 文字コードを見分けて、DXFを文字にする。jp=日本語の図面 */
export function decodeDxf(bytes: Uint8Array): { text: string; jp: boolean } {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 16000));
  const value = (name: string) => new RegExp(`\\$${name}\\s*[\\r\\n]+\\s*\\d+\\s*[\\r\\n]+\\s*([\\w-]+)`).exec(head)?.[1].toUpperCase() ?? '';
  const page = value('DWGCODEPAGE'), jp = page.includes('932');
  const named = jp ? 'shift_jis' : page.includes('936') ? 'gbk' : page.includes('949') ? 'euc-kr' : page.includes('950') ? 'big5' : null;
  // 2007年以降の形式(AC1021〜)は、見出しの文字コードにかかわらず UTF-8 で書かれる
  if (!named || value('ACADVER') >= 'AC1021') {
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), jp }; } catch { /* UTF-8 ではない */ }
  }
  return { text: new TextDecoder(named ?? 'shift_jis').decode(bytes), jp: jp || !named };
}

/** 「%%d」「%%p」などの書き方を、記号に直す */
function plain(s: string): string {
  const half = (c: number) => String.fromCharCode(c < 0x80 ? c : HALF_MARK + c);
  return ParseSpecialChars(s.replace(/%%([dp])/gi, (_, c) => half(/d/i.test(c) ? 0xb0 : 0xb1)).replace(/%%(\d{3})/g, (m, n) => (+n < 256 ? half(+n) : m)));
}

/** 図形1種類の読み方。番号と項目名の組で書く。角度などは、書かれた数のまま持つ */
const reader = (type: string, names: Record<number, keyof Figure>) => class {
  static ForEntityName = type;
  parseEntity(scan: { next(): { code: number; value: never } }) {
    const e: Figure = { type };
    for (let at = scan.next(); at.code !== 0; at = scan.next()) {
      if (names[at.code]) e[names[at.code]] = at.value;
      else if (at.code === 210) e.extrusionDirection = parsePoint(scan);
      else if (at.code === 101) skipEmbeddedObject(scan);
      else checkCommonEntityProperties(e, at, scan);
    }
    return e;
  }
};
const TEXT = { 1: 'text', 7: 'style', 10: 'x', 20: 'y', 30: 'z', 11: 'x2', 21: 'y2', 40: 'h', 41: 'wf', 50: 'rot', 51: 'slant', 71: 'flip', 72: 'across' } as const;
const READERS = [
  reader('ARC', { 10: 'x', 20: 'y', 30: 'z', 40: 'radius', 50: 'from', 51: 'to' }), reader('CIRCLE', { 10: 'x', 20: 'y', 30: 'z', 40: 'radius' }),
  reader('TEXT', { ...TEXT, 73: 'up' }), reader('ATTRIB', { ...TEXT, 74: 'up', 70: 'flags' }), reader('ATTDEF', { ...TEXT, 74: 'up', 70: 'flags', 2: 'tag' }),
];

/** 置き換えの計算。x' = a*x + c*y + e、y' = b*x + d*y + f。null は「そのまま」 */
type Move = readonly [a: number, b: number, c: number, d: number, e: number, f: number] | null;
const join = (m: Move, n: Move): Move => (!m ? n : !n ? m : [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
]);
const at = (m: Move, x: number, y: number): [number, number] => (m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y]);
const flips = (m: Move) => !!m && m[0] * m[3] - m[1] * m[2] < 0;
/** 縦横の倍率が同じか（円が円のまま、角度が角度のまま） */
const keepsRound = (m: Exclude<Move, null>) => {
  const p = m[0] * m[0] + m[1] * m[1], q = m[2] * m[2] + m[3] * m[3];
  return Math.abs(p - q) <= 1e-9 * p && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * p;
};
/** 図形ごとの向き（押し出し方向）。裏向きの図形は、左右が反対に記録されている */
function facing(dir: P | undefined, z = 0): Move {
  const b = OcsBasis(dir);
  return b && [b.ax.x, b.ax.y, b.ay.x, b.ay.y, b.az.x * z, b.az.y * z];
}

/** いま開いているブロックの置き方。rgb・dash・layer は、置いた側の見た目（中身が「置いた側に合わせる」のとき使う） */
interface Place { m: Move; rgb: number; dash: number; layer: string | null; path: string[] }
const MAX_FIGURES = 2_000_000; // ブロックの入れ子で際限なく増える図面の安全弁
const key = (s: string | undefined) => (s ?? '').trim().toUpperCase(); // 名前の大文字・小文字は区別しない
const fine = (...v: unknown[]) => v.every(Number.isFinite);

function drawingOf(text: string, jp: boolean, font: () => ArrayBuffer): CadDrawing {
  const parser = new DxfParser();
  for (const r of READERS) parser.registerEntityHandler(r);
  parser._entityHandlers.TRACE = parser._entityHandlers.SOLID;
  let dxf: Parsed;
  try { dxf = parser.parseSync(text) as Parsed; } catch (cause) { throw new Error('DXFとして読めませんでした。ファイルが壊れているか、DXFではない可能性があります', { cause }); }
  const head = dxf.header ?? {};
  const table = <T>(v: Record<string, T> | undefined) => new Map(Object.entries(v ?? {}).map(([k, x]) => [key(k), x]));
  const layers = table(dxf.tables?.layer?.layers), ltypes = table(dxf.tables?.lineType?.lineTypes);
  const styles = table(dxf.tables?.style?.styles), blocks = table(dxf.blocks);

  const lines: number[] = [], lineInk: number[] = [], runs: number[] = [], bulges: number[] = [], bulgeInk: number[] = [];
  const arcs: number[] = [], arcInk: number[] = [], curves: number[] = [], curveInk: number[] = [], dots: number[] = [], dotInk: number[] = [];
  const soft: number[] = [], softInk: number[] = [], fillPts: number[] = [], fillInk: number[] = [], fillIdx: number[] = [];
  const texts: number[] = [], textInk: number[] = [], textHow: number[] = [], strings: string[] = [];
  const drawn: Record<string, number> = {};

  let maker: ((ch: string) => Letter) | null = null;
  const letter = (ch: string) => (maker ??= letterMaker(font()))(ch);
  const fonts: FontRule[] = [], fontIds = new Map<string, number>();
  const fontOf = (style: Style | undefined) => {
    const rule = fontRule(style ? style.font || style.bigFont || '' : 'txt'), id = JSON.stringify(rule);
    if (!fontIds.has(id)) fontIds.set(id, fonts.push(rule) - 1);
    return fontIds.get(id)!;
  };

  // --- 見た目（画層・色・線種） ---
  const layerOf = (e: Figure, c: Place) => { const own = key(e.layer) || '0'; return own === '0' && c.layer !== null ? c.layer : own; };
  const dashes: number[][] = [[]], dashIds = new Map<string, number>(), ltscale = Number(head.$LTSCALE) || 1;
  const dashOf = (e: Figure, c: Place, layer: Layer | undefined): number => {
    let name = key(e.lineType) || 'BYLAYER';
    if (name === 'BYBLOCK') return c.dash;
    if (name === 'BYLAYER') name = key(layer?.lineType);
    const pattern = ltypes.get(name)?.pattern;
    if (!pattern?.some((v) => v < 0)) return 0;
    const scale = ltscale * (e.lineTypeScale || 1), id = `${name}@${scale}`;
    if (!dashIds.has(id)) {
      const same = [...dashIds].find(([k]) => k.startsWith(`${name}@`));
      dashIds.set(id, dashes.length < 256 ? dashes.push(pattern.map((v) => v * scale)) - 1 : same?.[1] ?? 1);
    }
    return dashIds.get(id)!;
  };
  const look = (e: Figure, c: Place) => {
    const layer = layers.get(layerOf(e, c));
    const rgb = e.colorIndex === 0 ? c.rgb : e.colorIndex !== 256 && e.color != null ? e.color : layer?.color ?? 0xffffff;
    return { rgb, dash: dashOf(e, c, layer) };
  };
  const inkFor = (e: Figure, c: Place) => { const { rgb, dash } = look(e, c); return inkOf(rgb, dash); };

  // --- 図形を表に足す ---
  const curve = (m: Move, x: number, y: number, ux: number, uy: number, vx: number, vy: number, from: number, to: number, ink: number) => {
    const [cx, cy] = at(m, x, y), [a, b, c, d] = m ?? [1, 0, 0, 1];
    curves.push(cx, cy, a * ux + c * uy, b * ux + d * uy, a * vx + c * vy, b * vx + d * vy, from, to); curveInk.push(ink);
  };
  const arc = (m: Move, x: number, y: number, r: number, from: number, to: number, ink: number) => {
    if (m && !keepsRound(m)) { curve(m, x, y, r, 0, 0, r, (from * Math.PI) / 180, (to * Math.PI) / 180, ink); return; }
    const [cx, cy] = at(m, x, y), tilt = m ? ((Math.atan2(m[1], m[0]) * 180) / Math.PI + 360) % 360 : 0;
    const whole = to - from === 360, ends = !m || whole ? [from, to] : flips(m) ? [tilt - to, tilt - from] : [from + tilt, to + tilt];
    arcs.push(cx, cy, m ? r * Math.hypot(m[0], m[1]) : r, ends[0], ends[1]); arcInk.push(ink);
  };

  const polyline = (e: Figure, c: Place): boolean => {
    if (e.isPolyfaceMesh) return borrow(e, c);
    if (e.is3dPolygonMesh) return false;
    const vs = e.includesSplineFitVertices ? e.vertices!.filter((v) => !v.splineControlPoint) : e.vertices!;
    if (!vs.every((v) => fine(v.x, v.y, v.bulge ?? 0))) return false;
    const m = e.is3dPolyline ? c.m : join(c.m, facing(e.extrusionDirection, e.elevation));
    const ink = inkFor(e, c), chain = e.hasContinuousLinetypePattern && ink >>> 24 > 0, firstRun = runs.length;
    let run = 0;
    for (let i = 0; i < (e.shape ? vs.length : vs.length - 1); i++) {
      const a = vs[i], b = vs[(i + 1) % vs.length];
      if (i === vs.length - 1 && a.x === b.x && a.y === b.y) break; // 最後の点が最初と同じなら、閉じる辺は要らない
      const [x1, y1] = at(m, a.x, a.y), [x2, y2] = at(m, b.x, b.y);
      if (a.bulge && m && !keepsRound(m)) {
        const o = arcOfBulge(a.x, a.y, b.x, b.y, a.bulge);
        curve(m, o.x, o.y, o.r, 0, 0, o.r, Math.min(o.start, o.start + o.sweep), Math.max(o.start, o.start + o.sweep), ink);
      } else if (a.bulge) {
        const o = arcOfBulge(x1, y1, x2, y2, a.bulge);
        bulges.push(x1, y1, x2, y2, flips(m) ? -a.bulge : a.bulge); bulgeInk.push(ink); run += o.r * Math.abs(o.sweep);
      } else {
        if (chain) runs.push(lineInk.length, run, 0);
        lines.push(x1, y1, x2, y2); lineInk.push(ink); run += Math.hypot(x2 - x1, y2 - y1);
      }
    }
    for (let i = firstRun; i < runs.length; i += 3) runs[i + 2] = run;
    return true;
  };

  const write = (e: Figure, c: Place, raw: string | undefined): boolean => {
    const style = styles.get(key(e.style) || 'STANDARD');
    let { x, y, rot = 0, slant = 0 } = e, h = e.h || style?.fixedTextHeight || 1, wf = e.wf || 1, span = 0;
    const { across = 0, up = 0, flip = 0, x2, y2 } = e;
    if (raw === undefined || !fine(x, y, rot, slant, h, wf)) return false;
    if ((across || up) && fine(x2, y2)) { // 揃えがあるときは、2つ目の点が揃える所
      if (across !== 3 && across !== 5) { x = x2; y = y2; } else {
        span = Math.hypot(x2! - x!, y2! - y!); // 2点の間に合わせる
        rot = (Math.atan2(y2! - y!, x2! - x!) * 180) / Math.PI;
      }
    }
    if (flip & 2) wf = -wf; // 左右の裏返し
    if (flip & 4) { h = -h; wf = -wf; } // 上下の裏返し
    const m = join(c.m, facing(e.extrusionDirection, e.z)), [ox, oy] = at(m, x!, y!);
    if (m) {
      // 横へ1字・上へ1字の向きを置き換えてから、傾き・高さ・幅・斜体に戻す
      const [cos, sin] = turn(rot), lean = h * Math.tan((slant * Math.PI) / 180), [a, b, cc, d] = m, long = h * wf;
      const ux = cos * long, uy = sin * long, vx = cos * lean - sin * h, vy = sin * lean + cos * h;
      const px = a * ux + cc * uy, py = b * ux + d * uy, qx = a * vx + cc * vy, qy = b * vx + d * vy;
      const w = Math.hypot(px, py), cs = px / w, sn = py / w;
      rot = (Math.atan2(py, px) * 180) / Math.PI; h = cs * qy - sn * qx; span *= w / Math.abs(long);
      wf = w / h; slant = (Math.atan((cs * qx + sn * qy) / h) * 180) / Math.PI;
      if (!fine(rot, h, wf, slant)) return false;
    }
    texts.push(ox, oy, h, rot, wf, slant, span); textInk.push(inkFor(e, c) & 0xffffff); textHow.push(across, up, fontOf(style)); strings.push(plain(raw));
    return true;
  };

  // --- めずらしい図形は、dxf-viewer に形を計算してもらう ---
  const scene = new DxfScene({ sceneOptions: {} });
  for (const [k, v] of Object.entries(head)) scene.vars.set(k.slice(1), v);
  Object.assign(scene, { angBase: 0, angDir: 0, pdMode: Number(head.$PDMODE) || 0, pdSize: Number(head.$PDSIZE) || 0, isMetric: (head.$MEASUREMENT ?? 1) === 1 });
  for (const [k, v] of Object.entries(dxf.tables?.layer?.layers ?? {})) scene.layers.set(k, v);
  for (const v of Object.values(dxf.tables?.style?.styles ?? {})) scene.fontStyles.set(v.styleName, v);
  for (const v of Object.values(dxf.tables?.dimstyle?.dimStyles ?? {})) scene.dimStyles.set(v.name, v);
  const writer = scene.textRenderer = new TextRenderer([], null);
  writer.fonts = [{}];
  // 字の形と幅は、1行の文字と同じものを使わせる
  let styleNow: Style | undefined;
  const cut = new Map<string, object>(), noKerning = { GetKerning: () => 0 };
  writer._GetCharShape = (ch: string) => {
    const f = fontOf(styleNow), wf = styleNow?.widthFactor || 1, id = `${f} ${wf} ${ch}`;
    if (!cut.has(id)) {
      const l = letter(ch), { w, m: [a, b, c, d, p, q] } = seat(l, ch, fonts[f], jp), pts: Vector2[] = [];
      for (let i = 0; i < l.pts.length; i += 2) pts.push(new Vector2((a * l.pts[i] + c * l.pts[i + 1] + p) * wf, b * l.pts[i] + d * l.pts[i + 1] + q));
      cut.set(id, {
        font: noKerning, advance: w * wf, bounds: { xMin: l.x0 * wf, xMax: l.x1 * wf, yMin: l.y0, yMax: l.y1 }, vertices: pts, indices: l.idx,
        GetVertices: (o: P, size: number) => pts.map((v) => v.clone().multiplyScalar(size).add(o as Vector2)),
      });
    }
    return cut.get(id);
  };

  const stroke = (pts: [number, number][], ink: number) => {
    const from = soft.length;
    let run = 0;
    for (let i = 1; i < pts.length; i++) {
      soft.push(...pts[i - 1], ...pts[i], run, 0); softInk.push(ink);
      run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    for (let i = from; i < soft.length; i += 6) soft[i + 5] = run;
  };
  const borrow = (e: Figure, c: Place): boolean => {
    styleNow = styles.get(key(e.styleName) || 'STANDARD');
    let parts: Part[];
    try { parts = scene._DecomposeDxfEntity(e, null); } catch { return false; }
    const { rgb, dash } = look(e, c), base = scene._GetEntityColor(e, null);
    for (const p of parts) {
      const ink = inkOf(p.color === base || p.color == null ? rgb : p.color, e.type === 'HATCH' ? 0 : dash); // 文字の途中で色を変えているときだけ、その色
      const pts = p.vertices.map((v) => at(c.m, v.x, v.y));
      if (p.type === PART.TRIANGLES) {
        const from = fillInk.length;
        for (const v of pts) { fillPts.push(...v); fillInk.push(ink & 0xffffff); }
        for (const i of p.indices!) fillIdx.push(from + i);
      } else if (p.type === PART.POINTS) for (const v of pts) { dots.push(...v); dotInk.push(inkOf(ink & 0xffffff, LOOSE)); }
      else if (p.type === PART.LINE_SEGMENTS) for (let i = 1; i < pts.length; i += 2) stroke([pts[i - 1], pts[i]], ink);
      else stroke(p.shape && pts.length > 2 ? [...pts, pts[0]] : pts, ink);
    }
    return parts.length > 0;
  };
  const spline = (e: Figure, c: Place): boolean => {
    const ps = e.controlPoints?.map((p) => [p.x, p.y]) ?? [], n = Math.min(4000, ps.length * 16), pts: [number, number][] = [];
    if (ps.length < 2) return false;
    try {
      for (let i = 0; i <= n; i++) { const [x, y] = scene._InterpolateSpline(i / n, e.degreeOfSplineCurve, ps, e.knotValues); pts.push(at(c.m, x, y)); }
    } catch { return false; }
    if (!pts.every((p) => fine(...p))) return false;
    stroke(pts, inkFor(e, c));
    return true;
  };

  let count = 0;
  /** 図形1つを表に入れる。出せなければ false */
  const add = (e: Figure, c: Place): boolean => {
    switch (e.type) {
      case 'LINE': {
        const [p, q] = e.vertices!;
        if (!fine(p?.x, p?.y, q?.x, q?.y)) return false;
        lines.push(...at(c.m, p.x, p.y), ...at(c.m, q.x, q.y)); lineInk.push(inkFor(e, c));
        return true;
      }
      case 'POLYLINE': case 'LWPOLYLINE': return polyline(e, c);
      case 'CIRCLE': case 'ARC': {
        const { x, y, radius: r, from = 0, to = 360 } = e;
        if (!fine(x, y, r, from, to) || r! < 0) return false;
        arc(join(c.m, facing(e.extrusionDirection, e.z)), x!, y!, r!, e.type === 'ARC' ? from : 0, e.type === 'ARC' ? to : 360, inkFor(e, c));
        return true;
      }
      case 'ELLIPSE': {
        const { center: o, majorAxisEndPoint: a, axisRatio: k, startAngle = 0, endAngle = 2 * Math.PI } = e;
        if (!o || !a || !fine(o.x, o.y, a.x, a.y, k, startAngle, endAngle)) return false;
        const n = OcsBasis(e.extrusionDirection)?.az ?? { x: 0, y: 0, z: 1 }, az = a.z ?? 0;
        curve(c.m, o.x, o.y, a.x, a.y, (n.y * az - n.z * a.y) * k!, (n.z * a.x - n.x * az) * k!, startAngle, endAngle, inkFor(e, c));
        return true;
      }
      case 'POINT': {
        if (!e.position || !fine(e.position.x, e.position.y)) return false;
        if (scene.pdMode !== 1) { dots.push(...at(c.m, e.position.x, e.position.y)); dotInk.push(inkFor(e, c) & 0xffffff); }
        return true;
      }
      case 'TEXT': return write(e, c, e.text);
      case 'ATTRIB': return write(e, c, e.text);
      // 属性の定義。ブロックの中では「いつも同じ文字」のものだけ、外では名札が見える
      case 'ATTDEF': return c.path.length && !(e.flags! & 2) ? true : write(e, c, c.path.length ? e.text : e.tag);
      case 'SPLINE': return spline(e, c);
      case 'TRACE': return borrow({ ...e, type: 'SOLID' }, c);
      default: return borrow(e, c);
    }
  };
  /** ブロックを開いて中身を入れる。無ければ false */
  const open = (e: Figure, name: string | undefined, o: P, c: Place): boolean => {
    const id = key(name), block = blocks.get(id);
    if (!block || c.path.includes(id)) return false;
    const { x: bx = 0, y: by = 0 } = block.position ?? {}, xs = e.xScale || 1, ys = e.yScale || 1, [cos, sin] = turn(e.rotation || 0);
    const side = join(c.m, facing(e.extrusionDirection, o.z)), { rgb, dash } = look(e, c), layer = layerOf(e, c);
    for (let r = 0; r < Math.max(1, e.rowCount ?? 1); r++) for (let k = 0; k < Math.max(1, e.columnCount ?? 1); k++) {
      const dx = k * (e.columnSpacing ?? 0), dy = r * (e.rowSpacing ?? 0), a = cos * xs, b = sin * xs, d = -sin * ys, f = cos * ys;
      const m = join(side, [a, b, d, f, o.x + cos * dx - sin * dy - a * bx - d * by, o.y + sin * dx + cos * dy - b * bx - f * by]);
      walk(block.entities ?? [], { m, rgb, dash, layer, path: [...c.path, id] });
    }
    return true;
  };
  const walk = (figures: Figure[], c: Place) => {
    let owner: Figure | null = null;
    for (const e of figures) {
      const layer = layers.get(layerOf(e, c)), isBlock = e.type === 'INSERT' || (e.type === 'DIMENSION' && blocks.has(key(e.block)));
      // 消した画層に置いたブロックは、中身のうち別の画層のものは見える
      if (e.hidden || layer?.frozen || (layer?.visible === false && !isBlock) || (e.type === 'ATTRIB' && e.flags! & 1)) continue;
      if (++count > MAX_FIGURES) return;
      if (e.type === 'INSERT') owner = e;
      const from: Place = e.type === 'ATTRIB' && owner ? { ...c, ...look(owner, c), layer: layerOf(owner, c) } : c; // 属性の文字は、付いているブロックの色に合わせる
      const ok = e.type === 'INSERT' ? !!e.position && fine(e.position.x, e.position.y) && open(e, e.name, e.position, c)
        : isBlock ? open({ ...e, xScale: 1, yScale: 1, rotation: 0 }, e.block, { x: 0, y: 0 }, c) : add(e, from);
      if (ok) drawn[e.type] = (drawn[e.type] ?? 0) + 1;
    }
  };
  const all = dxf.entities ?? [], model = all.filter((e) => !e.inPaperSpace);
  walk(model.length ? model : all, { m: null, rgb: 0xffffff, dash: 0, layer: null, path: [] });

  // --- 使った字の形をまとめる ---
  const glyphs: Record<string, Glyph> = {}, glyphPts: number[] = [], glyphIdx: number[] = [];
  let blank = '';
  for (const ch of new Set(strings.join(''))) {
    const l = letter(ch);
    glyphs[ch] = { adv: l.adv, x0: l.x0, x1: l.x1, p: glyphPts.length / 2, n: l.pts.length / 2, i: glyphIdx.length, m: l.idx.length };
    for (const v of l.pts) glyphPts.push(v);
    for (const v of l.idx) glyphIdx.push(v);
    if (l.blank) blank += ch;
  }

  const f = (v: number[]) => Float64Array.from(v), u = (v: number[]) => Uint32Array.from(v);
  return {
    lines: f(lines), lineInk: u(lineInk), runs: f(runs), bulges: f(bulges), bulgeInk: u(bulgeInk), arcs: f(arcs), arcInk: u(arcInk),
    curves: f(curves), curveInk: u(curveInk), dots: f(dots), dotInk: u(dotInk), soft: f(soft), softInk: u(softInk),
    fillPts: f(fillPts), fillInk: u(fillInk), fillIdx: u(fillIdx), texts: f(texts), textInk: u(textInk), textHow: Uint8Array.from(textHow),
    glyphPts: Float32Array.from(glyphPts), glyphIdx: Uint16Array.from(glyphIdx),
    info: { strings, fonts, dashes, glyphs, sjis: jp, drawn, blank, check: null },
  };
}

/** 模様の中の点など、計測では吸い付かない点に付ける印（点の見た目の番号の上8ビット） */
export const LOOSE = 255;

/** DXFのデータから図面を作り、原本と照合する。font は字の形を取るための書体ファイル（文字があるときだけ読む）。 */
export function buildDrawing(bytes: Uint8Array, font: () => ArrayBuffer): CadDrawing {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 18)) === 'AutoCAD Binary DXF') throw new Error('バイナリ形式のDXFには対応していません。CADで「ASCII」のDXFとして保存し直してください');
  const { text, jp } = decodeDxf(bytes), d = drawingOf(text, jp, font);
  d.info.check = checkDrawing(text, d);
  return d;
}
