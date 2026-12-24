import { boxOf, pencilShape, runsOf, type LineStroke, type Stroke } from './ink.ts';

// 手書きの線・石﨑印をキャンバスに描く。画面・PDF・印刷のどれもここを通るので、見た目は必ず同じになる。
// 線は2枚に分けて描く。マーカーの紙（下・文字が透ける）と、ペンの紙（上）。

type Ctx = CanvasRenderingContext2D;
export type Layer = 'marker' | 'ink';
/** 論理座標の範囲 [左, 上, 右, 下] */
export type Box = [number, number, number, number];

interface Shape { box: Box; lines: { path: Path2D; w: number }[]; area?: Path2D }
const shapes = new WeakMap<LineStroke, Shape>();

function makeShape(s: LineStroke): Shape {
  if (s.k === 'pencil') return { box: boxOf(s), lines: [], area: new Path2D(pencilShape(s)) };
  return { box: boxOf(s), lines: runsOf(s).map((r) => ({ path: new Path2D(r.d), w: r.w })) };
}
function shapeOf(s: LineStroke): Shape {
  let shape = shapes.get(s);
  if (!shape) shapes.set(s, (shape = makeShape(s)));
  return shape;
}

/** 線を1本描く。書いている途中の線は形が変わるので keep=false で渡す */
export function paintLine(ctx: Ctx, s: LineStroke, keep = true): void {
  const shape = keep ? shapeOf(s) : makeShape(s);
  ctx.globalCompositeOperation = s.t === 'e' ? 'destination-out' : 'source-over';
  if (shape.area) {
    ctx.fillStyle = grain(ctx, s.c);
    ctx.fill(shape.area);
  } else {
    ctx.strokeStyle = s.c;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const l of shape.lines) { ctx.lineWidth = l.w; ctx.stroke(l.path); }
  }
  ctx.globalCompositeOperation = 'source-over';
}

export const layerOf = (s: Stroke): Layer => (s.t === 'p' && s.k === 'marker' ? 'marker' : 'ink');

/** 片方の紙の線を順に描く。消しゴムは両方の紙に効く。area を渡すと、その範囲にかかる線だけ描く */
export function paintLayer(ctx: Ctx, strokes: readonly Stroke[], layer: Layer, area?: Box): void {
  const out = (b: Box) => !!area && (b[2] < area[0] || b[0] > area[2] || b[3] < area[1] || b[1] > area[3]);
  let any = false; // まだ何も描いていなければ、消しゴムは飛ばす
  for (const s of strokes) {
    if (s.t === 's') {
      if (layer === 'ink' && !out([s.x - 32, s.y - 32, s.x + 32, s.y + 32])) { drawStamp(ctx, s.x, s.y); any = true; }
      continue;
    }
    if (s.t === 'e' ? !any : layerOf(s) !== layer) continue;
    if (out(shapeOf(s).box)) continue;
    paintLine(ctx, s);
    any = true;
  }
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
function drawStamp(ctx: Ctx, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.21);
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
