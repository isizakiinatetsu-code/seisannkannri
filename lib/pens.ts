import type { LineStroke, PenKind, ShapeKind, ShapeStroke, Stroke, TextStroke } from './ink.ts';
import type { Tool } from './inkBoard.ts';
import { SHAPES } from './inkShape.ts';

// 道具の設定（色・太さ・大きさ）。最後に使った設定を端末ごとに覚える。
// 選んだ物の色や大きさを替えるときも、同じ並びから選ぶ。

export type Using = 'pen' | 'erase' | 'lasso' | 'shape' | 'text' | 'note' | 'stamp' | 'hand';

export interface PenStyle { c: string; w: number }
export interface Pens {
  pen: PenKind;            // 最後に使ったペン
  ball: PenStyle;
  pencil: PenStyle;
  marker: PenStyle;
  shape: PenStyle & { k: ShapeKind };
  text: { c: string; z: number; b: boolean; bg: string | null }; // bg は白地（なければ null）
  note: { bg: string; z: number };
  erase: number;           // 消しゴムの大きさ
  whole: boolean;          // 消しゴムで、触れた線をまるごと消すか
  recent: string[];        // 「自由に選ぶ」で使った色（新しい順に4つまで）
}

/** 替えられる項目（色・太さ・文字の大きさ・太字・地の色） */
export interface Change { c?: string; w?: number; z?: number; b?: boolean; bg?: string | null }

/** 設定の帯に出すもの。now に無い項目は、選んだ物どうしで値がそろっていない */
export interface Look {
  inks?: PenKind;          // 線や文字の色（どのペンの色の並びか）
  widths?: PenKind;        // 太さ（どのペンの太さの並びか）
  notes?: true;            // 付箋の色
  sizes?: true;            // 文字の大きさ
  plain?: true;            // 太字・白地
  now: Change;
}

export const PEN_NAME: Record<PenKind, string> = { ball: 'ボールペン', pencil: '鉛筆', marker: 'マーカー' };

const INKS = [
  { c: '#111111', name: '黒' }, { c: '#c0392b', name: '赤' }, { c: '#1f6fb0', name: '青' },
  { c: '#1e8449', name: '緑' }, { c: '#d35400', name: '橙' }, { c: '#7d3c98', name: '紫' },
];
export const PRESETS: Record<PenKind, { c: string; name: string }[]> = {
  ball: INKS,
  pencil: [{ c: '#3a3a3a', name: '鉛筆の黒' }, ...INKS.slice(1)],
  marker: [
    { c: '#ffe14d', name: '黄' }, { c: '#ff8fc7', name: '桃' }, { c: '#7fd8ff', name: '水色' },
    { c: '#9be36b', name: '黄緑' }, { c: '#ffb45e', name: '橙' }, { c: '#cdb0ff', name: '藤' },
  ],
};
export const NOTES = [
  { c: '#fff3a3', name: '黄' }, { c: '#ffd6a5', name: '橙' }, { c: '#ffc2d1', name: '桃' }, { c: '#f8b4b4', name: '赤' },
  { c: '#e0c3fc', name: '紫' }, { c: '#bfdbfe', name: '青' }, { c: '#a5f3fc', name: '水色' }, { c: '#bbf7d0', name: '緑' },
  { c: '#e5e7eb', name: '灰' }, { c: '#ffffff', name: '白' },
];

const sizes = (...w: number[]) => ['極細', '細', '中', '太'].map((name, i) => ({ w: w[i], name }));
export const WIDTHS: Record<PenKind, { w: number; name: string }[]> = {
  ball: sizes(1, 1.8, 2.8, 4),
  pencil: sizes(1.4, 2.2, 3.4, 5),
  marker: sizes(10, 18, 28, 42),
};
export const ERASERS = [{ w: 10, name: '小' }, { w: 24, name: '中' }, { w: 56, name: '大' }];
export const TEXT_SIZES = [{ z: 10, name: '極小' }, { z: 16, name: '小' }, { z: 24, name: '中' }, { z: 36, name: '大' }, { z: 56, name: '特大' }];

/** 最初の設定。ボールペン（と図形・文字）の色と太さ、文字の大きさ z は、書く相手（資料・チェックシート）で変える */
export const startPens = (ball: PenStyle, z = 24): Pens => ({
  pen: 'ball', ball, pencil: { c: '#3a3a3a', w: 2.2 }, marker: { c: '#ffe14d', w: 18 },
  shape: { k: 'rect', ...ball }, text: { c: ball.c, z, b: false, bg: null }, note: { bg: '#fff3a3', z: 24 },
  erase: 24, whole: false, recent: [],
});

const colorOr = <T>(v: unknown, fallback: T) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
const between = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : fallback);

/** 端末に覚えた値を確かめる関数を作る。おかしいところだけ既定の設定にする */
export const pensOr = (base: Pens) => (saved: unknown): Pens => {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof Pens, unknown>>;
  const part = (key: keyof Pens) => (s[key] ?? {}) as Record<string, unknown>;
  const style = (key: PenKind | 'shape'): PenStyle => ({ c: colorOr(part(key).c, base[key].c), w: between(part(key).w, 0.3, 80, base[key].w) });
  const size = (key: 'text' | 'note') => between(part(key).z, 4, 200, base[key].z);
  return {
    pen: s.pen === 'ball' || s.pen === 'pencil' || s.pen === 'marker' ? s.pen : base.pen,
    ball: style('ball'), pencil: style('pencil'), marker: style('marker'),
    shape: { k: SHAPES.find((x) => x.k === part('shape').k)?.k ?? base.shape.k, ...style('shape') },
    text: { c: colorOr(part('text').c, base.text.c), z: size('text'), b: part('text').b === true, bg: colorOr(part('text').bg, null) },
    note: { bg: colorOr(part('note').bg, base.note.bg), z: size('note') },
    erase: between(s.erase, 0.3, 80, base.erase),
    whole: typeof s.whole === 'boolean' ? s.whole : base.whole,
    recent: Array.isArray(s.recent) ? s.recent.filter((c) => colorOr(c, '') !== '').slice(0, 4) : [],
  };
};

/** 今使っている道具の設定が入っている所 */
const slotOf = (using: Using, pens: Pens) => (using === 'pen' ? pens.pen : using === 'shape' || using === 'text' || using === 'note' ? using : null);

/** 今使っている道具の設定を替える。自由に選んだ色から替えたら、前の色を「最近の色」に残す（色を選んでいる途中は keep=false） */
export function withChange(pens: Pens, using: Using, change: Change, keep = true): Pens {
  const slot = slotOf(using, pens);
  if (!slot) return pens;
  const old = (pens[slot] as Change).c, presets = PRESETS[slot === 'pencil' || slot === 'marker' ? slot : 'ball'];
  const own = keep && change.c && old && !presets.some((p) => p.c === old);
  return { ...pens, [slot]: { ...pens[slot], ...change }, recent: own ? [old, ...pens.recent.filter((r) => r !== old)].slice(0, 4) : pens.recent };
}

/** 書く面に渡す道具 */
export function toolOf(using: Using, pens: Pens): Tool {
  switch (using) {
    case 'pen': return { t: 'pen', k: pens.pen, ...pens[pens.pen] };
    case 'erase': return { t: 'erase', w: pens.erase, whole: pens.whole };
    case 'shape': return { t: 'shape', ...pens.shape };
    case 'text': { const { c, z, b, bg } = pens.text; return { t: 'text', c, z, ...(b && { b: 1 as const }), ...(bg && { bg }) }; }
    case 'note': return { t: 'note', ...pens.note };
    default: return { t: using };
  }
}

/** 道具を選んだときに、設定の帯に出すもの */
export function toolLook(using: Using, pens: Pens): Look {
  switch (using) {
    case 'pen': return { inks: pens.pen, widths: pens.pen, now: pens[pens.pen] };
    case 'shape': return { inks: 'ball', widths: 'ball', now: pens.shape };
    case 'text': return { inks: 'ball', sizes: true, plain: true, now: pens.text };
    case 'note': return { notes: true, sizes: true, now: pens.note };
    default: return { now: {} };
  }
}

/** 物を選んだときに、設定の帯に出すもの。その物に無い項目は出さない */
export function lookOf(items: readonly Stroke[]): Look {
  const lines = items.filter((s): s is LineStroke | ShapeStroke => s.t === 'p' || s.t === 'g'), words = items.filter((s): s is TextStroke => s.t === 't');
  const texts = words.filter((s) => !s.n), inked = [...lines, ...texts], now: Change = {}, look: Look = { now };
  /** 値がそろっていれば now に入れる */
  const put = <K extends keyof Change>(key: K, values: Change[K][]) => { if (values.every((v) => v === values[0])) now[key] = values[0]; };
  const kinds = new Set(lines.map((s): PenKind => (s.t === 'p' && s.k) || 'ball')), kind = kinds.size === 1 && !texts.length ? [...kinds][0] : null;
  if (inked.length) {
    look.inks = kind ?? 'ball';
    put('c', inked.map((s) => s.c));
  }
  if (kind && !words.length) {
    look.widths = kind;
    put('w', lines.map((s) => s.w));
  }
  if (words.length && !lines.length) {
    look.sizes = true;
    put('z', words.map((s) => s.z));
    if (texts.length === words.length) {
      look.plain = true;
      put('b', words.map((s) => !!s.b));
      put('bg', words.map((s) => s.bg ?? null));
    } else if (!texts.length) {
      look.notes = true;
      put('bg', words.map((s) => s.bg));
    }
  }
  return look;
}

/** 選んだ物の色・大きさなどを替える。その物に無い項目は変えない（付箋の文字の色も替えない） */
export function styled(s: Stroke, { c, w, z, b, bg }: Change): Stroke {
  if (s.t === 'p' || s.t === 'g') return c || w ? { ...s, ...(c && { c }), ...(w && { w }) } : s;
  if (s.t !== 't') return s;
  const next: TextStroke = { ...s, ...(c && !s.n && { c }), ...(z && { z }), ...(b && { b: 1 as const }), ...(bg && { bg }) };
  if (b === false) delete next.b;
  if (bg === null && !s.n) delete next.bg;
  return next;
}
