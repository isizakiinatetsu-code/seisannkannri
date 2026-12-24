import { startTrace, type InkPoint, type LineStroke, type PenKind, type Stroke, type Trace } from './ink.ts';
import { eraseAll } from './inkErase.ts';
import { layerOf, paintLayer, paintLine, type Box } from './inkPaint.ts';
import type { Area, Drawing, Paper } from './paper.ts';
import { clampView, fitScale, fitView, pageAt, visiblePages, zoomAt, type View } from './paperView.ts';

// 手書きの面。紙の上に、マーカー・ペン・書いている途中の線を別々のキャンバスで重ねる。
// - 書いている間に描き直すのは「途中の線」だけ。書き込みがどれだけ増えても、線の付いてくる速さは変わらない。
// - キャンバスは画面と同じ大きさで、拡大するたびに線から描き直すので、拡大してもぼやけない。
// - ペン（Apple Pencil など）とマウスで書く。指は移動・拡大（指でも書く設定もできる）。手のひらは無視する。

export type Tool =
  | { t: 'pen'; k: PenKind; c: string; w: number }
  | { t: 'erase'; w: number; whole: boolean }
  | { t: 'stamp' }
  | { t: 'hand' };

export interface BoardState {
  undo: boolean;
  redo: boolean;
  dirty: boolean;
  empty: boolean;
  zoom: number;   // 最初の大きさを100とした %
  page: number;   // いま見ているページ（1から）
  pages: number;
}

export interface BoardEvents {
  onState(state: BoardState): void;
  /** 線か印を1つ書き終えた */
  onStroke(stroke: Stroke): void;
}

export interface InkBoard {
  setTool(tool: Tool): void;
  /** 指でも書くか */
  setFinger(on: boolean): void;
  /** 紙と書き込みを入れ替える。changed は、まだ保存していない内容のとき */
  load(paper: Paper, strokes: Stroke[], changed?: boolean): void;
  strokes(): Stroke[];
  /** ここまで保存できた */
  saved(strokes: Stroke[]): void;
  undo(): void;
  redo(): void;
  clear(): void;
  zoomBy(factor: number): void;
  fit(): void;
  destroy(): void;
}

interface Point { x: number; y: number }
/** 書いている（消している）途中 */
interface Now {
  id: number;
  touch: boolean;
  before: Stroke[];
  last: Point;
  pressure: number;
  line?: LineStroke;
  trace?: Trace;
  ahead: InkPoint[];                          // ペン先の少し先（端末の予測）。保存はしない
  rub?: { r: number; whole: boolean };
}
/** 指での移動・拡大 */
interface Gesture {
  ids: number[];
  x: number; y: number; d: number;            // 指の中心と、2本の間隔
  view: View;
  start: View;
  at: number;
  moved: boolean;
  trail: { t: number; x: number; y: number }[];
}
interface Picture { canvas: HTMLCanvasElement; area: Area; scale: number }
interface Sheet { whole?: Picture; part?: Picture; failed?: boolean }
interface Want { page: number; part: boolean; area: Area; scale: number }

const HISTORY = 200;                          // 戻せる回数
const [MIN_ZOOM, MAX_ZOOM] = [0.5, 8];
const PALM = 45;                              // これより大きく触れているものは手のひら
const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function createInkBoard(root: HTMLElement, events: BoardEvents): InkBoard {
  // ---- 重ねるキャンバス ----
  const layer = (parent: HTMLElement): CanvasRenderingContext2D => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
    parent.append(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('この端末では書き込み画面を表示できませんでした');
    return ctx;
  };
  root.style.touchAction = 'none';
  root.style.isolation = 'isolate';
  const paperCtx = layer(root);
  // マーカーは紙と掛け合わせて、下の文字が透けて見えるようにする
  const tint = document.createElement('div');
  tint.style.cssText = 'position:absolute;inset:0;mix-blend-mode:multiply;pointer-events:none';
  root.append(tint);
  const markerCtx = layer(tint), inkCtx = layer(root), liveCtx = layer(root);

  // ---- 状態 ----
  let paper: Paper | null = null;
  let strokes: Stroke[] = [], savedAs: Stroke[] | null = strokes;
  let past: Stroke[][] = [], future: Stroke[][] = [];
  let tool: Tool = { t: 'hand' }, finger = false;
  let view: View = { s: 1, x: 0, y: 0 }, box = { w: 0, h: 0 }, ratio = 1, origin: Point = { x: 0, y: 0 };
  let now: Now | null = null, drag: { id: number; x: number; y: number; view: View } | null = null;
  let gesture: Gesture | null = null, glide: { vx: number; vy: number; t: number } | null = null;
  let ring: Point | null = null;              // 消しゴム・マーカーの大きさを示す丸（画面の位置）
  let penUp = -Infinity;                      // 最後にペンを離した時刻
  const touching = new Set<number>(), palms = new Set<number>(), late = new Set<number>();

  let told: BoardState | null = null;
  function report() {
    const next: BoardState = {
      undo: past.length > 0 || strokes.length > 0,
      redo: future.length > 0,
      dirty: strokes !== savedAs,
      empty: strokes.length === 0,
      zoom: paper && box.w ? Math.round((view.s / fitScale(paper, box)) * 100) : 100,
      page: paper ? pageAt(paper, view, box) + 1 : 1,
      pages: paper ? paper.pages.length : 1,
    };
    if (told && (Object.keys(next) as (keyof BoardState)[]).every((k) => next[k] === told![k])) return;
    told = next;
    events.onState(next);
  }

  // ---- 描く（1コマに1回だけ） ----
  let frame = 0, needPaper = false, needLive = false, needInk: Box | 'all' | null = null;
  const ask = () => { if (!frame) frame = requestAnimationFrame(paint); };
  const wipe = (ctx: CanvasRenderingContext2D) => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); };
  const place = (ctx: CanvasRenderingContext2D) => { const k = view.s * ratio; ctx.setTransform(k, 0, 0, k, view.x * ratio, view.y * ratio); };

  function paint(time = performance.now()) {
    frame = 0;
    if (glide) slide(time);
    if (needPaper) { needPaper = false; paintPaper(); }
    if (needInk) { const area = needInk; needInk = null; paintInk(area); }
    if (needLive) { needLive = false; paintLive(); }
  }

  function paintPaper() {
    const ctx = paperCtx;
    wipe(ctx);
    if (!paper || !box.w) return;
    const k = view.s * ratio, [a, b] = visiblePages(paper, view, box);
    for (let i = a; i <= b; i++) {
      const p = paper.pages[i], sheet = sheets[i];
      const x = Math.round(view.x * ratio), y = Math.round((view.y + p.y * view.s) * ratio), w = Math.round(paper.w * k), h = Math.round(p.h * k);
      ctx.fillStyle = '#c3cad5';
      ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y, w, h);
      if (sheet.whole) ctx.drawImage(sheet.whole.canvas, x, y, w, h);
      else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = `${13 * ratio}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(sheet.failed ? 'このページは表示できませんでした' : '読み込み中…', x + w / 2, Math.max(y, 0) + 60 * ratio);
      }
      if (sheet.part) {
        const { canvas, area, scale } = sheet.part, same = Math.abs(scale - k) < 1e-6;
        ctx.drawImage(canvas, x + Math.round(area.x * k), y + Math.round(area.y * k), same ? canvas.width : area.w * k, same ? canvas.height : area.h * k);
      }
    }
  }

  function paintInk(area: Box | 'all') {
    for (const [ctx, name] of [[markerCtx, 'marker'], [inkCtx, 'ink']] as const) {
      if (area === 'all') {
        wipe(ctx);
        place(ctx);
        paintLayer(ctx, strokes, name, [-view.x / view.s, -view.y / view.s, (box.w - view.x) / view.s, (box.h - view.y) / view.s]);
        continue;
      }
      // 一部だけ描き直す。境目が見えないよう、画素の切りのよい四角に広げる
      const k = view.s * ratio, ox = view.x * ratio, oy = view.y * ratio;
      const x0 = Math.floor(area[0] * k + ox) - 1, y0 = Math.floor(area[1] * k + oy) - 1, x1 = Math.ceil(area[2] * k + ox) + 1, y1 = Math.ceil(area[3] * k + oy) + 1;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.clip();
      ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
      place(ctx);
      paintLayer(ctx, strokes, name, [(x0 - ox) / k, (y0 - oy) / k, (x1 - ox) / k, (y1 - oy) / k]);
      ctx.restore();
    }
  }

  function paintLive() {
    const ctx = liveCtx;
    wipe(ctx);
    if (now?.line && now.trace) {
      place(ctx);
      paintLine(ctx, { ...now.line, pts: now.ahead.length ? [...now.trace.pts, ...now.ahead] : now.trace.pts }, false);
    } else if (ring && (tool.t === 'erase' || (tool.t === 'pen' && tool.k === 'marker'))) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, Math.max(2, (tool.w / 2) * view.s), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();
    }
  }

  // ---- 紙の絵。見えているページから順に用意し、拡大したら見えている所だけ細かく描き直す ----
  let sheets: Sheet[] = [], timer = 0;
  let job: { drawing: Drawing; want: Want; stopped: boolean } | null = null;
  const waiting: (() => void)[] = [];
  /** 字を書いている間は、紙を描く仕事を休む（線が遅れないように） */
  const hold = () => (now ? new Promise<void>((go) => { waiting.push(go); }) : null);
  const drop = (picture?: Picture) => { if (picture) picture.canvas.width = 0; };

  function nextPicture(sheet: Paper): Want | null {
    const k = view.s * ratio, [a, b] = visiblePages(sheet, view, box);
    const whole = (i: number): Want | null => {
      if (!sheet.pages[i] || sheets[i].failed) return null;
      const h = sheet.pages[i].h, scale = Math.min(fitScale(sheet, box) * ratio, Math.sqrt(8e6 / (sheet.w * h)));
      return (sheets[i].whole?.scale ?? 0) < scale * 0.95 ? { page: i, part: false, area: { x: 0, y: 0, w: sheet.w, h }, scale } : null;
    };
    for (let i = a; i <= b; i++) { const want = whole(i); if (want) return want; }
    for (let i = a; i <= b; i++) {
      if (sheets[i].failed || k <= (sheets[i].whole?.scale ?? 0) * 1.01) continue;
      const w = Math.round(sheet.w * k), h = Math.round(sheet.pages[i].h * k);
      const x = Math.round(view.x * ratio), y = Math.round((view.y + sheet.pages[i].y * view.s) * ratio);
      const seen = (room: number): Area => {
        const x0 = Math.max(0, Math.floor(-x - room)), y0 = Math.max(0, Math.floor(-y - room));
        const x1 = Math.min(w, Math.ceil(box.w * ratio - x + room)), y1 = Math.min(h, Math.ceil(box.h * ratio - y + room));
        return { x: x0 / k, y: y0 / k, w: (x1 - x0) / k, h: (y1 - y0) / k };
      };
      const need = seen(0), have = sheets[i].part;
      if (need.w <= 0 || need.h <= 0) continue;
      const covered = have && Math.abs(have.scale - k) < 1e-6 && have.area.x <= need.x + 0.01 && have.area.y <= need.y + 0.01
        && have.area.x + have.area.w >= need.x + need.w - 0.01 && have.area.y + have.area.h >= need.y + need.h - 0.01;
      if (!covered) return { page: i, part: true, area: seen(Math.min(box.w, box.h) * ratio * 0.12), scale: k };
    }
    return whole(b + 1) ?? whole(a - 1);
  }

  function feed() {
    if (job || now || !paper || !box.w) return;
    const sheet = paper, want = nextPicture(sheet);
    if (!want) return;
    const failed = () => { if (paper === sheet) { sheets[want.page].failed = true; needPaper = true; ask(); } };
    let drawing: Drawing;
    try { drawing = sheet.draw(want.page, want.area, want.scale, hold); } catch { failed(); return; }
    const own = (job = { drawing, want, stopped: false });
    drawing.image.then((canvas) => {
      if (paper !== sheet) { canvas.width = 0; return; }
      const slot = want.part ? 'part' : 'whole';
      drop(sheets[want.page][slot]);
      sheets[want.page][slot] = { canvas, area: want.area, scale: want.scale };
      needPaper = true;
      ask();
    }, () => { if (!own.stopped) failed(); }).finally(() => { if (job === own) { job = null; feed(); } });
  }
  const stopJob = () => { if (job) { job.stopped = true; job.drawing.cancel(); job = null; } };

  /** 動きが止まったら、要らない絵を捨てて、足りない絵を頼む */
  function settle() {
    if (!paper || !box.w) return;
    const [a, b] = visiblePages(paper, view, box);
    sheets.forEach((s, i) => {
      if (i < a || i > b) { drop(s.part); s.part = undefined; }
      if (i < a - 2 || i > b + 2) { drop(s.whole); s.whole = undefined; }
    });
    if (job && (job.want.part ? Math.abs(job.want.scale - view.s * ratio) > 1e-6 : job.want.page < a - 1 || job.want.page > b + 1)) stopJob();
    feed();
  }
  const settleSoon = () => { clearTimeout(timer); timer = window.setTimeout(settle, 120); };

  // ---- 拡大・移動 ----
  function setView(v: View) {
    if (!paper || !box.w) return;
    const c = clampView(v, paper, box);
    view = { s: c.s, x: Math.round(c.x * ratio) / ratio, y: Math.round(c.y * ratio) / ratio };
    needPaper = needLive = true;
    needInk = 'all';
    ask();
    settleSoon();
    report();
  }
  const limit = (s: number) => { const fit = paper ? fitScale(paper, box) : 1; return between(s, fit * MIN_ZOOM, fit * MAX_ZOOM); };

  function slide(time: number) {
    if (!glide) return;
    const dt = Math.min(40, Math.max(0, time - glide.t)), from = view;
    const slow = 0.996 ** dt;
    setView({ s: view.s, x: view.x + glide.vx * dt, y: view.y + glide.vy * dt });
    const stuck = dt > 0 && Math.abs(view.x - from.x) < 0.01 && Math.abs(view.y - from.y) < 0.01;
    glide = stuck || Math.hypot(glide.vx, glide.vy) * slow < 0.02 ? null : { vx: glide.vx * slow, vy: glide.vy * slow, t: time };
    if (glide) ask();
  }

  function resize() {
    const w = root.clientWidth, h = root.clientHeight, r = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !h || (w === box.w && h === box.h && r === ratio)) return;
    const old = box, kept = view, zoom = paper && old.w ? view.s / fitScale(paper, old) : 0;
    box = { w, h };
    ratio = r;
    for (const ctx of [paperCtx, markerCtx, inkCtx, liveCtx]) { ctx.canvas.width = Math.round(w * r); ctx.canvas.height = Math.round(h * r); }
    if (!paper) return;
    if (!zoom) setView(fitView(paper, box));
    else if (w === old.w) setView(kept);
    else {
      // 画面の向きを変えたときなど。見ていた所の左右中央と上端をそのままにする
      const s = zoom * fitScale(paper, box);
      setView({ s, x: w / 2 - ((old.w / 2 - kept.x) / kept.s) * s, y: (kept.y / kept.s) * s });
    }
    cancelAnimationFrame(frame);
    paint();
  }

  // ---- 書く・消す ----
  const locate = () => { const r = root.getBoundingClientRect(); origin = { x: r.left, y: r.top }; };
  const here = (e: { clientX: number; clientY: number }): Point => ({ x: (e.clientX - origin.x - view.x) / view.s, y: (e.clientY - origin.y - view.y) / view.s });

  function change(next: Stroke[], before = strokes) {
    past.push(before);
    if (past.length > HISTORY) past.shift();
    future = [];
    strokes = next;
    report();
  }

  function begin(e: PointerEvent, touch: boolean) {
    const last = here(e), pen = e.pointerType === 'pen';
    now = { id: e.pointerId, touch, before: strokes, last, pressure: pen ? e.pressure : 0.5, ahead: [] };
    if (tool.t === 'erase' || (pen && (e.buttons & 32) !== 0)) { // 32 = ペンのお尻の消しゴム
      now.rub = tool.t === 'erase' ? { r: tool.w / 2, whole: tool.whole } : { r: 12, whole: false };
      rub(last);
    } else if (tool.t === 'pen') {
      now.line = { t: 'p', k: tool.k, c: tool.c, w: tool.w, pts: [] };
      now.trace = startTrace(tool.k, view.s);
      now.trace.add(last.x, last.y, now.pressure);
    }
    needLive = true;
    ask();
  }

  function rub(to: Point) {
    if (!now?.rub) return;
    const r = eraseAll(strokes, now.last, to, now.rub.r, now.rub.whole);
    now.last = to;
    if (!r) return;
    strokes = r.strokes;
    const b = r.box;
    needInk = needInk === 'all' ? 'all' : needInk ? [Math.min(needInk[0], b[0]), Math.min(needInk[1], b[1]), Math.max(needInk[2], b[2]), Math.max(needInk[3], b[3])] : b;
    ask();
  }

  function follow(e: PointerEvent) {
    if (!now) return;
    // 画面の更新より細かい動きも拾う（https で開いているときだけ届く）
    const list = e.getCoalescedEvents?.() ?? [];
    for (const p of list.length ? list : [e]) {
      const at = here(p);
      if (now.rub) { rub(at); continue; }
      if (e.pointerType === 'pen') now.pressure = p.pressure;
      now.trace?.add(at.x, at.y, now.pressure);
      now.last = at;
    }
    if (now.trace && e.pointerType !== 'mouse') {
      const f = now.trace.pts[now.trace.pts.length - 1][2] ?? 1, from = now.last;
      now.ahead = (e.getPredictedEvents?.() ?? []).slice(0, 2).map(here)
        .filter((p) => Math.hypot(p.x - from.x, p.y - from.y) * view.s < 24).map((p): InkPoint => [p.x, p.y, f]);
    }
    needLive = true;
    ask();
  }

  function rest() {
    for (const go of waiting.splice(0)) go();
    feed();
  }

  function finish(e?: PointerEvent) {
    const done = now;
    if (!done) return;
    if (e && done.trace && e.type === 'pointerup') { const p = here(e); done.trace.add(p.x, p.y, done.pressure); }
    now = null;
    if (!done.touch) penUp = performance.now();
    if (done.rub) {
      if (strokes !== done.before) change(strokes, done.before);
    } else if (done.line && done.trace) {
      done.trace.finish();
      const line: LineStroke = { ...done.line, pts: done.trace.pts };
      change([...strokes, line]);
      const ctx = layerOf(line) === 'marker' ? markerCtx : inkCtx;
      place(ctx);
      paintLine(ctx, line);
      paintLive();
      events.onStroke(line);
    }
    needLive = true;
    ask();
    rest();
  }

  /** 書きかけを無かったことにする（指で書き始めたところに2本目の指が来た） */
  function abandon() {
    if (!now) return;
    strokes = now.before;
    now = null;
    needInk = 'all';
    needLive = true;
    ask();
    rest();
  }

  function stamp(at: Point) {
    const mark: Stroke = { t: 's', x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10 };
    change([...strokes, mark]);
    needInk = 'all';
    ask();
    events.onStroke(mark);
  }

  // ---- ペン・マウス（と、指でも書く設定のときの指） ----
  function down(e: PointerEvent) {
    if (now?.touch && e.pointerType !== 'touch') abandon(); // 先に触れていた手より、ペンを優先する
    if (!paper || now || drag) return;
    locate();
    const mouse = e.pointerType === 'mouse';
    if (e.pointerType === 'touch') {
      if (!finger || tool.t === 'hand' || tool.t === 'stamp' || touching.size > 0 || performance.now() - penUp < 400) return;
      if (Math.max(e.width, e.height) > PALM * 2) return;
      glide = null;
      root.setPointerCapture(e.pointerId);
      begin(e, true);
      return;
    }
    glide = null;
    if (!mouse) {
      // 先に置いた手のひらで紙が動いていたら、元に戻す
      if (gesture && gesture.ids.length === 1 && performance.now() - gesture.at < 800) setView(gesture.start);
      gesture = null;
      for (const id of touching) palms.add(id);
    }
    root.setPointerCapture(e.pointerId);
    if (tool.t === 'hand' || (mouse && e.button !== 0)) {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view };
      root.style.cursor = 'grabbing';
    } else if (tool.t === 'stamp') stamp(here(e));
    else begin(e, false);
  }

  function move(e: PointerEvent) {
    if (drag?.id === e.pointerId) setView({ s: drag.view.s, x: drag.view.x + e.clientX - drag.x, y: drag.view.y + e.clientY - drag.y });
    else if (now?.id === e.pointerId) follow(e);
    if (e.pointerType === 'touch' && !now) return;
    if (!now && !drag) locate();
    ring = { x: e.clientX - origin.x, y: e.clientY - origin.y };
    if (tool.t === 'erase' || tool.t === 'pen') { needLive = true; ask(); }
  }

  function up(e: PointerEvent) {
    if (drag?.id === e.pointerId) { drag = null; showCursor(); }
    else if (now?.id === e.pointerId) finish(e);
    if (e.pointerType !== 'mouse') { ring = null; needLive = true; ask(); }
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (now || !paper) return;
    locate();
    glide = null;
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? box.h : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) setView(zoomAt(view, e.clientX - origin.x, e.clientY - origin.y, limit(view.s * Math.exp(between(-dy, -50, 50) * 0.005))));
    else setView({ s: view.s, x: view.x - (e.shiftKey ? dy : dx), y: view.y - (e.shiftKey ? 0 : dy) });
  }

  // ---- 指（1本で移動・2本で拡大） ----
  const kind = (t: Touch) => (t as Touch & { touchType?: string }).touchType;
  const spot = (f: Touch[]) => ({
    x: f.reduce((n, t) => n + t.clientX, 0) / f.length,
    y: f.reduce((n, t) => n + t.clientY, 0) / f.length,
    d: f.length > 1 ? Math.hypot(f[0].clientX - f[1].clientX, f[0].clientY - f[1].clientY) : 0,
  });
  const grip = (f: Touch[], moved = false): Gesture => ({ ids: f.map((t) => t.identifier), ...spot(f), view, start: view, at: performance.now(), moved, trail: [] });

  function touchStart(e: TouchEvent) {
    e.preventDefault(); // iPadの「手書き入力」が最初の画を取ってしまうのも防ぐ
    if (!paper) return;
    locate();
    glide = null;
    for (const t of Array.from(e.changedTouches)) {
      if (kind(t) === 'stylus') continue;
      touching.add(t.identifier);
      if ((now && !now.touch) || Math.max(t.radiusX || 0, t.radiusY || 0) > PALM) palms.add(t.identifier);
      else if (performance.now() - penUp < 400) late.add(t.identifier);
    }
    if (now && !now.touch) return;
    const f = Array.from(e.touches).filter((t) => kind(t) !== 'stylus' && !palms.has(t.identifier));
    if (f.length >= 2) {
      abandon();
      gesture = grip(f.slice(0, 2));
    } else if (f.length === 1 && !now && !late.has(f[0].identifier)) gesture = grip(f);
  }

  function touchMove(e: TouchEvent) {
    e.preventDefault();
    const g = gesture;
    if (!g || now) return;
    const f = g.ids.map((id) => Array.from(e.touches).find((t) => t.identifier === id)).filter((t) => t !== undefined);
    if (f.length !== g.ids.length) return;
    const p = spot(f);
    if (!g.moved) {
      if (Math.hypot(p.x - g.x, p.y - g.y) < 8 && Math.abs(p.d - g.d) < 10) return;
      Object.assign(g, p, { moved: true, view }); // 遊びの分だけ飛ばないように、ここを起点にする
    }
    let v = g.view;
    if (g.d) v = zoomAt(v, g.x - origin.x, g.y - origin.y, limit((v.s * p.d) / g.d));
    setView({ s: v.s, x: v.x + p.x - g.x, y: v.y + p.y - g.y });
    const t = performance.now();
    g.trail = [...g.trail.filter((q) => t - q.t < 90), { t, x: p.x, y: p.y }];
  }

  function touchEnd(e: TouchEvent) {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) { touching.delete(t.identifier); palms.delete(t.identifier); late.delete(t.identifier); }
    const g = gesture;
    if (!g) return;
    const left = Array.from(e.touches).filter((t) => g.ids.includes(t.identifier));
    if (left.length === g.ids.length) return;
    if (paper && g.d && g.moved) {
      // 2本指を離したとき、ほぼ最初の大きさなら、ぴったりに合わせる
      const fit = fitScale(paper, box);
      if (Math.abs(view.s / fit - 1) < 0.05) setView(zoomAt(view, g.x - origin.x, g.y - origin.y, fit));
    }
    gesture = left.length ? grip(left, true) : null;
    if (gesture || e.type === 'touchcancel') return;
    if (!g.moved) {
      if (tool.t === 'stamp' && g.ids.length === 1) stamp(here({ clientX: g.x, clientY: g.y }));
      return;
    }
    const [a, b] = [g.trail[0], g.trail[g.trail.length - 1]];
    if (g.ids.length === 1 && a && b.t - a.t > 10 && performance.now() - b.t < 60) {
      glide = { vx: (b.x - a.x) / (b.t - a.t), vy: (b.y - a.y) / (b.t - a.t), t: performance.now() };
      ask();
    }
  }

  // ---- 組み立て ----
  const off = new AbortController(), on = { signal: off.signal }, active = { signal: off.signal, passive: false };
  const showCursor = () => { root.style.cursor = tool.t === 'hand' ? 'grab' : 'crosshair'; };
  root.addEventListener('pointerdown', down, on);
  root.addEventListener('pointermove', move, on);
  root.addEventListener('pointerup', up, on);
  root.addEventListener('pointercancel', up, on);
  root.addEventListener('pointerleave', () => { if (!now) { ring = null; needLive = true; ask(); } }, on);
  root.addEventListener('contextmenu', (e) => e.preventDefault(), on);
  root.addEventListener('wheel', wheel, active);
  root.addEventListener('touchstart', touchStart, active);
  root.addEventListener('touchmove', touchMove, active);
  root.addEventListener('touchend', touchEnd, active);
  root.addEventListener('touchcancel', touchEnd, active);
  const watch = new ResizeObserver(resize);
  watch.observe(root);
  resize();
  showCursor();

  const swap = (next: Stroke[]) => { strokes = next; needInk = 'all'; ask(); report(); };
  return {
    setTool(next) {
      if (off.signal.aborted) return;
      if (now) finish();
      tool = next;
      // マーカーは、書いている途中も文字の下に見えるように重ねる
      (next.t === 'pen' && next.k === 'marker' ? tint : root).append(liveCtx.canvas);
      if (!drag) showCursor();
      needLive = true;
      ask();
    },
    setFinger(next) { finger = next; },
    load(next, list, changed = false) {
      stopJob();
      for (const s of sheets) { drop(s.whole); drop(s.part); }
      now = null; drag = null; gesture = null; glide = null;
      paper = next;
      sheets = next.pages.map(() => ({}));
      strokes = list;
      savedAs = changed ? null : list;
      past = [];
      future = [];
      if (box.w) setView(fitView(next, box));
      settle();
      report();
    },
    strokes: () => strokes,
    saved(list) { savedAs = list; report(); },
    undo() {
      if (now) return;
      // 履歴を使い切ったら、前に保存した線も後ろから1本ずつ戻せる
      const before = past.pop() ?? (strokes.length ? strokes.slice(0, -1) : null);
      if (!before) return;
      future.push(strokes);
      swap(before);
    },
    redo() {
      const next = now ? undefined : future.pop();
      if (!next) return;
      past.push(strokes);
      swap(next);
    },
    clear() {
      if (!strokes.length) return;
      change([]);
      needInk = 'all';
      ask();
    },
    zoomBy(factor) { glide = null; setView(zoomAt(view, box.w / 2, box.h / 2, limit(view.s * factor))); },
    fit() { if (paper) { glide = null; setView(zoomAt(view, box.w / 2, box.h / 3, fitScale(paper, box))); } },
    destroy() {
      off.abort();
      watch.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stopJob();
      for (const s of sheets) { drop(s.whole); drop(s.part); }
      paper = null;
      root.replaceChildren();
    },
  };
}
