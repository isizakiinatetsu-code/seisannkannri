// 書き込み画面の「紙」の並びと、画面への映し方（拡大・移動）の計算。画面には依存しない。

export interface Size { w: number; h: number }
/** 紙。座標は論理単位。first は1ページ目の高さ（最初の大きさを決めるのに使う） */
export interface Sheet extends Size { first: number }
/** 画面の位置 = 紙の位置 × s + (x, y) */
export interface View { s: number; x: number; y: number }
export interface PageBox { y: number; h: number }

const GAP = 10; // ページのすき間。保存済みの書き込みの位置が変わるので、変えないこと

/** ページを幅 w にそろえて縦に並べる */
export function layPages(sizes: Size[], w: number): Sheet & { pages: PageBox[] } {
  let y = 0;
  const pages = sizes.map((p) => { const page = { y, h: (w * p.h) / p.w }; y += page.h + GAP; return page; });
  return { w, h: Math.max(1, Math.round(y - GAP)), first: pages[0].h, pages };
}

/** 紙のまわりの余白 */
export const edgeOf = (box: Size) => (box.w < 600 ? 6 : 16);

/** 最初の大きさ。幅いっぱい、ただし等倍より大きくするのは1ページ目の全体が画面に入る範囲だけ */
export function fitScale(sheet: Sheet, box: Size): number {
  const m = edgeOf(box) * 2;
  return Math.min((box.w - m) / sheet.w, Math.max(1, (box.h - m) / sheet.first));
}

export function clampView(v: View, sheet: Size, box: Size): View {
  const m = edgeOf(box), w = sheet.w * v.s, h = sheet.h * v.s;
  const x = w + 2 * m <= box.w ? (box.w - w) / 2 : Math.min(m, Math.max(box.w - m - w, v.x));
  // 紙の下のほうも書きやすい高さまで上げられるように、下端は画面の中ほどまで
  const y = Math.min(m, Math.max(Math.min(m, box.h / 2 - h), v.y));
  return { s: v.s, x, y };
}

export const fitView = (sheet: Sheet, box: Size): View => clampView({ s: fitScale(sheet, box), x: 0, y: Infinity }, sheet, box);

/** 画面の (px, py) にある所を動かさずに、大きさを s にする */
export function zoomAt(v: View, px: number, py: number, s: number): View {
  const k = s / v.s;
  return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** 画面に見えている最初と最後のページ */
export function visiblePages(sheet: { pages: PageBox[] }, v: View, box: Size): [number, number] {
  const top = -v.y / v.s, bottom = (box.h - v.y) / v.s, n = sheet.pages.length;
  let a = sheet.pages.findIndex((p) => p.y + p.h > top);
  if (a < 0) a = n - 1;
  let b = a;
  while (b + 1 < n && sheet.pages[b + 1].y < bottom) b++;
  return [a, b];
}

/** いま見ているページ（画面の上から3分の1の位置にあるページ） */
export function pageAt(sheet: { pages: PageBox[] }, v: View, box: Size): number {
  const at = (box.h / 3 - v.y) / v.s;
  let i = 0;
  while (i + 1 < sheet.pages.length && sheet.pages[i + 1].y <= at) i++;
  return i;
}
