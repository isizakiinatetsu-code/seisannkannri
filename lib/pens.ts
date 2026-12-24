import type { PenKind } from './ink.ts';

// ペンの設定（種類ごとの色・太さ）。最後に使った設定を端末ごとに覚える。

export interface PenStyle { c: string; w: number }
export interface Pens {
  pen: PenKind;            // 最後に使ったペン
  ball: PenStyle;
  pencil: PenStyle;
  marker: PenStyle;
  erase: number;           // 消しゴムの大きさ
  whole: boolean;          // 消しゴムで、触れた線をまるごと消すか
  recent: string[];        // 「自由に選ぶ」で使った色（新しい順に4つまで）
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

const sizes = (...w: number[]) => ['極細', '細', '中', '太'].map((name, i) => ({ w: w[i], name }));
export const WIDTHS: Record<PenKind, { w: number; name: string }[]> = {
  ball: sizes(1, 1.8, 2.8, 4),
  pencil: sizes(1.4, 2.2, 3.4, 5),
  marker: sizes(10, 18, 28, 42),
};
export const ERASERS = [{ w: 10, name: '小' }, { w: 24, name: '中' }, { w: 56, name: '大' }];

const colorOr = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
const widthOr = (v: unknown, fallback: number) => (typeof v === 'number' && v >= 0.3 && v <= 80 ? v : fallback);

/** 端末に覚えた値を確かめる関数を作る。おかしいところだけ既定の設定にする */
export const pensOr = (base: Pens) => (saved: unknown): Pens => {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof Pens, unknown>>;
  const style = (kind: PenKind): PenStyle => {
    const v = (s[kind] ?? {}) as Partial<PenStyle>;
    return { c: colorOr(v.c, base[kind].c), w: widthOr(v.w, base[kind].w) };
  };
  return {
    pen: s.pen === 'ball' || s.pen === 'pencil' || s.pen === 'marker' ? s.pen : base.pen,
    ball: style('ball'), pencil: style('pencil'), marker: style('marker'),
    erase: widthOr(s.erase, base.erase),
    whole: typeof s.whole === 'boolean' ? s.whole : base.whole,
    recent: Array.isArray(s.recent) ? s.recent.filter((c) => colorOr(c, '') !== '').slice(0, 4) : [],
  };
};

/** 今使っているペンの色を替える。自由に選んだ色から替えたら、前の色を「最近の色」に残す（色を選んでいる途中は keep=false） */
export function withColor(pens: Pens, c: string, keep = true): Pens {
  const kind = pens.pen, old = pens[kind].c;
  const own = keep && !PRESETS[kind].some((p) => p.c === old);
  return { ...pens, [kind]: { ...pens[kind], c }, recent: own ? [old, ...pens.recent.filter((r) => r !== old)].slice(0, 4) : pens.recent };
}
