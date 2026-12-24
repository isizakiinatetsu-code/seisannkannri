import { apart, boxOfPoints, to, type Box, type Frame, type Move } from './frame.ts';
import { pencilShape, runsOf, type LineStroke, type PhotoStroke, type ShapeStroke, type StampStroke, type Stroke, type TextStroke } from './ink.ts';
import { boundsOf, frameOf, layerOf, type Layer } from './inkItem.ts';
import { photoOf } from './inkPhoto.ts';
import { outlineOf } from './inkShape.ts';
import { FINE, fontOf, LINE, padOf } from './inkText.ts';

// 書き込みをキャンバスに描く。画面・PDF・印刷のどれもここを通るので、見た目は必ず同じになる。
// 3つの段に分けて描く。紙と同じ段（写真・付箋・白地の文字）、マーカーの段（文字が透ける）、ペンの段。

type Ctx = CanvasRenderingContext2D;
/** 引っぱっている途中の物。形は作り直さず、ずらして描く */
export interface Shift { of: ReadonlySet<Stroke>; move: Move }

interface Made { box: Box; lines: { path: Path2D; w: number }[]; area?: Path2D }
const made = new WeakMap<Stroke, Made>();

function make(s: LineStroke | ShapeStroke): Made {
  const box = boundsOf(s);
  if (s.t === 'g') {
    const path = new Path2D();
    for (const line of outlineOf(s)) line.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
    return { box, lines: [{ path, w: s.w }] };
  }
  if (s.k === 'pencil') return { box, lines: [], area: new Path2D(pencilShape(s)) };
  return { box, lines: runsOf(s).map((r) => ({ path: new Path2D(r.d), w: r.w })) };
}
function madeOf(s: LineStroke | ShapeStroke): Made {
  let have = made.get(s);
  if (!have) made.set(s, (have = make(s)));
  return have;
}

function paintLine(ctx: Ctx, s: LineStroke | ShapeStroke, keep: boolean): void {
  const { lines, area } = keep ? madeOf(s) : make(s);
  ctx.globalCompositeOperation = s.t === 'e' ? 'destination-out' : 'source-over';
  if (area) {
    ctx.fillStyle = grain(ctx, s.c);
    ctx.fill(area);
  } else {
    ctx.strokeStyle = s.c;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const l of lines) { ctx.lineWidth = l.w; ctx.stroke(l.path); }
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** 1つ描く。書いている途中のものは形が変わり続けるので keep=false で渡す */
export function paintOne(ctx: Ctx, s: Stroke, keep = true): void {
  if (s.t === 'p' || s.t === 'e' || s.t === 'g') paintLine(ctx, s, keep);
  else if (s.t === 't') drawText(ctx, s);
  else if (s.t === 'i') drawPhoto(ctx, s);
  else if (s.t === 's') drawStamp(ctx, s);
}

/** 1つの段を、順に描く。area を渡すと、その範囲にかかるものだけ描く */
export function paintLayer(ctx: Ctx, strokes: readonly Stroke[], layer: Layer, area?: Box, shift?: Shift): void {
  let any = false; // まだ何も描いていなければ、消すものも無い
  for (const s of strokes) {
    const over = layer !== 'base' && layerOf(s) === 'base'; // 写真や付箋は、先に書いた線を隠す
    if (over || s.t === 'e' ? !any || layer === 'base' : layerOf(s) !== layer) continue;
    const m = shift?.of.has(s) ? shift.move : null;
    if (area) {
      let box = s.t === 'p' || s.t === 'e' || s.t === 'g' ? madeOf(s).box : boundsOf(s);
      if (m) box = boxOfPoints([[0, 1], [2, 1], [2, 3], [0, 3]].map(([x, y]) => to(m, { x: box[x], y: box[y] })));
      if (apart(box, area)) continue;
    }
    if (m) { ctx.save(); ctx.transform(m.a, m.b, -m.b, m.a, m.x, m.y); }
    const f = over && frameOf(s);
    if (f) within(ctx, f, (w, h) => { ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000000'; ctx.fillRect(-w / 2, -h / 2, w, h); });
    else paintOne(ctx, s);
    if (m) ctx.restore();
    any = true;
  }
}

/** 物の枠の中を、中心を0・傾きなしにして描く */
function within(ctx: Ctx, f: Frame, draw: (w: number, h: number) => void): void {
  ctx.save();
  ctx.translate(f[0], f[1]);
  ctx.rotate(((f[4] ?? 0) * Math.PI) / 180);
  draw(f[2], f[3]);
  ctx.restore();
}

function drawText(ctx: Ctx, s: TextStroke): void {
  within(ctx, s.f, (w, h) => {
    if (s.n) { ctx.fillStyle = 'rgba(15,23,42,0.18)'; ctx.fillRect(-w / 2 + 1.5, -h / 2 + 2.5, w, h); } // 貼った紙の影
    if (s.bg) { ctx.fillStyle = s.bg; ctx.fillRect(-w / 2, -h / 2, w, h); }
    const pad = padOf(s), z = s.z * FINE;
    ctx.scale(1 / FINE, 1 / FINE);
    ctx.font = fontOf(z, s.b);
    ctx.fillStyle = s.c;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('国');
    const x = (pad - w / 2) * FINE, y = (pad - h / 2) * FINE + (z * LINE - up - down) / 2 + up;
    s.r.forEach((row, i) => { if (row) ctx.fillText(row, x, y + i * z * LINE, (w - pad * 2) * FINE); }); // 書体が違って幅が余れば、枠に収める
  });
}

function drawPhoto(ctx: Ctx, s: PhotoStroke): void {
  const image = photoOf(s.src);
  within(ctx, s.f, (w, h) => {
    ctx.imageSmoothingQuality = 'high';
    if (typeof image !== 'string') { ctx.drawImage(image, -w / 2, -h / 2, w, h); return; }
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = '#64748b';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(image === 'wait' ? '写真を読み込み中…' : '写真を開けませんでした', 0, 0, w * 0.9);
  });
}

// ---- 鉛筆のざらつき ----
const TILE = 128;
const grains = new Map<string, CanvasPattern | string>();

/** 紙の目のような濃淡のある塗り。紙に対して固定なので、拡大しても印刷しても同じ模様になる */
function grain(ctx: Ctx, color: string): CanvasPattern | string {
  const made = grains.get(color);
  if (made) return made;
  const tile = document.createElement('canvas');
  tile.width = tile.height = TILE;
  const c = tile.getContext('2d');
  if (!c) return color;
  const image = c.createImageData(TILE, TILE);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  let seed = 20261224;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rough = Array.from({ length: (TILE / 4) ** 2 }, random); // 4画素ごとの大きなむら
  for (let i = 0; i < TILE * TILE; i++) {
    const x = i % TILE, y = (i / TILE) | 0;
    const tooth = 0.7 * random() + 0.3 * rough[((y >> 2) * TILE) / 4 + (x >> 2)];
    image.data.set([r, g, b, 255 * (tooth < 0.3 ? 0.42 : 0.66 + 0.34 * tooth)], i * 4);
  }
  c.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern?.setTransform(new DOMMatrix([0.5, 0, 0, 0.5, 0, 0]));
  if (grains.size > 24) grains.clear();
  grains.set(color, pattern ?? color);
  return pattern ?? color;
}

/** 石﨑の電子印（赤い丸＋縦書き「石」「﨑」） */
function drawStamp(ctx: Ctx, { x, y, k = 1, a = 0 }: StampStroke): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((a * Math.PI) / 180 - 0.21);
  ctx.scale(k, k);
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#c0392b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 19px "Yu Mincho", "Hiragino Mincho ProN", serif';
  ctx.fillText('石', 0, -10);
  ctx.fillText('﨑', 0, 12);
  ctx.restore();
}
