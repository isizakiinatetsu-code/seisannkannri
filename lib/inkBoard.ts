import { boxOfPoints, cornersOf, holds, join, moveFrame, outOf, slide, type Box, type Frame, type P } from './frame.ts';
import { startTrace, type InkPoint, type LineStroke, type PenKind, type ShapeKind, type ShapeStroke, type Stroke, type TextStroke, type Trace } from './ink.ts';
import { bake, eraseAll } from './inkErase.ts';
import { caught, hits, layerOf, moved, pickAt, reordered, riders } from './inkItem.ts';
import { paintLayer, paintOne, type Shift } from './inkPaint.ts';
import { watchPhotos, type Photo } from './inkPhoto.ts';
import { createRuler } from './inkRuler.ts';
import { frameFor, gripsFor, pull, type Grip, type Pull } from './inkSelect.ts';
import { asLines, guess, isLine, spanned } from './inkShape.ts';
import { lay, LINE, openText, type TextInput } from './inkText.ts';
import type { Paper } from './paper.ts';
import { createTiles } from './paperTiles.ts';
import { clampView, edgeOf, fitScale, fitView, middleOf, pageAt, zoomAt, type Room, type View } from './paperView.ts';

// 書き込みの面。紙の上に、マーカー・ペン・書いている途中の線を別々のキャンバスで重ねる。
// - 書いている間に描き直すのは「途中の線」だけ。書き込みがどれだけ増えても、線の付いてくる速さは変わらない。
// - キャンバスは画面と同じ大きさで、拡大するたびに線から描き直すので、拡大してもぼやけない。
// - ペン（Apple Pencil など）とマウスで書く。指は移動・拡大（指でも書く設定もできる）。手のひらは無視する。

export type Tool =
  | { t: 'pen'; k: PenKind; c: string; w: number }
  | { t: 'erase'; w: number; whole: boolean }
  | { t: 'lasso' }
  | { t: 'shape'; k: ShapeKind; c: string; w: number }
  | { t: 'text'; c: string; z: number; b?: 1; bg?: string }
  | { t: 'note'; bg: string; z: number }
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

/** 選んでいる物（入力中の文字も含む） */
export interface Picked {
  items: readonly Stroke[];
  /** 画面での範囲 [左, 上, 右, 下] と、画面の大きさ */
  at: Box;
  room: Room;
  /** 引っぱっている・画面を動かしている途中 */
  busy: boolean;
  typing: boolean;
}

export interface BoardEvents {
  onState(state: BoardState): void;
  /** 1つ書き終えた・置いた */
  onStroke(stroke: Stroke): void;
  onPick(picked: Picked | null): void;
  /** 書き込みの一覧が変わった（自動保存のきっかけ。ノートで使う） */
  onInk?(): void;
}

export interface InkBoard {
  setTool(tool: Tool): void;
  /** 指でも書くか */
  setFinger(on: boolean): void;
  setRuler(on: boolean): void;
  /** 紙と書き込みを入れ替える。changed は、まだ保存していない内容のとき。page はそのページを上に出す */
  load(paper: Paper, strokes: Stroke[], changed?: boolean, page?: number): void;
  /** サーバーの今の形に合わせる（lib/note.ts の align の結果を渡す）。書いている最中は入れ替えない（busy を見てから呼ぶ） */
  swap(paper: Paper, again: (list: Stroke[]) => Stroke[], opts?: { from?: number[]; page?: number }): void;
  /** いまの書き込み（入力中の文字は、ここで確定する） */
  strokes(): Stroke[];
  /** いまの書き込み（入力中の文字も含むが、入力は終えない）。自動保存で読むため */
  peek(): Stroke[];
  /** いま書いている・動かしている最中か（その間は swap しない） */
  busy(): boolean;
  /** ページ i を上に出す */
  goPage(i: number): void;
  /** 保存していない書き込みがあるか（入力中の文字も含む） */
  dirty(): boolean;
  /** ここまで保存できた */
  saved(strokes: Stroke[]): void;
  undo(): void;
  redo(): void;
  clear(): void;
  zoomBy(factor: number): void;
  fit(): void;
  /** 写真を、見えている所の真ん中に置く */
  addPhotos(photos: Photo[]): void;
  /** 選んだ物の色・大きさなどを替える。同じ key で続けて替えた分は、1回の「戻す」で戻る */
  restyle(make: (s: Stroke) => Stroke, key?: string): void;
  /** 選んだ物の複製・削除・重なりの順・文字の書き直し */
  copy(): void;
  remove(): void;
  order(front: boolean): void;
  edit(): void;
  /** 入力を終える。入力中でなければ、選ぶのをやめる */
  unpick(): void;
  destroy(): void;
}

/** 書いている（消している）途中 */
interface Now {
  id: number;
  touch: boolean;
  before: Stroke[];
  from: P;
  last: P;
  pressure: number;
  line?: LineStroke;
  trace?: Trace;
  ahead: InkPoint[];                          // ペン先の少し先（端末の予測）。保存はしない
  rub?: { r: number; whole: boolean };
  edge?: ((q: P) => P) | null;                // 定規の縁に沿わせる（画面の位置）
  still?: P;                                  // ペンが止まっている所（画面の位置）
  tidy?: { k: ShapeKind; f: Frame };          // 書いて止めて、整えた形
}
/** 書く以外の、押してから離すまでの動き（囲む・図形を引く・選んだ物を引っぱる） */
interface Way {
  go?(at: P, even: boolean): void;            // 動いたとき。even は Shift
  end?(): void;                               // 動かしてから離したとき
  paint?(ctx: CanvasRenderingContext2D): void;
}
interface Act extends Way { id: number; touch: boolean; from: P; x: number; y: number; moved: boolean }
/** まだ決まっていない見え方（引っぱっている途中・入力中） */
interface Trial { list: Stroke[]; shift?: Shift; frame?: Frame }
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

const HISTORY = 200;                          // 戻せる回数
const [MIN_ZOOM, MAX_ZOOM] = [0.5, 8];
const PALM = 45;                              // これより大きく触れているものは手のひら
const STILL = 500;                            // 書いて止めてから、形を整えるまで（ミリ秒）
const BLUE = '#2563eb';
/** 枠の線を出すと、図形そのものの線と重なって色が見えなくなる形 */
const BARE: ReadonlySet<ShapeKind> = new Set(['line', 'arrow', 'both', 'rect', 'round']);
const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 物を選んで動かせる道具 */
const handles = (t: Tool['t']) => t === 'lasso' || t === 'shape' || t === 'text' || t === 'note';
/** 「指で書く」のとき、指でなぞって使う道具（ほかの道具では、指でなぞると紙が動く） */
const strokesWith = (t: Tool['t']) => t === 'pen' || t === 'erase' || t === 'lasso' || t === 'shape';
/** 文字の中身（折り返しと枠は、中身と幅から決まるので比べない） */
const wordsOf = (s: TextStroke) => JSON.stringify([s.s, s.c, s.z, s.b, s.bg]);

/** side は、紙の左に浮かぶ帯に隠れる幅（画面の大きさが変わるたびに聞く） */
export function createInkBoard(root: HTMLElement, events: BoardEvents, side = () => 0, deepUndo = true): InkBoard {
  // ---- 重ねるキャンバス ----
  const stage = document.createElement('div');
  stage.style.cssText = 'position:absolute;inset:0;touch-action:none;isolation:isolate';
  root.style.isolation = 'isolate';
  root.append(stage);
  const layer = (parent: HTMLElement): CanvasRenderingContext2D => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
    parent.append(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('この端末では書き込み画面を表示できませんでした');
    return ctx;
  };
  const paperCtx = layer(stage);
  // マーカーは紙と掛け合わせて、下の文字が透けて見えるようにする
  const tint = document.createElement('div');
  tint.style.cssText = 'position:absolute;inset:0;mix-blend-mode:multiply;pointer-events:none';
  stage.append(tint);
  const markerCtx = layer(tint), inkCtx = layer(stage), liveCtx = layer(stage);

  // ---- 状態 ----
  let paper: Paper | null = null;
  let strokes: Stroke[] = [], savedAs: Stroke[] | null = strokes, baked: Stroke[] | null = null;
  let past: Stroke[][] = [], future: Stroke[][] = [], lastKey = '';
  let tool: Tool = { t: 'hand' }, finger = false;
  let view: View = { s: 1, x: 0, y: 0 }, box = { w: 0, h: 0, side: 0 }, ratio = 1, origin: P = { x: 0, y: 0 };
  let now: Now | null = null, act: Act | null = null, drag: { id: number; x: number; y: number; view: View } | null = null;
  let gesture: Gesture | null = null, glide: { vx: number; vy: number; t: number } | null = null;
  let picked: Stroke[] = [], riding: Stroke[] = []; // 選んだ物と、その付箋・写真の上に書いてあって一緒に動く物
  let trial: Trial | null = null;
  let typing: { input: TextInput; old: TextStroke | null } | null = null;
  let ring: P | null = null;                  // 消しゴム・マーカーの大きさを示す丸（画面の位置）
  let penUp = -Infinity;                      // 最後にペンを離した時刻
  let timer = 0, stillTimer = 0;
  const touching = new Set<number>(), palms = new Set<number>(), late = new Set<number>();
  let contacts = 0, later: (() => void) | null = null;

  const tiles = createTiles(() => ({ view, box, ratio }), () => !!now, () => { needPaper = true; ask(); });
  const ruler = createRuler(root, (e) => down(e), () => (!!now && !now.touch) || performance.now() - penUp < 400);

  /** 入力中の文字も入れた書き込み（何も変わっていなければ strokes のまま） */
  function typed(): Stroke[] {
    if (!typing) return strokes;
    const { old, input } = typing, s = input.now(), keep = !!s.n || s.s.trim() !== '';
    if (old ? keep && wordsOf(old) === wordsOf(s) : !keep) return strokes;
    return old ? strokes.flatMap((x) => (x !== old ? [x] : keep ? [s] : [])) : [...strokes, s];
  }

  let told: BoardState | null = null, lastInk: Stroke[] | null = null;
  function report() {
    const list = typed();
    if (list !== lastInk) { lastInk = list; events.onInk?.(); } // 書き込みが変わったら知らせる（自動保存）
    const next: BoardState = {
      undo: deepUndo ? past.length > 0 || list.length > 0 : past.length > 0,
      redo: future.length > 0,
      dirty: list !== savedAs,
      empty: list.length === 0,
      zoom: paper && box.w ? Math.round((view.s / fitScale(paper, box)) * 100) : 100,
      page: paper ? pageAt(paper, view, box) + 1 : 1,
      pages: paper ? paper.pages.length : 1,
    };
    if (told && (Object.keys(next) as (keyof BoardState)[]).every((k) => next[k] === told![k])) return;
    told = next;
    events.onState(next);
  }

  /** 選んでいる物を画面側に知らせる。動いている間は、始まりと終わりだけ */
  let toldPick: Picked | null = null;
  function tell() {
    const items = typing ? [typing.input.now()] : picked;
    if (!items.length) {
      if (toldPick) { toldPick = null; events.onPick(null); }
      return;
    }
    const busy = !!timer || !!glide || !!drag || !!act?.moved || !!gesture?.moved;
    if (busy && toldPick?.busy && items === toldPick.items) return;
    const f = typing ? items.map((s) => (s as TextStroke).f)[0] : frameFor(picked, gap(6));
    const at = boxOfPoints(cornersOf(f).map((p) => ({ x: p.x * view.s + view.x, y: p.y * view.s + view.y })));
    toldPick = { items, at, room: { ...box }, busy, typing: !!typing };
    events.onPick(toldPick);
  }

  // ---- 描く（1コマに1回だけ） ----
  let frame = 0, needPaper = false, needLive = false, needInk: Box | 'all' | null = null;
  const ask = () => { if (!frame) frame = requestAnimationFrame(paint); };
  const redraw = () => { needPaper = needLive = true; needInk = 'all'; ask(); };
  const wipe = (ctx: CanvasRenderingContext2D) => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); };
  const place = (ctx: CanvasRenderingContext2D) => { const k = view.s * ratio; ctx.setTransform(k, 0, 0, k, view.x * ratio, view.y * ratio); };
  const seen = (): Box => [-view.x / view.s, -view.y / view.s, (box.w - view.x) / view.s, (box.h - view.y) / view.s];
  /** 画面の長さを、紙の長さにする */
  const gap = (px: number) => px / view.s;

  function paint(time = performance.now()) {
    frame = 0;
    if (glide) slideOn(time);
    if (needPaper) {
      needPaper = false;
      wipe(paperCtx);
      tiles.paint(paperCtx);
      place(paperCtx);
      paintLayer(paperCtx, trial?.list ?? strokes, 'base', seen(), trial?.shift);
    }
    if (needInk) { const area = needInk; needInk = null; paintInk(area); }
    if (needLive) { needLive = false; paintLive(); }
  }

  function paintInk(area: Box | 'all') {
    const list = trial?.list ?? strokes;
    for (const [ctx, name] of [[markerCtx, 'marker'], [inkCtx, 'ink']] as const) {
      if (area === 'all') {
        wipe(ctx);
        place(ctx);
        paintLayer(ctx, list, name, seen(), trial?.shift);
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
      paintLayer(ctx, list, name, [(x0 - ox) / k, (y0 - oy) / k, (x1 - ox) / k, (y1 - oy) / k]);
      ctx.restore();
    }
  }

  function paintLive() {
    const ctx = liveCtx;
    wipe(ctx);
    if (now?.line && now.trace) {
      place(ctx);
      const line = { ...now.line, pts: now.ahead.length ? [...now.trace.pts, ...now.ahead] : now.trace.pts };
      for (const s of now.tidy ? tidied(line, now.tidy) : [line]) paintOne(ctx, s, false);
    } else if (act?.paint) {
      place(ctx);
      act.paint(ctx);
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
    if (picked.length) paintPicked(ctx);
  }

  /** 選んだ物の枠と、つまみ */
  function paintPicked(ctx: CanvasRenderingContext2D) {
    const f = trial?.frame ?? frameFor(picked, gap(6)), at = (p: P): [number, number] => [p.x * view.s + view.x, p.y * view.s + view.y];
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 1.5;
    const only = picked.length === 1 ? picked[0] : null;
    if (only?.t !== 'g' || !BARE.has(only.k)) {
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (const p of cornersOf(f)) ctx.lineTo(...at(p));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (act?.moved) {
      if (trial?.shift && f[4]) angleNote(ctx, f);
      return;
    }
    for (const { g, at: p } of grips()) {
      const [x, y] = at(p);
      if (g === 'turn') { // 枠の上へ伸ばした棒の先
        ctx.beginPath();
        ctx.moveTo(...at(outOf(f, 0, -f[3] / 2)));
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      ctx.beginPath();
      if (g === 'side') ctx.roundRect(x - 4, y - 9, 8, 18, 4);
      else ctx.arc(x, y, g === 'turn' ? 8 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = g === 'turn' ? BLUE : '#ffffff';
      ctx.fill();
      ctx.stroke();
      if (g === 'turn') { // 回す矢印
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, 3.6, -2.4, 1.9);
        ctx.stroke();
        ctx.strokeStyle = BLUE;
      }
    }
  }
  /** 傾けている途中の角度 */
  function angleNote(ctx: CanvasRenderingContext2D, f: Frame) {
    const x = f[0] * view.s + view.x, y = f[1] * view.s + view.y, text = `${Math.round(-(f[4] ?? 0) * 10) / 10}°`;
    ctx.font = '600 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(31,41,55,0.85)';
    ctx.beginPath();
    ctx.roundRect(x - 28, y - 13, 56, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, x, y + 1);
  }

  // ---- 拡大・移動 ----
  function settle() {
    timer = 0;
    tiles.settle();
    tell();
  }
  function setView(v: View) {
    if (!paper || !box.w) return;
    const c = clampView(v, paper, box);
    view = { s: c.s, x: Math.round(c.x * ratio) / ratio, y: Math.round(c.y * ratio) / ratio };
    redraw();
    clearTimeout(timer);
    timer = window.setTimeout(settle, 120);
    typing?.input.place(view);
    ruler.scale(paper.real ? (view.s * paper.w) / paper.mm[pageAt(paper, view, box)].w : 0);
    report();
    tell();
  }
  /** 最初の大きさに戻す。画面の高さ py にある所は動かさない */
  const refit = (py: number) => { if (paper) setView({ ...zoomAt(view, 0, py, fitScale(paper, box)), x: Infinity }); };
  const limit = (s: number) => { const fit = paper ? fitScale(paper, box) : 1; return between(s, fit * MIN_ZOOM, fit * MAX_ZOOM); };
  /** ページ i を、上の余白を少しあけて出す */
  const toPage = (i: number) => { if (paper && box.w) setView({ s: view.s, x: view.x, y: -paper.pages[Math.round(between(i, 0, paper.pages.length - 1))].y * view.s + edgeOf(box) }); };
  const busyNow = () => !!now || !!act || !!typing || !!drag || !!gesture;

  function slideOn(time: number) {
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
    box = { w, h, side: side() };
    ratio = r;
    for (const ctx of [paperCtx, markerCtx, inkCtx, liveCtx]) { ctx.canvas.width = Math.round(w * r); ctx.canvas.height = Math.round(h * r); }
    if (!paper) return;
    if (!zoom) setView(fitView(paper, box));
    else if (w === old.w) setView(kept);
    else {
      // 画面の向きを変えたときなど。見ていた所の左右中央と上端をそのままにする
      const s = zoom * fitScale(paper, box);
      setView({ s, x: middleOf(box) - ((middleOf(old) - kept.x) / kept.s) * s, y: (kept.y / kept.s) * s });
    }
    cancelAnimationFrame(frame);
    paint();
  }

  const locate = () => { const r = root.getBoundingClientRect(); origin = { x: r.left, y: r.top }; };
  const toPaper = (x: number, y: number): P => ({ x: (x - view.x) / view.s, y: (y - view.y) / view.s });
  const here = (e: { clientX: number; clientY: number }): P => toPaper(e.clientX - origin.x, e.clientY - origin.y);

  /** 書き込みを新しい並びにする（1回の「戻す」で戻る） */
  function change(next: Stroke[], before = strokes, key = '') {
    if (!key || key !== lastKey) {
      past.push(before);
      if (past.length > HISTORY) past.shift();
    }
    lastKey = key;
    future = [];
    strokes = next;
    report();
  }

  // ---- 書く・消す ----
  /** ペン先の位置。定規の縁に沿わせているときは、縁の上 */
  const tip = (e: PointerEvent): P => {
    if (!now?.edge) return here(e);
    const p = now.edge({ x: e.clientX - origin.x, y: e.clientY - origin.y });
    return toPaper(p.x, p.y);
  };

  function begin(e: PointerEvent, touch: boolean) {
    const pen = e.pointerType === 'pen', tail = pen && (e.buttons & 32) !== 0, from = here(e); // 32 = ペンのお尻の消しゴム
    now = { id: e.pointerId, touch, before: strokes, from, last: from, pressure: pen ? e.pressure : 0.5, ahead: [] };
    if (tool.t === 'erase' || tail) {
      now.rub = tool.t === 'erase' ? { r: tool.w / 2, whole: tool.whole } : { r: 12, whole: false };
      rub(from);
    } else if (tool.t === 'pen') {
      now.edge = ruler.edge({ x: e.clientX - origin.x, y: e.clientY - origin.y }, (tool.w / 2) * view.s);
      now.from = now.last = tip(e);
      now.line = { t: 'p', k: tool.k, c: tool.c, w: tool.w, pts: [] };
      now.trace = startTrace(tool.k, view.s);
      now.trace.add(now.last.x, now.last.y, now.pressure);
      if (e.pointerType === 'mouse' && e.shiftKey) now.tidy = { k: 'line', f: spanned('line', from, from, false) };
      watchStill(e);
    }
    needLive = true;
    ask();
  }

  function rub(till: P) {
    if (!now?.rub) return;
    const r = eraseAll(strokes, now.last, till, now.rub.r, now.rub.whole);
    now.last = till;
    if (!r) return;
    strokes = r.strokes;
    needInk = needInk === 'all' ? 'all' : needInk ? join(needInk, r.box) : r.box;
    ask();
  }

  function follow(e: PointerEvent) {
    if (!now) return;
    // 画面の更新より細かい動きも拾う（https で開いているときだけ届く）
    const list = e.getCoalescedEvents?.() ?? [];
    for (const p of list.length ? list : [e]) {
      const at = tip(p);
      if (now.rub) { rub(at); continue; }
      if (e.pointerType === 'pen') now.pressure = p.pressure;
      if (!now.tidy) now.trace?.add(at.x, at.y, now.pressure);
      now.last = at;
    }
    if (now.tidy) { // 整えたあとは、直線なら終わりの位置だけを動かせる
      if (isLine(now.tidy.k)) now.tidy.f = spanned(now.tidy.k, now.from, now.last, false);
    } else if (now.trace && e.pointerType !== 'mouse') {
      const f = now.trace.pts[now.trace.pts.length - 1][2] ?? 1, from = now.last;
      now.ahead = (e.getPredictedEvents?.() ?? []).slice(0, 2).map(tip)
        .filter((p) => Math.hypot(p.x - from.x, p.y - from.y) * view.s < 24).map((p): InkPoint => [p.x, p.y, f]);
    }
    watchStill(e);
    needLive = true;
    ask();
  }

  /** 線の終わりでペンを止めたら、まっすぐな線・丸・四角に整える */
  function watchStill(e: PointerEvent) {
    if (!now?.line || now.edge || now.tidy) return;
    if (now.still && Math.hypot(e.clientX - now.still.x, e.clientY - now.still.y) < 4) return;
    now.still = { x: e.clientX, y: e.clientY };
    clearTimeout(stillTimer);
    stillTimer = window.setTimeout(() => {
      if (!now?.trace || now.tidy) return;
      now.tidy = guess(now.trace.pts, gap(48)) ?? undefined;
      if (!now.tidy) return;
      now.ahead = [];
      needLive = true;
      ask();
    }, STILL);
  }
  /** 整えた形を、書いていたペンの線にする。ボールペンなら図形にして、あとから形を直せるようにする */
  const tidied = (line: LineStroke, { k, f }: { k: ShapeKind; f: Frame }): Stroke[] => {
    const s: ShapeStroke = { t: 'g', k, c: line.c, w: line.w, f };
    return line.k === 'ball' ? [s] : asLines(s, line.k);
  };

  function rest() {
    clearTimeout(stillTimer);
    tiles.resume();
  }

  function finish(e?: PointerEvent) {
    const done = now;
    if (!done) return;
    if (e && done.trace && !done.tidy && e.type === 'pointerup') { const p = tip(e); done.trace.add(p.x, p.y, done.pressure); }
    now = null;
    if (!done.touch) penUp = performance.now();
    if (done.rub) {
      if (strokes !== done.before) change(strokes, done.before);
    } else if (done.line && done.trace && !(done.tidy && done.tidy.f[2] < gap(3))) {
      done.trace.finish();
      const line: LineStroke = { ...done.line, pts: done.trace.pts }, made = done.tidy ? tidied(line, done.tidy) : [line];
      change([...strokes, ...made]);
      for (const s of made) {
        const ctx = layerOf(s) === 'marker' ? markerCtx : inkCtx;
        place(ctx);
        paintOne(ctx, s);
      }
      paintLive();
      events.onStroke(made[0]);
    }
    needLive = true;
    ask();
    rest();
  }

  /** やりかけを無かったことにする（指で始めたところに2本目の指が来た、など） */
  function abandon() {
    if (now) strokes = now.before;
    if (!now && !act) return;
    now = act = trial = null;
    redraw();
    rest();
  }

  function stamp(at: P) {
    const mark: Stroke = { t: 's', x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10 };
    change([...strokes, mark]);
    redraw();
    events.onStroke(mark);
  }

  // ---- 物を選ぶ・動かす ----
  /** 選び直す。付箋や写真の上に書いた物は、一緒に動かすために控えておく */
  function pick(items: Stroke[]) {
    if (!items.length && !picked.length) return;
    picked = items;
    riding = riders(strokes, items);
    lastKey = '';
    needLive = true;
    ask();
    tell();
  }
  /** 以前の版の「塗って消した跡」が残っていたら、物を選ぶ前に本当に切っておく（切り口のほかは、見た目は変わらない） */
  function bakeOld() {
    if (strokes === baked) return;
    const next = bake(strokes);
    baked = next;
    if (next === strokes) return;
    if (savedAs === strokes) savedAs = next;
    strokes = next;
    redraw();
  }
  const grips = () => gripsFor(picked, frameFor(picked, gap(6)), gap(30), gap(20));
  /** p にある、選んだ物のつまみか本体。reach は画面の長さ */
  function grabbed(p: P, reach: number): Grip | 'body' | null {
    if (!picked.length || typing) return null;
    const f = frameFor(picked, gap(6)), small = f[3] ? Math.min(f[2], f[3]) : f[2];
    const near = grips().map(({ g, at }) => ({ g, d: Math.hypot(at.x - p.x, at.y - p.y) })).sort((a, b) => a.d - b.d)[0];
    // 小さな物でも、真ん中のあたりをつかめば動かせるように、中ではつまみの届く範囲を狭める
    const room = holds(f, p, f[3] ? 0 : gap(reach / 2)) ? Math.min(gap(reach), small / 3) : gap(reach);
    if (near && near.d < room) return near.g;
    // 図形を続けて描くときは、囲んだ中からも描き始められるように、線の上だけを本体とみなす
    const on = tool.t === 'shape' ? picked.some((s) => hits(s, p, gap(reach / 2))) : holds(f, p, gap(reach / 2));
    return on ? 'body' : null;
  }

  /** 選んだ物を新しい形に入れ替える */
  function replace(fresh: Map<Stroke, Stroke>, key?: string) {
    change(strokes.map((s) => fresh.get(s) ?? s), strokes, key);
    picked = picked.map((s) => fresh.get(s) ?? s);
    riding = riding.map((s) => fresh.get(s) ?? s);
    redraw();
    tell();
  }
  /** 新しい物を、いちばん上に置く */
  function add(items: Stroke[], choose: boolean) {
    change([...strokes, ...items]);
    redraw();
    pick(choose ? items : []);
    events.onStroke(items[0]);
  }

  function pulling(g: Grip | 'body', from: P): Way {
    const f = frameFor(picked, gap(6)), of = new Set([...picked, ...riding]), only = picked[0];
    let last: Pull = {};
    return {
      go(at, even) {
        last = pull(picked, f, g, from, at, even);
        if (last.move) {
          if (g === 'body' && paper) last.move = slide(between(f[0] + last.move.x, 0, paper.w) - f[0], between(f[1] + last.move.y, 0, paper.h) - f[1]); // 紙の外へ出して見失わないように
          trial = { list: strokes, shift: { of, move: last.move }, frame: moveFrame(f, last.move) };
        } else if (last.swap) {
          const s = last.swap.t === 't' ? lay(last.swap, roomFor(last.swap.f)) : last.swap;
          last = { swap: s };
          trial = { list: strokes.map((x) => (x === only ? s : x)), frame: frameFor([s], 0) };
        }
        redraw();
      },
      end() {
        const { move, swap } = last;
        if (move) replace(new Map([...of].map((s) => [s, moved(s, move)])));
        else if (swap) replace(new Map([[only, swap]]));
      },
    };
  }

  function looping(from: P): Way {
    const loop = [from];
    return {
      go(at) { if (loop.length === 1) pick([]); loop.push(at); needLive = true; ask(); },
      end() { pick(caught(strokes, loop)); },
      paint(ctx) {
        ctx.strokeStyle = BLUE;
        ctx.fillStyle = 'rgba(37,99,235,0.07)';
        ctx.lineWidth = gap(1.6);
        ctx.lineJoin = 'round';
        ctx.setLineDash([gap(6), gap(4)]);
        ctx.beginPath();
        for (const p of loop) ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.fill();
        ctx.setLineDash([]);
      },
    };
  }

  function drawing(t: Tool & { t: 'shape' }, from: P): Way {
    let s: ShapeStroke | null = null;
    return {
      go(at, even) {
        if (!s) pick([]);
        s = { t: 'g', k: t.k, c: t.c, w: t.w, f: spanned(t.k, from, at, even) };
        needLive = true;
        ask();
      },
      // 直線は、終わりから次の線を続けて引けるように、選んだ状態にしない
      end() { if (s && Math.max(s.f[2], s.f[3]) >= gap(6)) add([s], s.k !== 'line'); },
      paint(ctx) { if (s) paintOne(ctx, s, false); },
    };
  }

  /** 道具ごとの、押し始め */
  function press(e: PointerEvent, touch: boolean) {
    const from = here(e), reach = touch ? 24 : e.pointerType === 'pen' ? 16 : 10;
    bakeOld();
    const grip = grabbed(from, reach), word = tool.t === 'text' && !grip ? target(from, reach / 2) : null;
    let way: Way = {};
    if (grip) way = pulling(grip, from);
    else if (word) way = { go(at, even) { pick([word]); Object.assign(act!, pulling('body', from)); act!.go!(at, even); } }; // 選んでいない文字も、そのままつかんで動かせる
    else if (tool.t === 'lasso') way = looping(from);
    else if (tool.t === 'shape') way = drawing(tool, from);
    act = { id: e.pointerId, touch, from, x: e.clientX, y: e.clientY, moved: false, ...way };
  }

  /** いまの道具で選べる物のうち、p にある物 */
  function target(p: P, room: number): Stroke | null {
    const t = tool.t;
    const list = t === 'shape' ? strokes.filter((s) => s.t === 'g') : t === 'text' ? strokes.filter((s) => s.t === 't') : t === 'note' ? strokes.filter((s) => s.t === 't' && s.n) : strokes;
    return pickAt(list, p, gap(room));
  }

  /** 動かさずに離した（押しただけ）。room は押し間違いのゆとり（画面の長さ） */
  function tap(at: P, room: number) {
    if (typing) { closeText(); return; }
    if (tool.t === 'stamp') { stamp(at); return; }
    if (!paper || !handles(tool.t)) return;
    bakeOld();
    const hit = target(at, room);
    if (hit?.t === 't' && (tool.t === 'text' || (picked.length === 1 && picked[0] === hit))) { write(hit, hit); return; }
    if (hit) { pick([hit]); return; }
    if (tool.t === 'text') {
      const { c, z, b, bg } = tool, f: Frame = [between(at.x, 0, paper.w - z * 6), at.y - (z * LINE) / 2, 0, 0];
      write(null, lay({ t: 't', f, c, z, s: '', r: [], ...(b && { b }), ...(bg && { bg }) }, roomFor(f)));
    } else if (picked.length) pick([]);
    else if (tool.t === 'note') {
      const size = Math.min(200, paper.w * 0.4), x = between(at.x, size / 2, paper.w - size / 2);
      add([{ t: 't', n: 1, f: [Math.round(x), Math.round(at.y), size, size], c: '#111111', z: tool.z, bg: tool.bg, s: '', r: [] }], true);
    }
  }

  // ---- 文字の入力 ----
  /** 折り返す幅を決めていない文字が、紙の右端までに使える幅 */
  const roomFor = (f: Frame) => (f[4] ? paper?.w ?? 1000 : Math.max(60, (paper?.w ?? 1000) - (f[0] - f[2] / 2) - 6));

  function write(old: TextStroke | null, s: TextStroke) {
    pick([]);
    typing = { old, input: openText(root, s, roomFor(s.f), view, { input: showTyping, done: closeText }) };
    showTyping();
  }
  /** 入力中の文字は入力欄に出るので、キャンバスには地だけを描く */
  function showTyping() {
    if (!typing) return;
    const { old, input } = typing, bare = { ...input.now(), r: [] };
    trial = { list: old ? strokes.map((s) => (s === old ? bare : s)) : [...strokes, bare] };
    redraw();
    report();
    tell();
    reveal();
  }
  /** 入力欄がキーボードや画面の端に隠れていたら、見える所まで紙を動かす */
  function reveal() {
    if (!typing) return;
    locate();
    const r = typing.input.rect(), vv = window.visualViewport;
    const top = Math.max(origin.y, vv?.offsetTop ?? 0) + 10, bottom = Math.min(origin.y + box.h, vv ? vv.offsetTop + vv.height : Infinity) - 16;
    const dy = r.bottom > bottom ? bottom - r.bottom : r.top < top ? top - r.top : 0;
    if (Math.abs(dy) > 1) setView({ s: view.s, x: view.x, y: view.y + dy });
  }
  function closeText() {
    if (!typing) return;
    const { old, input } = typing, next = typed(), s = input.now();
    input.close();
    typing = trial = null;
    if (next !== strokes) change(next); else report();
    redraw();
    pick(next.includes(s) ? [s] : old && next.includes(old) ? [old] : []);
    tell();
    if (!old && next.includes(s)) events.onStroke(s);
  }

  // ---- ペン・マウス（と、指でも書く設定のときの指） ----
  /** iPadは、指やペンを離した touchend の中でないとキーボードを出せないので、それまで待つ */
  const released = (run: () => void) => { if (contacts > 0) later = run; else run(); };

  function down(e: PointerEvent) {
    if ((now ?? act)?.touch && e.pointerType !== 'touch') abandon(); // 先に触れていた手より、ペンを優先する
    if (!paper || now || act || drag) return;
    locate();
    const mouse = e.pointerType === 'mouse';
    if (e.pointerType === 'touch') {
      if (typing || touching.size > 0 || performance.now() - penUp < 400 || Math.max(e.width, e.height) > PALM * 2) return;
      const writes = finger && strokesWith(tool.t);
      if (!writes && !grabbed(here(e), 24)) return; // 指は紙を動かす。選んだ物の上だけは、つかんで動かせる
      glide = null;
      stage.setPointerCapture(e.pointerId);
      if (handles(tool.t)) press(e, true); else begin(e, true);
      return;
    }
    glide = null;
    if (!mouse) {
      // 先に置いた手のひらで紙や定規が動いていたら、元に戻す
      if (gesture && gesture.ids.length === 1 && performance.now() - gesture.at < 800) setView(gesture.start);
      gesture = null;
      ruler.freeze();
      for (const id of touching) palms.add(id);
    }
    if (typing) { closeText(); return; } // 入力欄の外を押したら、入力を終える
    stage.setPointerCapture(e.pointerId);
    if (tool.t === 'hand' || (mouse && e.button !== 0)) {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view };
      stage.style.cursor = 'grabbing';
    } else if (tool.t === 'stamp') stamp(here(e));
    else if (handles(tool.t) && !(e.buttons & 32)) press(e, false);
    else begin(e, false);
  }

  function move(e: PointerEvent) {
    if (drag?.id === e.pointerId) setView({ s: drag.view.s, x: drag.view.x + e.clientX - drag.x, y: drag.view.y + e.clientY - drag.y });
    else if (now?.id === e.pointerId) follow(e);
    else if (act?.id === e.pointerId) {
      if (!act.moved && Math.hypot(e.clientX - act.x, e.clientY - act.y) < (e.pointerType === 'mouse' ? 3 : 8)) return;
      act.moved = true;
      act.go?.(here(e), e.shiftKey);
      tell();
    }
    if (e.pointerType === 'touch' && !now) return;
    if (!now && !act && !drag) { locate(); if (e.pointerType === 'mouse') showCursor(e); }
    ring = { x: e.clientX - origin.x, y: e.clientY - origin.y };
    if (tool.t === 'erase' || tool.t === 'pen') { needLive = true; ask(); }
  }

  function up(e: PointerEvent) {
    if (drag?.id === e.pointerId) { drag = null; showCursor(); tell(); }
    else if (now?.id === e.pointerId) finish(e);
    else if (act?.id === e.pointerId) {
      const done = act;
      act = trial = null;
      if (!done.touch) penUp = performance.now();
      redraw();
      if (e.type === 'pointerup') {
        if (done.moved) done.end?.();
        else released(() => tap(done.from, done.touch ? 14 : e.pointerType === 'pen' ? 10 : 6));
      }
      tell();
      rest();
    }
    if (e.pointerType !== 'mouse') { ring = null; needLive = true; ask(); }
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (now || act || !paper) return;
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
  const byPen = () => { const held = now ?? act; return !!held && !held.touch; };

  function touchStart(e: TouchEvent) {
    e.preventDefault(); // iPadの「手書き入力」が最初の画を取ってしまうのも防ぐ
    contacts = e.touches.length;
    if (!paper) return;
    locate();
    glide = null;
    for (const t of Array.from(e.changedTouches)) {
      if (kind(t) === 'stylus') continue;
      touching.add(t.identifier);
      if (byPen() || Math.max(t.radiusX || 0, t.radiusY || 0) > PALM) palms.add(t.identifier);
      else if (performance.now() - penUp < 400) late.add(t.identifier);
    }
    if (byPen()) return;
    const f = Array.from(e.touches).filter((t) => kind(t) !== 'stylus' && !palms.has(t.identifier));
    if (f.length >= 2) {
      abandon();
      gesture = grip(f.slice(0, 2));
    } else if (f.length === 1 && !now && !act && !late.has(f[0].identifier)) gesture = grip(f);
  }

  function touchMove(e: TouchEvent) {
    e.preventDefault();
    const g = gesture;
    if (!g || now || act) return;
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
    contacts = e.touches.length;
    for (const t of Array.from(e.changedTouches)) { touching.delete(t.identifier); palms.delete(t.identifier); late.delete(t.identifier); }
    const run = later;
    later = null;
    if (e.type === 'touchend') run?.();
    const g = gesture;
    if (!g) return;
    const left = Array.from(e.touches).filter((t) => g.ids.includes(t.identifier));
    if (left.length === g.ids.length) return;
    if (paper && g.d && g.moved) {
      // 2本指を離したとき、ほぼ最初の大きさなら、ぴったりに合わせる
      if (Math.abs(view.s / fitScale(paper, box) - 1) < 0.05) refit(g.y - origin.y);
    }
    gesture = left.length ? grip(left, true) : null;
    if (gesture || e.type === 'touchcancel') return;
    if (!g.moved) {
      if (g.ids.length === 1) tap(here({ clientX: g.x, clientY: g.y }), 14);
      return;
    }
    tell();
    const [a, b] = [g.trail[0], g.trail[g.trail.length - 1]];
    if (g.ids.length === 1 && a && b.t - a.t > 10 && performance.now() - b.t < 60) {
      glide = { vx: (b.x - a.x) / (b.t - a.t), vy: (b.y - a.y) / (b.t - a.t), t: performance.now() };
      ask();
    }
  }

  // ---- 組み立て ----
  const off = new AbortController(), on = { signal: off.signal }, active = { signal: off.signal, passive: false };
  const CURSOR: Partial<Record<Tool['t'], string>> = { hand: 'grab', text: 'text', lasso: 'default', note: 'copy' };
  const GRIP: Partial<Record<Grip | 'body', string>> = { body: 'move', side: 'ew-resize', turn: 'grab', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };
  function showCursor(e?: PointerEvent) {
    const over = e && handles(tool.t) ? grabbed(here(e), 10) : null;
    stage.style.cursor = over ? GRIP[over] ?? 'move' : CURSOR[tool.t] ?? 'crosshair';
  }
  stage.addEventListener('pointerdown', down, on);
  stage.addEventListener('pointermove', move, on);
  stage.addEventListener('pointerup', up, on);
  stage.addEventListener('pointercancel', up, on);
  stage.addEventListener('pointerleave', () => { if (!now) { ring = null; needLive = true; ask(); } }, on);
  stage.addEventListener('touchstart', touchStart, active);
  stage.addEventListener('touchmove', touchMove, active);
  stage.addEventListener('touchend', touchEnd, active);
  stage.addEventListener('touchcancel', touchEnd, active);
  root.addEventListener('contextmenu', (e) => { if (!typing) e.preventDefault(); }, on);
  root.addEventListener('wheel', wheel, active);
  root.addEventListener('scroll', () => root.scrollTo(0, 0), on); // 入力欄が端に来たとき、ブラウザが中身をずらさないように
  window.visualViewport?.addEventListener('resize', reveal, on);
  const unwatch = watchPhotos(redraw);
  const watch = new ResizeObserver(resize);
  watch.observe(root);
  resize();
  showCursor();

  const swap = (next: Stroke[]) => { strokes = next; lastKey = ''; pick([]); redraw(); report(); };
  return {
    setTool(next) {
      if (off.signal.aborted) return;
      if (now) finish();
      if (act) abandon();
      const same = next.t === tool.t;
      if (!same) closeText();
      tool = next;
      if (!same && next.t !== 'lasso') pick([]); // 置いた写真などは、選んだまま「囲む」に移る
      // マーカーは、書いている途中も文字の下に見えるように重ねる
      (next.t === 'pen' && next.k === 'marker' ? tint : stage).append(liveCtx.canvas);
      if (!drag) showCursor();
      needLive = true;
      ask();
    },
    setFinger(next) { finger = next; },
    setRuler(next) { ruler.show(next); },
    load(next, list, changed = false, page) {
      typing?.input.close();
      now = act = drag = gesture = glide = trial = typing = null;
      picked = [];
      riding = [];
      paper = next;
      tiles.open(next);
      strokes = list;
      savedAs = changed ? null : list;
      past = [];
      future = [];
      lastInk = null;
      if (box.w) { setView(fitView(next, box)); if (page != null) toPage(page); }
      settle();
      report();
    },
    swap(next, again, opts = {}) {
      if (busyNow()) return;
      glide = null;
      typing?.input.close();
      typing = trial = now = act = drag = gesture = null;
      const old = paper, viewed = old && box.w ? pageAt(old, view, box) : 0, oldTop = old?.pages[viewed]?.y ?? 0;
      const base = again(strokes);
      savedAs = savedAs === strokes ? base : savedAs ? again(savedAs) : savedAs;
      past = past.map((l) => again(l));
      future = future.map((l) => again(l));
      strokes = base;
      baked = null;
      picked = [];
      riding = [];
      lastKey = '';
      lastInk = null;
      paper = next;
      tiles.open(next);
      if (box.w) {
        if (opts.page != null) toPage(opts.page);
        else { const j = opts.from ? opts.from.indexOf(viewed) : -1; setView({ s: view.s, x: view.x, y: view.y + (oldTop - (j >= 0 ? next.pages[j].y : oldTop)) * view.s }); }
      }
      settle();
      report();
      tell();
    },
    goPage(i) { glide = null; toPage(i); },
    busy: busyNow,
    peek: () => typed(),
    strokes() { closeText(); return strokes; },
    dirty: () => typed() !== savedAs,
    saved(list) { savedAs = list; report(); },
    undo() {
      if (now || act) return;
      if (typing) { const was = strokes; closeText(); if (strokes === was) return; } // 入力中なら、その入力を取り消す
      // 履歴を使い切ったら、前に保存した線も後ろから1本ずつ戻せる
      const before = past.pop() ?? (deepUndo && strokes.length ? strokes.slice(0, -1) : null);
      if (!before) return;
      future.push(strokes);
      swap(before);
    },
    redo() {
      if (now || act) return;
      closeText();
      const next = future.pop();
      if (!next) return;
      past.push(strokes);
      swap(next);
    },
    clear() {
      closeText();
      pick([]);
      if (!strokes.length) return;
      change([]);
      redraw();
    },
    zoomBy(factor) { glide = null; setView(zoomAt(view, middleOf(box), box.h / 2, limit(view.s * factor))); },
    fit() { glide = null; refit(box.h / 3); },
    addPhotos(photos) {
      if (!paper || !photos.length) return;
      closeText();
      bakeOld();
      const w = Math.min(paper.w * 0.5, gap(box.w * 0.6)), h = gap(box.h * 0.6), at = toPaper(middleOf(box), box.h / 2);
      add(photos.map((p, i): Stroke => {
        const k = Math.min(w / p.w, h / p.h), step = i * gap(28);
        return { t: 'i', f: [Math.round(between(at.x, 0, paper!.w) + step), Math.round(between(at.y, 0, paper!.h) + step), Math.round(p.w * k), Math.round(p.h * k)], src: p.src };
      }), true);
    },
    restyle(make, key) {
      if (typing) { typing.input.set(make(typing.input.now()) as TextStroke); showTyping(); return; }
      const fresh = new Map(picked.map((s) => { const n = make(s); return [s, n !== s && n.t === 't' ? lay(n, roomFor(n.f)) : n]; }));
      if ([...fresh].some(([a, b]) => a !== b)) replace(fresh, key);
    },
    copy() {
      if (!picked.length) return;
      const by = slide(gap(26), gap(26)), all = new Set([...picked, ...riding]), own = new Set(picked);
      const pairs = strokes.filter((s) => all.has(s)).map((s) => ({ s, twin: moved(s, by) }));
      add(pairs.map((p) => p.twin), false);
      pick(pairs.filter((p) => own.has(p.s)).map((p) => p.twin));
    },
    remove() {
      if (!picked.length) return;
      const all = new Set([...picked, ...riding]);
      change(strokes.filter((s) => !all.has(s)));
      pick([]);
      redraw();
    },
    order(front) {
      if (!picked.length) return;
      change(reordered(strokes, [...picked, ...riding], front));
      redraw();
    },
    edit() { const s = picked[0]; if (picked.length === 1 && s.t === 't') write(s, s); },
    unpick() { if (typing) closeText(); else pick([]); },
    destroy() {
      off.abort();
      unwatch();
      watch.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      clearTimeout(stillTimer);
      typing?.input.close();
      ruler.destroy();
      tiles.open(null);
      paper = null;
      root.replaceChildren();
    },
  };
}
