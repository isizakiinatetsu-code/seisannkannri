// 書き込み画面の「紙」の並びと、画面への映し方（拡大・移動）の計算。画面には依存しない。

export interface Size { w: number; h: number }
/** 紙。座標は論理単位。first は1ページ目の高さ（最初の大きさを決めるのに使う） */
export interface Sheet extends Size { first: number }
/** 書き込み画面の大きさ。side は、左に浮かぶ道具の帯に隠れる幅 */
export interface Room extends Size { side?: number }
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

/** 帯に隠れていない所の、左右の真ん中 */
export const middleOf = (box: Room) => ((box.side ?? 0) + box.w) / 2;

/** 紙のまわりの余白 */
export const edgeOf = (box: Size) => (box.w < 600 ? 6 : 16);

/** 最初の大きさ。帯の右側に幅いっぱい、ただし等倍より大きくするのは1ページ目の全体が画面に入る範囲だけ */
export function fitScale(sheet: Sheet, box: Room): number {
  const m = edgeOf(box) * 2;
  return Math.min((box.w - m - (box.side ?? 0)) / sheet.w, Math.max(1, (box.h - m) / sheet.first));
}

export function clampView(v: View, sheet: Size, box: Room): View {
  const m = edgeOf(box), side = box.side ?? 0, w = sheet.w * v.s, h = sheet.h * v.s, mid = (box.w - w) / 2;
  // 紙が細ければ左右中央。中央では帯に隠れる紙や、画面より広い紙は、左端を帯の右まで引き出せる
  const x = Math.min(mid >= side ? Math.max(mid, m) : side + m, Math.max(Math.min(mid, box.w - m - w), v.x));
  // 紙の下のほうも書きやすい高さまで上げられるように、下端は画面の中ほどまで
  const y = Math.min(m, Math.max(Math.min(m, box.h / 2 - h), v.y));
  return { s: v.s, x, y };
}

export const fitView = (sheet: Sheet, box: Room): View => clampView({ s: fitScale(sheet, box), x: Infinity, y: Infinity }, sheet, box);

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
