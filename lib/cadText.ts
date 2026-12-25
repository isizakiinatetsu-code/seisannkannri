// 図面の文字の割り付け。DXFには文字の中身・位置・高さしか入っていないので、1字ずつの場所はここで決める。
// 全角・半角の幅は、社内の図面で文字が枠に収まる幅から決めた（docs/superpowers/specs/2026-12-24-dxf-prepare-design.md）。
import { turn, type CadDrawing, type Glyph } from './cadDrawing.ts';

/** 字の形（Glyph）の大きさ。文字の高さ（＝大文字の高さ）を1としたときの、全角1文字の幅 */
export const EM = 100 / 72;

/** 書体ごとの割り付け方。fixed=半角も同じ幅ずつ進む(TXT) / wide=全角1文字の幅（文字の高さが1） / tate=縦書き用(＠の書体) */
export interface FontRule { fixed: boolean; wide: number; tate: boolean }

export function fontRule(file: string): FontRule {
  const name = file.trim();
  return { fixed: /^@?(mono)?txt(\.shx)?$/i.test(name), wide: /\.(ttf|ttc|otf)$/i.test(name) ? EM : 1, tate: name.startsWith('@') };
}

/** 「%%d」「%%p」の記号は、同じ形でも半角の書体で書かれる。全角の「°」「±」と分けるための置き場所（私用の番号） */
export const HALF_MARK = 0xf800;

/** 全角の枠を使う字か。jp=日本語の図面（「×」「°」「φ」なども全角になる） */
function isWide(ch: string, jp: boolean) {
  const c = ch.codePointAt(0)!;
  if (c >= 0x2e80) return !(c >= 0xff61 && c <= 0xffdc) && !(c >= HALF_MARK && c <= 0xf8ff);
  return jp && c > 0x7f && c !== 0x2205; // ∅ は「%%c」からだけ来る
}

const LYING = new Set('ー―‐－—…‥〜～｜＝：；（）「」『』【】〔〕［］｛｝〈〉《》'); // 縦書きで、字を起こさないもの
const LIFT = 0.12; // 全角は下に少しはみ出して作られているので、その分を持ち上げる
const INK = 0.74, MID = 1 / 3; // TXTの半角: 字の幅の上限と、マスの中での字のまん中
const GAP = 1 / 3; // TXTの半角: 字の後ろの空き。最後の字の分は、揃えるときの幅に入れない

/** 字の形(u,v) → 図面座標。x = a*u + c*v + tx、y = b*u + d*v + ty */
export type Place = [a: number, b: number, c: number, d: number, tx: number, ty: number];

/** 1字の枠と、その中での字の置き方。長さの単位は文字の高さ。w=次の字までの送り、gap=そのうち字の後ろの空き */
export function seat(g: Pick<Glyph, 'adv' | 'x0' | 'x1'>, ch: string, rule: FontRule, jp: boolean): { w: number; gap: number; m: Place } {
  if (isWide(ch, jp)) {
    const w = rule.wide, s = w / EM, left = (w - g.adv * s) / 2, low = w === 1 ? LIFT : 0;
    return { w, gap: 0, m: rule.tate && !LYING.has(ch) ? [0, s, -s, 0, w - low, left] : [s, 0, 0, s, left, low] };
  }
  if (!rule.fixed) return { w: g.adv, gap: 0, m: [1, 0, 0, 1, 0, 0] };
  const s = Math.min(1, INK / (g.x1 - g.x0));
  return { w: 1, gap: GAP, m: [s, 0, 0, 1, MID - (s * (g.x0 + g.x1)) / 2, 0] };
}

/** i番目の文字を1字ずつ置く。 */
export function placeText(d: CadDrawing, i: number, put: (g: Glyph, at: Place) => void) {
  const [x, y, h, rot, wf, slant, span] = d.texts.subarray(i * 7, i * 7 + 7);
  const [across, up, font] = d.textHow.subarray(i * 3, i * 3 + 3);
  const { glyphs, sjis, fonts, strings } = d.info;

  // 左から順に枠を並べる
  const row: { g: Glyph; m: Place; pen: number }[] = [];
  let pen = 0, end = 0;
  for (const ch of strings[i]) {
    const g = glyphs[ch];
    if (!g) continue;
    const { w, gap, m } = seat(g, ch, fonts[font], sjis);
    row.push({ g, m, pen });
    end = (pen += w) - gap;
  }

  const fit = (across === 3 || across === 5) && span > 0 && end > 0 ? span / Math.abs(end * wf * h) : 1;
  const tall = across === 3 ? h * fit : h, wide = h * wf * fit; // 3=高さも一緒に合わせる、5=幅だけ
  const dx = across === 1 || across === 4 ? -end / 2 : across === 2 ? -end : 0;
  const dy = up === 3 ? -1 : up === 2 || across === 4 ? -0.5 : up === 1 ? 0.3 : 0;
  const [cos, sin] = turn(rot), lean = tall * Math.tan((slant * Math.PI) / 180);
  const px = cos * wide, py = sin * wide, qx = cos * lean - sin * tall, qy = sin * lean + cos * tall; // 横へ1・上へ1
  for (const { g, m: [a, b, c, e, p, q], pen: at } of row) {
    const u = at + p + dx, v = q + dy;
    put(g, [px * a + qx * b, py * a + qy * b, px * c + qx * e, py * c + qy * e, x + px * u + qx * v, y + py * u + qy * v]);
  }
}
