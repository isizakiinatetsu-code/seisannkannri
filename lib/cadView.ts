// 図面を画面に描き、指・マウスで動かす（WebGL2）。渡す点の用意は lib/cadMesh.ts、計測は components/DxfCadViewer.tsx。
//
// 点は最初に1回だけGPUへ渡し、動かすときは「どこを・何倍で見るか」だけを変える。重い図面でも軽く動くのはこのため。
import type { CadDrawing } from './cadDrawing.ts';
import type { Pt } from './cadMeasure.ts';
import { LETTER, MAX_SEGMENTS, PIECE, WHOLE, dashSteps, dashZoom, meshOf, regionFor, segmentsOf, shapesOf, type Bounds, type Mesh, type Region, type Shapes } from './cadMesh.ts';

/** 画面の画素(CSS px)。左上が 0,0 */
export interface Px { cx: number; cy: number }
/** 見え方。画面左上の図面座標と、図面の1単位が何画素か */
export interface XForm { x0: number; y0: number; k: number }
export const toPx = (f: XForm, p: Pt): Px => ({ cx: (p.x - f.x0) * f.k, cy: (f.y0 - p.y) * f.k });
export const toWorld = (f: XForm, p: Px): Pt => ({ x: f.x0 + p.cx / f.k, y: f.y0 - p.cy / f.k });

export interface Size { w: number; h: number }
const FIT = 0.9; // 全体表示で、図面が画面に占める割合
/** 図面の点 c が、画面の at に来る見え方 */
const placed = (c: Pt, at: Px, k: number): XForm => ({ x0: c.x - at.cx / k, y0: c.y + at.cy / k, k });
/** 図面全体が収まる見え方 */
export function fitTo(b: Bounds, { w, h }: Size): XForm {
  const k = Math.min((w * FIT) / (b.x1 - b.x0), (h * FIT) / (b.y1 - b.y0));
  return placed({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, { cx: w / 2, cy: h / 2 }, Number.isFinite(k) && k > 0 ? k : 1);
}

export interface Limits extends Size { all: Bounds; min: number; max: number }
/** どこまで動かせるか。全体表示の1/8まで縮小でき、1単位が1000画素（か、図面の幅が4千万画素）になるまで拡大できる */
export const limitsOf = (all: Bounds, size: Size): Limits => ({ ...size, all, min: fitTo(all, size).k / 8, max: Math.max(1000, 4e7 / (Math.max(all.x1 - all.x0, all.y1 - all.y0) || 1)) });
/** 画面の from にあった所を to へ動かし、by 倍にする。図面を見失わないよう、画面のまん中は図面の外に出さない */
export function movedTo(f: XForm, from: Px, to: Px, by: number, { w, h, all, min, max }: Limits): XForm {
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), mid = { cx: w / 2, cy: h / 2 };
  const next = placed(toWorld(f, from), to, clamp(f.k * by, min, max)), c = toWorld(next, mid);
  const x = clamp(c.x, all.x0, all.x1), y = clamp(c.y, all.y0, all.y1);
  return x === c.x && y === c.y ? next : placed({ x, y }, mid, next.k);
}
/** at をまん中に、size 画素の四角へ zoom 倍で描くときの見え方 */
export const partOf = (f: XForm, at: Px, size: number, zoom: number): XForm => placed(toWorld(f, at), { cx: size / 2, cy: size / 2 }, f.k * zoom);

const HEAD = '#version 300 es\nprecision highp float;\n';
const PLACE = 'uniform vec2 off, scale; out vec4 ink; vec4 seen(vec2 p) { return vec4((p + off) * scale, 0, 1); }\n';
const PLAIN = `${HEAD}in vec4 ink; out vec4 color; void main() { color = ink; }`;
// 線・点・塗り
const FLAT = `${HEAD}${PLACE}layout(location=0) in vec2 pos; layout(location=1) in vec4 rgb; uniform float size;
void main() { gl_Position = seen(pos); gl_PointSize = size; ink = rgb; }`;
// 文字。字の形 pos を、置き方 m・at で図面に置く
const TEXT = `${HEAD}${PLACE}layout(location=0) in vec2 pos; layout(location=1) in vec4 m; layout(location=2) in vec2 at; layout(location=3) in vec4 rgb;
void main() { gl_Position = seen(m.xy * pos.x + m.zw * pos.y + at); ink = rgb; }`;
// 曲線と点線。1つの2次曲線を n 本の線分に分けて描く。
// 点線の模様は、CADと同じように線の両端が必ず「線」で終わるよう、余りを両端に半分ずつ振り分ける。
// run = (模様の上の位置, 始めの線が終わる所, 終わりの線が始まる所)
const CURVE = `${HEAD}${PLACE}layout(location=0) in float seg; layout(location=1) in vec4 a; layout(location=2) in vec2 b; layout(location=3) in vec4 c; layout(location=4) in vec4 rgb;
uniform float n, period, first; out vec3 run;
void main() {
  float t = seg / n, u = 1.0 - t, p = u * u, q = 2.0 * c.x * t * u, r = t * t;
  gl_Position = vec4((p * (a.xy + off) + q * (a.zw + off) + r * (b + off)) / (p + q + r) * scale, 0, 1);
  ink = rgb;
  run = vec3(0, 1, 0);
  if (period > 0.0 && c.w >= period) {
    float part = t, e = 0.5 * (c.w + first - floor(c.w / period) * period), from = mod(c.y - e + first, period);
    if (c.x < 0.99999) { float h = acos(c.x); part = 0.5 + atan((2.0 * t - 1.0) * tan(h * 0.5)) / h; } // 円弧の上の長さ
    run = vec3(from + part * c.z, from + e - c.y, from + c.w - e - c.y);
  }
}`;
const MAX_STEPS = 32;
const DASH = `${HEAD}in vec4 ink; in vec3 run; uniform float steps[${MAX_STEPS}]; uniform int count; uniform float period; out vec4 color;
void main() {
  if (run.x > run.y && run.x < run.z) {
    float p = mod(run.x, period);
    for (int i = 0; i < count; i++) { if (p < steps[i]) { if (i % 2 == 1) discard; break; } p -= steps[i]; }
  }
  color = ink;
}`;

/** GPUに渡したもの一式。画面を失ったとき（iPadでアプリを切り替えたときなど）は、作り直す */
function openGpu(gl: WebGL2RenderingContext, d: CadDrawing, { glyphs, faces }: Shapes) {
  const program = (vs: string, fs: string, ...names: string[]) => {
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(id, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`描画の準備に失敗しました: ${gl.getShaderInfoLog(s)}`);
    }
    gl.linkProgram(id);
    return { id, u: Object.fromEntries(['off', 'scale', ...names].map((n) => [n, gl.getUniformLocation(id, n)])) };
  };
  const flat = program(FLAT, PLAIN, 'size'), text = program(TEXT, PLAIN), curve = program(CURVE, DASH, 'n', 'period', 'first', 'steps', 'count');
  const buffer = (data?: ArrayBufferView, target: number = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); if (data) { gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); } return b; };
  const attr = (at: number, n: number, stride: number, offset: number, each = 0, bytes = false) => {
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, n, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, bytes, stride, offset);
    gl.vertexAttribDivisor(at, each);
  };
  const shape = (make: () => void) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); make(); gl.bindVertexArray(null); return v; };
  const flatShape = (b: WebGLBuffer) => shape(() => { gl.bindBuffer(gl.ARRAY_BUFFER, b); attr(0, 2, 12, 0); attr(1, 4, 12, 8, 0, true); });

  const lines = buffer(), dots = buffer(), fills = buffer(), fillIdx = buffer(), pieces = buffer(), letters = buffer();
  const ends = Float32Array.from({ length: MAX_SEGMENTS * 2 }, (_, i) => Math.ceil(i / 2)); // 0 1 1 2 2 3 …
  const lineShape = flatShape(lines), dotShape = flatShape(dots), fillShape = flatShape(fills);
  const curveShape = shape(() => { buffer(ends); attr(0, 1, 4, 0); }), textShape = shape(() => { buffer(d.glyphPts); attr(0, 2, 8, 0); buffer(faces, gl.ELEMENT_ARRAY_BUFFER); });
  const { dashes } = d.info;
  let m: Mesh | null = null;

  return {
    put(next: Mesh) {
      m = next;
      gl.bindVertexArray(null);
      for (const [b, data] of [[lines, m.lines], [dots, m.dots], [fills, m.fills], [pieces, m.pieces], [letters, m.letters]] as const) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); }
      if (m.fillIdx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fillIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.fillIdx, gl.STATIC_DRAW); }
    },
    /** f の見え方を、描画面の左下から w×h（実際の画素）に描く。dpr は CSS の1画素が何画素か、base は点線の目を決める倍率 */
    draw(f: XForm, w: number, h: number, dpr: number, base: number) {
      if (!m) return;
      const k = f.k * dpr, { ox, oy } = m;
      gl.viewport(0, 0, w, h);
      const begin = (p: typeof flat, vao: WebGLVertexArrayObject | null) => {
        gl.useProgram(p.id); gl.bindVertexArray(vao);
        gl.uniform2f(p.u.off, ox - f.x0 - w / 2 / k, oy - f.y0 + h / 2 / k); gl.uniform2f(p.u.scale, (2 * k) / w, (2 * k) / h);
      };
      if (m.fills.byteLength) {
        begin(flat, fillShape);
        if (m.fillIdx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fillIdx); gl.drawElements(gl.TRIANGLES, m.fillIdx.length, gl.UNSIGNED_INT, 0); } else gl.drawArrays(gl.TRIANGLES, 0, m.fills.byteLength / 12);
      }
      if (m.lines.byteLength) { begin(flat, lineShape); gl.drawArrays(gl.LINES, 0, m.lines.byteLength / 12); }
      if (m.pieceGroups.length) {
        begin(curve, curveShape);
        gl.bindBuffer(gl.ARRAY_BUFFER, pieces);
        const zoom = dashZoom(dashes, base), size = PIECE * 4;
        let dash = -1;
        for (const g of m.pieceGroups) {
          if (g.dash !== dash) {
            dash = g.dash;
            const steps = dash ? dashSteps(dashes[dash], zoom, 1.5 / base).slice(0, MAX_STEPS) : [], gaps = steps.length > 1;
            gl.uniform1f(curve.u.period, gaps ? steps.reduce((a, b) => a + b, 0) : 0);
            gl.uniform1i(curve.u.count, steps.length);
            if (gaps) { gl.uniform1f(curve.u.first, steps[0]); gl.uniform1fv(curve.u.steps, steps); }
          }
          const n = segmentsOf(g.bend, k), at = g.from * size;
          attr(1, 4, size, at, 1); attr(2, 2, size, at + 16, 1); attr(3, 4, size, at + 24, 1); attr(4, 4, size, at + 40, 1, true);
          gl.uniform1f(curve.u.n, n);
          gl.drawArraysInstanced(gl.LINES, 0, n * 2, g.count);
        }
      }
      if (m.dots.byteLength) { begin(flat, dotShape); gl.uniform1f(flat.u.size, Math.max(2, 2 * dpr)); gl.drawArrays(gl.POINTS, 0, m.dots.byteLength / 12); }
      if (m.letterGroups.length) {
        begin(text, textShape);
        gl.bindBuffer(gl.ARRAY_BUFFER, letters);
        const size = LETTER * 4;
        for (const g of m.letterGroups) {
          const at = g.from * size, { i, m: count } = glyphs[g.glyph];
          attr(1, 4, size, at, 1); attr(2, 2, size, at + 16, 1); attr(3, 4, size, at + 24, 1, true);
          gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, i * 4, g.count);
        }
      }
      gl.bindVertexArray(null);
    },
  };
}

export interface CadView {
  canvas: HTMLCanvasElement;
  /** いまの見え方 */
  now(): XForm;
  /** 見え方が変わって描き直すたびに呼ぶ。返ってくる関数を呼ぶと、やめる */
  watch(fn: () => void): () => void;
  /** 全体表示 */
  fit(): void;
  /** 狙いを合わせている間、図面が指について動かないようにする */
  hold(on: boolean): void;
  /** at のまわりを zoom 倍に描いて、out（1辺 size 画素）に写す */
  zoomed(out: HTMLCanvasElement, at: Px, size: number, zoom: number): void;
  close(): void;
}

const PAPER = [0x11 / 255, 0x13 / 255, 0x17 / 255] as const; // 背景。図面は濃い色の上の方が線が見やすい
export const PAPER_COLOR = '#111317';

export function openView(host: HTMLElement, d: CadDrawing): CadView {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none', display: 'block' });
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('この端末のブラウザでは図面を描けません（WebGL2が使えません）');
  const shapes = shapesOf(d), all = shapes.bounds ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  let gpu: ReturnType<typeof openGpu> | null = openGpu(gl, d, shapes), region: Region | null = null;
  let size: Size = { w: 0, h: 0 }, dpr = 1, f: XForm = { x0: 0, y0: 0, k: 1 }, lim = limitsOf(all, { w: 1, h: 1 }), held = false, raf = 0;
  const watchers = new Set<() => void>();

  const paint = () => {
    if (!gpu || gl.isContextLost() || !size.w) return;
    const c = toWorld(f, { cx: size.w / 2, cy: size.h / 2 }), next = regionFor(all, { ...c, k: f.k * dpr, w: canvas.width, h: canvas.height }, region ?? WHOLE);
    if (next !== region) { region = next; gpu.put(meshOf(d, shapes, region)); }
    gl.clearColor(...PAPER, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gpu.draw(f, canvas.width, canvas.height, dpr, f.k);
  };
  const change = () => { raf ||= requestAnimationFrame(() => { raf = 0; paint(); for (const fn of watchers) fn(); }); };
  const move = (from: Px, to: Px, by: number) => { f = movedTo(f, from, to, by, lim); change(); };
  const at = (e: MouseEvent): Px => { const r = canvas.getBoundingClientRect(); return { cx: e.clientX - r.left, cy: e.clientY - r.top }; };

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight, was = size;
    if (!w || !h) return;
    dpr = Math.min(2, window.devicePixelRatio || 1); // 3倍の画面でも、線が細くなりすぎないように2倍まで
    size = { w, h }; lim = limitsOf(all, size);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    f = was.w ? { ...f, x0: f.x0 + (was.w - w) / 2 / f.k, y0: f.y0 - (was.h - h) / 2 / f.k } : fitTo(all, size); // 大きさが変わっても、まん中は同じ所のまま
    paint(); // 大きさを変えると絵が消えるので、すぐに描く
    change();
  };
  const watcher = new ResizeObserver(resize);

  // 指1本・マウスのドラッグ=移動、指2本=拡大と移動、ホイール=カーソルの所を中心に拡大
  const fingers = new Map<number, Px>(), stop = new AbortController(), on = { signal: stop.signal };
  canvas.addEventListener('pointerdown', (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch { /* もう離れている */ }
    fingers.set(e.pointerId, at(e));
  }, on);
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId), now = at(e);
    if (!was) return;
    fingers.set(e.pointerId, now);
    if (held || fingers.size > 2) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    if (!other) { move(was, now, 1); return; }
    const mid = (p: Px): Px => ({ cx: (p.cx + other.cx) / 2, cy: (p.cy + other.cy) / 2 }), gap = (p: Px) => Math.max(10, Math.hypot(p.cx - other.cx, p.cy - other.cy));
    move(mid(was), mid(now), gap(now) / gap(was));
  }, on);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, (e) => { fingers.delete(e.pointerId); }, on);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.deltaY * [1, 33, 400][e.deltaMode] * (e.ctrlKey ? 5 : 1); // ctrl はタッチパッドのピンチ
    move(at(e), at(e), Math.exp(-Math.max(-300, Math.min(300, step)) * 0.002));
  }, { ...on, passive: false });
  canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, on); // ホイールを押したままの移動で、ページが流れないように
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), on);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gpu = null; }, on);
  canvas.addEventListener('webglcontextrestored', () => { gpu = openGpu(gl, d, shapes); region = null; change(); }, on);

  host.appendChild(canvas);
  resize();
  watcher.observe(host);
  return {
    canvas,
    now: () => f,
    watch: (fn) => { watchers.add(fn); return () => { watchers.delete(fn); }; },
    fit: () => { f = fitTo(all, size); change(); },
    hold: (h) => { held = h; },
    zoomed(out, p, side, zoom) {
      const ctx = out.getContext('2d'), px = Math.round(side * dpr);
      if (!ctx || !gpu || gl.isContextLost() || px > canvas.width || px > canvas.height) return;
      if (out.width !== px) out.width = out.height = px;
      // 図面と同じ描画面の左下に拡大した絵を描いて写し取り、すぐ元の絵に戻す。ひと続きの処理なので、途中は画面に出ない
      gl.clear(gl.COLOR_BUFFER_BIT);
      gpu.draw(partOf(f, p, side, zoom), px, px, dpr, f.k);
      ctx.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, px, px);
      paint();
    },
    close() {
      stop.abort(); watcher.disconnect(); cancelAnimationFrame(raf); watchers.clear();
      gpu = null; canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext(); // 閉じたらすぐに、GPUの場所を空ける
    },
  };
}

/**
 * 図面の全体を、白い紙に濃い線で描いた画像にする（ノートの下絵・サムネ用）。
 * 画面と同じ描き方（濃い背景・明るい線）で一度に描いてから、色を反転して白い紙にする。
 * 長いほうの辺を maxPx 画素にし、縦横比は図面の範囲に合わせる。bounds は図面の範囲（書き出しの座標合わせに使える）。
 */
export function renderDrawing(d: CadDrawing, maxPx: number): { canvas: HTMLCanvasElement; bounds: Bounds } {
  const shapes = shapesOf(d), all = shapes.bounds ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  const bw = Math.max(1e-9, all.x1 - all.x0), bh = Math.max(1e-9, all.y1 - all.y0);
  const [w, h] = bw >= bh ? [maxPx, Math.max(1, Math.round((maxPx * bh) / bw))] : [Math.max(1, Math.round((maxPx * bw) / bh)), maxPx];
  const src = document.createElement('canvas');
  src.width = w; src.height = h;
  const gl = src.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('この端末のブラウザでは図面を画像にできません（WebGL2が使えません）');
  const gpu = openGpu(gl, d, shapes);
  try {
    gpu.put(meshOf(d, shapes, WHOLE));
    const f = fitTo(all, { w, h });
    gl.viewport(0, 0, w, h);
    gl.clearColor(...PAPER, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gpu.draw(f, w, h, 1, f.k);
    // 濃い背景・明るい線 → 反転して白い紙・濃い線にする
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('この端末では図面を画像にできません');
    ctx.filter = 'invert(1)';
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    return { canvas: out, bounds: all };
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // GPUの場所をすぐ空ける
  }
}
