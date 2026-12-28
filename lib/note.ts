import { slide } from './frame.ts';
import type { Stroke } from './ink.ts';
import { boundsOf, moved } from './inkItem.ts';
import { layPages, type PageBox, type Sheet } from './paperView.ts';

// ノートの形と計算（画面にもサーバーにも依存しない）。
// 書き込みは、サーバーにはページごとに「そのページの左上を原点」にして持ち、画面ではページを縦に積んだ1枚の紙として扱う。

export type Ruling = 'plain' | 'dot' | 'grid' | 'ruled' | 'ruledW';
// 'dxf' は資料のDXFから取り込んだページ。背景は下絵の画像(jpg)、取り込み元の資料は source_document_id で覚える（DXF書き出しに使う）。
export type PageKind = Ruling | 'pdf' | 'photo' | 'dxf';
// グッドノートと同じ並び：無地 / ドット方眼 / 方眼 / 罫線(幅小) / 罫線(幅大)
export const RULINGS: { k: Ruling; name: string }[] = [
  { k: 'plain', name: '無地' }, { k: 'dot', name: 'ドット方眼' }, { k: 'grid', name: '方眼' },
  { k: 'ruled', name: '罫線（幅小）' }, { k: 'ruledW', name: '罫線（幅大）' },
];

// 用紙の色（背景）。いまは白とうすい黄色。
export type PaperColor = 'white' | 'yellow';
export const PAPER_COLORS: { k: PaperColor; name: string; bg: string }[] = [
  { k: 'white', name: '白', bg: '#ffffff' }, { k: 'yellow', name: 'うすい黄色', bg: '#fbf4d6' },
];
export const bgOf = (c: PaperColor): string => PAPER_COLORS.find((x) => x.k === c)?.bg ?? '#ffffff';

/** サーバーにあるページ。大きさは mm、rev は書き込みの版（保存するたびに1つ進む）。source_document_id は、DXFの取り込み元の資料 */
export interface PageRow { id: number; kind: PageKind; file: string | null; file_page: number | null; w: number; h: number; color: PaperColor; rev: number; source_document_id?: number | null }
/** これから足すページ。file は、いっしょに送るファイルの何番目か、page はPDFの何ページ目か、source はDXFの取り込み元の資料ID。color は省くと白 */
export interface NewPage { kind: PageKind; w: number; h: number; color?: PaperColor; file?: number; page?: number; source?: number }
export interface NotebookRow { id: number; title: string; cover: string | null; pages: number; created_at: string; updated_at: string }

const W = 1000; // 紙の論理幅。保存した書き込みの座標の基準なので、変えないこと

// ---- 用紙 ----
const [GRID, RULE, RULE_W, HEAD, FOOT] = [5, 7, 10, 21, 9]; // 方眼の間隔、罫線(幅小/幅大)の間隔、罫線の上下の余白(mm)

/** 用紙に引く線の位置(mm)。across は横線、down は縦線。ドット方眼は方眼と同じ位置（交点に点を打つ） */
export function linesOf(kind: PageKind, w: number, h: number): { across: number[]; down: number[] } {
  const every = (step: number, from: number, till: number) => Array.from({ length: Math.max(0, Math.ceil((till - from) / step)) }, (_, i) => from + i * step);
  if (kind === 'grid' || kind === 'dot') return { across: every(GRID, GRID, h), down: every(GRID, GRID, w) };
  if (kind === 'ruled' || kind === 'ruledW') return { across: every(kind === 'ruledW' ? RULE_W : RULE, HEAD, h - FOOT), down: [] };
  return { across: [], down: [] };
}

// 紙のサイズ（縦向きの寸法 mm）。よこは幅と高さを入れ替える。
export type SizeKey = 'a3' | 'a4' | 'a5' | 'b4' | 'b5';
export const PAPER_SIZES: { k: SizeKey; name: string; w: number; h: number }[] = [
  { k: 'a3', name: 'A3', w: 297, h: 420 }, { k: 'a4', name: 'A4', w: 210, h: 297 }, { k: 'a5', name: 'A5', w: 148, h: 210 },
  { k: 'b4', name: 'B4', w: 257, h: 364 }, { k: 'b5', name: 'B5', w: 182, h: 257 },
];
export const paperSize = (key: SizeKey, wide: boolean): { w: number; h: number } => {
  const s = PAPER_SIZES.find((x) => x.k === key) ?? PAPER_SIZES[1]; // 既定は A4
  return wide ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
};
/** w×h(mm) から、いちばん近い紙サイズの名前を返す（向きは無視）。分からなければ A4 */
export const sizeKeyOf = (w: number, h: number): SizeKey => {
  const [lo, hi] = [Math.min(w, h), Math.max(w, h)];
  return PAPER_SIZES.find((s) => Math.abs(s.w - lo) <= 2 && Math.abs(s.h - hi) <= 2)?.k ?? 'a4';
};

/** 写真をページにするときの大きさ(mm)。幅をA4にそろえる */
export function photoSize(w: number, h: number): { w: number; h: number } {
  const wide = w > h ? 297 : 210;
  return { w: wide, h: Math.round((wide * h * 10) / w) / 10 };
}

/** DXFをページにするときの大きさ(mm)。図面の縦横比を保ち、長いほうの辺を420mm(A3の長辺)にそろえる。極端な比は範囲(10〜5000mm)に収める */
export function dxfPageSize(bw: number, bh: number): { w: number; h: number } {
  const a = bw > 0 && bh > 0 ? bw / bh : 1; // 縦横比。大きさが取れないときは正方形
  const long = 420;
  const [w, h] = a >= 1 ? [long, long / a] : [long * a, long];
  const fit = (n: number) => Math.min(5000, Math.max(10, Math.round(n * 10) / 10));
  return { w: fit(w), h: fit(h) };
}

// ---- 積み方 ----
/** ページを縦に積む。高さを整数にそろえるので、書き込みをページの位置と積んだ位置の間で行き来させても、値が変わらない */
export const stackPages = (pages: readonly { w: number; h: number }[]): Sheet & { pages: PageBox[] } =>
  layPages(pages.map((p) => ({ w: W, h: Math.max(1, Math.round((W * p.h) / p.w)) })), W);

/** 物があるページ（真ん中がある所。すき間は上のページに入れる） */
export function pageOf(pages: readonly PageBox[], s: Stroke): number {
  const [, top, , bottom] = boundsOf(s), y = (top + bottom) / 2;
  let [a, b] = [0, pages.length - 1];
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (pages[mid].y <= y) a = mid; else b = mid - 1;
  }
  return a;
}

/** 書き込みを、ページごとに分ける */
export function splitInk(pages: readonly PageBox[], strokes: readonly Stroke[]): Stroke[][] {
  const lists: Stroke[][] = pages.map(() => []);
  for (const s of strokes) lists[pageOf(pages, s)]?.push(s);
  return lists;
}

// ---- サーバーとのやりとり ----
/** 開いているノートの1ページ。saved は、サーバーにある書き込み（積んだ位置） */
export interface Held { row: PageRow; box: PageBox; saved: Stroke[] }

const boxes = (held: readonly Held[]) => held.map((h) => h.box);
const down = (s: Stroke, by: number): Stroke => (by ? moved(s, slide(0, by)) : s);

/** まだサーバーに送っていないページと、送る形にした書き込み（ページの中の位置） */
export function unsaved(held: readonly Held[], now: readonly Stroke[]): { row: PageRow; list: Stroke[]; strokes: Stroke[] }[] {
  return splitInk(boxes(held), now).flatMap((list, i) => {
    const { row, box, saved } = held[i];
    if (list.length === saved.length && list.every((s, n) => s === saved[n])) return [];
    return [{ row, list, strokes: list.map((s) => down(s, -box.y)) }];
  });
}

/** 同じ書き込みかを見分ける文字列（データベースは項目の順番を覚えないので、名前順にそろえる） */
const textOf = (s: Stroke) => JSON.stringify(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)));

export interface Aligned {
  held: Held[];
  /** 書き込みの並び（いまの分も「戻す」の控えも）を、新しい形に直す */
  again(list: readonly Stroke[]): Stroke[];
  /** それぞれのページが、前は何番目だったか（無かったページは -1） */
  from: number[];
}

/**
 * 開いているノートを、サーバーの今の形 rows に合わせる。開く・ページを足す・並べ替える・別の端末の分を混ぜるのは、全部これ。
 * ink は、版が変わったページの、サーバーの書き込み（ページの中の位置）。now は、画面の今の書き込み。
 * 前に合わせたときから相手が消した分・足した分だけを混ぜるので、自分がまだ送っていない分は残る。
 */
export function align(was: readonly Held[], rows: readonly PageRow[], ink: ReadonlyMap<number, Stroke[]>, now: readonly Stroke[]): Aligned {
  const { pages } = stackPages(rows), old = boxes(was), lists = splitInk(old, now);
  const from = rows.map((r) => was.findIndex((h) => h.row.id === r.id));
  const by = was.map((h) => { const i = rows.findIndex((r) => r.id === h.row.id); return i < 0 ? null : pages[i].y - h.box.y; });
  const known = new Map<Stroke, Stroke | null>(); // 同じ線は、どの並びの中でも同じ物にする
  /** 新しい位置に動かした線。消えたページの線は null */
  const shifted = (s: Stroke): Stroke | null => {
    let next = known.get(s);
    if (next === undefined) {
      const dy = by[pageOf(old, s)];
      known.set(s, (next = dy == null ? null : down(s, dy)));
    }
    return next;
  };

  const gone = new Set<Stroke>(), added: Stroke[] = [];
  const held = rows.map((row, i): Held => {
    const box = pages[i], h = was[from[i]], fresh = ink.get(row.id) ?? [];
    if (!h) { // 初めて見るページ
      const saved = fresh.map((s) => down(s, box.y));
      for (const s of saved) added.push(s);
      return { row, box, saved };
    }
    if (!ink.has(row.id)) return { row, box, saved: h.saved.flatMap((s) => shifted(s) ?? []) };
    const here = (s: Stroke) => textOf(down(s, -h.box.y)), theirs = new Set(fresh.map(textOf));
    const mine = new Map([...h.saved, ...lists[from[i]]].map((s) => [here(s), s]));
    for (const s of h.saved) if (!theirs.has(here(s))) gone.add(s);
    const saved = fresh.map((s) => {
      const own = mine.get(textOf(s)), same = own && shifted(own);
      if (same) return same;
      const made = down(s, box.y);
      added.push(made);
      return made;
    });
    return { row, box, saved };
  });
  return { held, from, again: (list) => [...list.flatMap((s) => (gone.has(s) ? [] : shifted(s) ?? [])), ...added] };
}

// ---- 受け取る値の確かめ ----
const isSize = (n: unknown): n is number => typeof n === 'number' && n >= 10 && n <= 5000;

/** 足すページの並び。おかしな所があれば null。files は、いっしょに届いたファイルの種類 */
export function pagesOr(raw: unknown, files: readonly ('pdf' | 'jpg')[]): NewPage[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > 2000) return null;
  const good = (raw as Partial<NewPage>[]).every((p) => {
    if (!p || !isSize(p.w) || !isSize(p.h)) return false;
    if (p.color !== undefined && !PAPER_COLORS.some((c) => c.k === p.color)) return false;
    if (p.kind === 'pdf') return files[p.file ?? -1] === 'pdf' && Number.isInteger(p.page) && p.page! > 0;
    if (p.kind === 'dxf') return files[p.file ?? -1] === 'jpg' && Number.isInteger(p.source) && p.source! > 0;
    return p.kind === 'photo' ? files[p.file ?? -1] === 'jpg' : RULINGS.some((r) => r.k === p.kind);
  });
  return good ? raw as NewPage[] : null;
}

export const titleOr = (raw: unknown): string | null => (typeof raw === 'string' ? raw.trim().slice(0, 80) || null : null);
