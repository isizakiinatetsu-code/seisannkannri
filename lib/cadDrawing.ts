// 準備した図面（.cad）の形。DXFに書かれた数字を、丸めずそのまま（倍精度で）種類ごとに並べたもの。
// サーバーで1回だけ作って置いておき、画面に描くのも、計測で吸い付く相手も、この同じ数字を使う。
import type { FontRule } from './cadText.ts';

/** 原本との照合の結果（lib/dxfCheck.ts）。 */
export interface DxfCheck {
  figures: number; // 原本にある、見えるはずの図形の数（ブロックは中身を開いて数える）
  numbers: number; // 照合した数字の数
  wrong: number; // 原本と違っていた図形の数
  off: number; // いちばん大きい違い（図面の単位）。ブロックの中の図形は、置き換えの計算の端数が出る
  loose: Record<string, number>; // 数字ではなく形を計算して出した図形の種類と数（ハッチング・複数行の文字など）
  missing: Record<string, number>; // 画面に出せなかった図形の種類と数
  hidden: number; // CADでも出ない図形（消してある画層・隠した図形）
  paper: number; // 別の用紙（レイアウト）にある図形
}

/** 字の形。adv=送り、x0・x1=左右の端、p・n=点の始まりと数、i・m=三角形の番号の始まりと数。大きさは文字の高さを1とする */
export interface Glyph { adv: number; x0: number; x1: number; p: number; n: number; i: number; m: number }

export interface CadInfo {
  strings: string[]; // 文字の中身（texts と同じ並び）
  fonts: FontRule[]; // 書体ごとの割り付け方
  dashes: number[][]; // 線種の模様。正=線、負=空き、0=点（図面の単位）
  glyphs: Record<string, Glyph>;
  sjis: boolean; // 文字コードが Shift_JIS か（「×」などが全角の幅になる）
  drawn: Record<string, number>; // 種類ごとの、画面に出す図形の数
  blank: string; // 書体に無く「〓」で出す文字
  check: DxfCheck | null;
}

/**
 * 図面1枚。座標は図面座標、並びは原本の順。…Ink は1つずつの見た目で、下24ビットが色、上8ビットが線種の番号（0=実線）。
 */
export interface CadDrawing {
  lines: Float64Array; lineInk: Uint32Array; //   始点x,y 終点x,y（直線と、折れ線の辺）
  runs: Float64Array; //                          線の番号, 手前までの長さ, 全長（点線の模様が折れ線を通して続くものだけ）
  bulges: Float64Array; bulgeInk: Uint32Array; // 始点x,y 終点x,y ふくらみ（折れ線の円弧の辺）
  arcs: Float64Array; arcInk: Uint32Array; //     中心x,y 半径 始まり° 終わり°（円は 0,360）
  curves: Float64Array; curveInk: Uint32Array; // 中心x,y 軸1 x,y 軸2 x,y 始まり 終わり(ラジアン)（楕円）
  dots: Float64Array; dotInk: Uint32Array; //     x,y
  soft: Float64Array; softInk: Uint32Array; //    始点x,y 終点x,y 手前までの長さ 全長（近似した曲線・ハッチング。見るだけで、計測では吸い付かない）
  fillPts: Float64Array; fillInk: Uint32Array; fillIdx: Uint32Array; // 塗りつぶし。点x,y と、三角形の番号
  texts: Float64Array; textInk: Uint32Array; //   x,y 高さ 傾き° 幅の倍率 斜体° 合わせる長さ(0=なし)
  textHow: Uint8Array; //                         横の揃え(72) 縦の揃え(73) 書体の番号
  glyphPts: Float32Array; glyphIdx: Uint16Array;
  info: CadInfo;
}

type Table = Exclude<keyof CadDrawing, 'info'>;
const TABLES = {
  lines: Float64Array, runs: Float64Array, bulges: Float64Array, arcs: Float64Array, curves: Float64Array, dots: Float64Array,
  soft: Float64Array, fillPts: Float64Array, texts: Float64Array,
  lineInk: Uint32Array, bulgeInk: Uint32Array, arcInk: Uint32Array, curveInk: Uint32Array, dotInk: Uint32Array,
  softInk: Uint32Array, fillInk: Uint32Array, fillIdx: Uint32Array, textInk: Uint32Array,
  glyphPts: Float32Array, glyphIdx: Uint16Array, textHow: Uint8Array,
} as const satisfies Record<Table, unknown>;
export const TABLE_NAMES = Object.keys(TABLES) as Table[];

const MAGIC = 0x31444143; // 'CAD1'
const align = (n: number) => (n + 7) & ~7;

/** 図面を1つのファイルにまとめる。先頭に目次(JSON)、続けて表をそのまま並べる。 */
export function packDrawing(d: CadDrawing): Uint8Array {
  let at = 0;
  const parts: Record<string, [number, number]> = {};
  for (const k of TABLE_NAMES) { parts[k] = [at, d[k].length]; at = align(at + d[k].byteLength); }
  const head = new TextEncoder().encode(JSON.stringify({ info: d.info, parts }));
  const base = align(8 + head.length), out = new Uint8Array(base + at);
  new Uint32Array(out.buffer, 0, 2).set([MAGIC, head.length]);
  out.set(head, 8);
  for (const k of TABLE_NAMES) out.set(new Uint8Array(d[k].buffer, d[k].byteOffset, d[k].byteLength), base + parts[k][0]);
  return out;
}

/** まとめたファイルを図面に戻す。表は写しを作らず、受け取ったデータをそのまま指す。 */
export function unpackDrawing(buf: ArrayBuffer): CadDrawing {
  const [magic, size] = buf.byteLength >= 8 ? new Uint32Array(buf, 0, 2) : [0, 0];
  if (magic !== MAGIC || 8 + size > buf.byteLength) throw new Error('図面のデータが壊れています');
  const { info, parts } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, size))) as { info: CadInfo; parts: Record<string, [number, number]> };
  const base = align(8 + size), d = { info } as CadDrawing;
  for (const k of TABLE_NAMES) Object.assign(d, { [k]: new TABLES[k](buf, base + parts[k][0], parts[k][1]) });
  return d;
}

export const dashOf = (ink: number) => ink >>> 24;
export const inkOf = (rgb: number, dash: number) => ((dash << 24) | rgb) >>> 0;

/** 角度（度）の余弦と正弦。90°ごとは端数を出さない（円の上下左右の点や、縦の文字がぴったりの位置になる） */
export function turn(deg: number): [number, number] {
  const q = ((deg % 360) + 360) % 360 / 90;
  if (Number.isInteger(q)) return [[1, 0, -1, 0, 1][q], [0, 1, 0, -1, 0][q]];
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r)];
}

/** ふくらみ付きの辺を円弧に直す。start=始まりの向き、sweep=回る角度（ラジアン。負は時計回り） */
export function arcOfBulge(x1: number, y1: number, x2: number, y2: number, bulge: number): { x: number; y: number; r: number; start: number; sweep: number } {
  const k = (1 - bulge * bulge) / (4 * bulge); // 弦の中点から中心までの距離 ÷ 弦の長さ
  const x = (x1 + x2) / 2 - (y2 - y1) * k, y = (y1 + y2) / 2 + (x2 - x1) * k;
  return { x, y, r: Math.hypot(x1 - x, y1 - y), start: Math.atan2(y1 - y, x1 - x), sweep: 4 * Math.atan(bulge) };
}
/** 円弧の回る角度（度。0より大きく360まで） */
export const sweepOf = (from: number, to: number) => (((to - from) % 360) + 360) % 360 || 360;
