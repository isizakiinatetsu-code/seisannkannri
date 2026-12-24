// 書体のファイルから、図面に描く字の形（三角形の集まり）を作る。大きさは文字の高さ（＝大文字の高さ）を1とする。
import opentype from 'opentype.js';
import { ShapePath, ShapeUtils } from 'three';
import { EM, HALF_MARK } from './cadText.ts';

/** 字の形。adv=送り、x0〜y1=字の端、pts=点(x,y の繰り返し)、idx=三角形の番号、blank=書体に無く「〓」にした */
export interface Letter { adv: number; x0: number; x1: number; y0: number; y1: number; pts: number[]; idx: number[]; blank: boolean }

const TOL = 0.003; // 曲線を直線に分けるときの細かさ（文字の高さが1）
interface Command { type: string; x: number; y: number; x1: number; y1: number; x2: number; y2: number }

export function letterMaker(file: ArrayBuffer): (ch: string) => Letter {
  const font = opentype.parse(file), k = EM / font.unitsPerEm, made = new Map<string, Letter>();

  const draw = (i: number, blank: boolean): Letter => {
    const glyph = font.glyphs.get(i), path = new ShapePath();
    let x = 0, y = 0;
    for (const c of glyph.path.commands as Command[]) {
      const [ex, ey] = [c.x * k, c.y * k];
      if (c.type === 'M') path.moveTo(ex, ey);
      else if (c.type === 'L') path.lineTo(ex, ey);
      else if (c.type === 'Q' || c.type === 'C') {
        const ax = c.x1 * k, ay = c.y1 * k, bx = c.type === 'C' ? c.x2 * k : ax, by = c.type === 'C' ? c.y2 * k : ay;
        const bend = Math.max(Math.hypot(x - 2 * ax + bx, y - 2 * ay + by), Math.hypot(ax - 2 * bx + ex, ay - 2 * by + ey));
        const n = Math.max(1, Math.ceil(Math.sqrt(bend / (4 * TOL))));
        for (let j = 1; j <= n; j++) {
          const t = j / n, s = 1 - t;
          if (c.type === 'Q') path.lineTo(s * s * x + 2 * s * t * ax + t * t * ex, s * s * y + 2 * s * t * ay + t * t * ey);
          else path.lineTo(s * s * s * x + 3 * s * s * t * ax + 3 * s * t * t * bx + t * t * t * ex, s * s * s * y + 3 * s * s * t * ay + 3 * s * t * t * by + t * t * t * ey);
        }
      }
      if (c.type !== 'Z') { x = ex; y = ey; }
    }
    const pts: number[] = [], idx: number[] = [];
    for (const s of path.toShapes()) {
      const { shape, holes } = s.extractPoints(1), from = pts.length / 2;
      const faces = ShapeUtils.triangulateShape(shape, holes); // 重なった最後の点は、ここで取り除かれる
      for (const p of [shape, ...holes].flat()) pts.push(p.x, p.y);
      for (const f of faces) for (const v of f) idx.push(from + v);
    }
    const ends = idx.length ? [glyph.xMin, glyph.xMax, glyph.yMin, glyph.yMax].map((v: number) => v * k) : [0, 0, 0, 0];
    return { adv: glyph.advanceWidth * k, x0: ends[0], x1: ends[1], y0: ends[2], y1: ends[3], pts, idx, blank };
  };

  return (ch) => {
    let l = made.get(ch);
    if (!l) {
      const c = ch.codePointAt(0)!;
      const i = font.charToGlyphIndex(c >= HALF_MARK && c <= 0xf8ff ? String.fromCharCode(c - HALF_MARK) : ch);
      l = draw(i || font.charToGlyphIndex('〓'), !i && c >= 0x20);
      made.set(ch, l);
    }
    return l;
  };
}
