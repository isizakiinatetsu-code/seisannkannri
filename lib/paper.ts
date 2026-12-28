import { layPages, type PageBox, type Sheet } from './paperView.ts';
import { loadPdf } from './pdf.ts';

// 書き込みの下に敷く「紙」。PDF・写真・チェックシートの様式を同じ形で扱う。
// どれも「ページの一部分を、好きな細かさで描く」ことができるので、拡大しても文字がぼやけない。

/** ページの左上を原点とした、論理座標の範囲 */
export interface Area { x: number; y: number; w: number; h: number }
export interface Drawing { image: Promise<HTMLCanvasElement>; cancel(): void }
export interface Paper extends Sheet {
  pages: PageBox[];
  /** 紙の実際の大きさ(mm)。写真は幅210mmとみなすので、real は false */
  mm: { w: number; h: number }[];
  real: boolean;
  /** ページの一部分を、論理1 = scale 画素で描く。hold が待ちを返す間（字を書いている間）は続きを描かない */
  draw(page: number, area: Area, scale: number, hold?: () => Promise<void> | null): Drawing;
  close(): void;
}

const W = 1000; // 資料・伝票の論理幅。保存済みの書き込みの座標の基準なので、変えないこと

function blank(area: Area, scale: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(area.w * scale));
  canvas.height = Math.max(1, Math.round(area.h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('この端末では表示できませんでした');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

export const openPaper = (url: string): Promise<Paper> => (/\.pdf(\?|$)/i.test(url) ? openPdf(url) : openImage(url));

async function openPdf(url: string): Promise<Paper> {
  const pdf = await loadPdf(url);
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
  const sizes = pages.map((p) => { const v = p.getViewport({ scale: 1 }); return { w: v.width, h: v.height }; });
  const mm = (pt: number) => (pt * 25.4) / 72;
  return {
    ...layPages(sizes, W),
    mm: sizes.map((s) => ({ w: mm(s.w), h: mm(s.h) })),
    real: true,
    draw(i, area, scale, hold) {
      const { canvas, ctx } = blank(area, scale);
      const viewport = pages[i].getViewport({ scale: (scale * W) / sizes[i].w, offsetX: -area.x * scale, offsetY: -area.y * scale });
      const task = pages[i].render({ canvasContext: ctx, viewport });
      if (hold) task.onContinue = (go: () => void) => { const wait = hold(); if (wait) void wait.then(go); else go(); };
      return { image: task.promise.then(() => canvas), cancel: () => task.cancel() };
    },
    close: () => { void pdf.destroy(); },
  };
}

async function openImage(url: string): Promise<Paper> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('画像を読み込めませんでした'));
    img.src = url;
  });
  const size = { w: img.naturalWidth || W, h: img.naturalHeight || W };
  const k = size.w / W;
  const paper = drawnPaper(layPages([size], W), { w: 210, h: (210 * size.h) / size.w }, (ctx, area) => {
    ctx.drawImage(img, area.x * k, area.y * k, area.w * k, area.h * k, area.x, area.y, area.w, area.h);
  });
  return { ...paper, real: false };
}

/** その場で描ける紙（写真・様式）。paint は論理座標で描く */
export function drawnPaper(
  sheet: Sheet & { pages: PageBox[] },
  mm: { w: number; h: number },
  paint: (ctx: CanvasRenderingContext2D, area: Area) => void,
): Paper {
  return {
    ...sheet,
    mm: [mm],
    real: true,
    draw(_, area, scale) {
      const { canvas, ctx } = blank(area, scale);
      ctx.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
      paint(ctx, area);
      return { image: Promise.resolve(canvas), cancel() {} };
    },
    close() {},
  };
}
