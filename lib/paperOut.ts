import type { Box } from './frame.ts';
import type { Stroke } from './ink.ts';
import { paintLayer } from './inkPaint.ts';
import { photosReady } from './inkPhoto.ts';
import type { Paper } from './paper.ts';

// 紙と書き込みを重ねて、PDFにする・印刷する。1ページずつ作るので、ページの多いPDFでも白紙にならない。

const DPI = 200;
const MOST = 10e6; // 1ページの画素数の上限（iPadで表示できなくなるのを防ぐ）

async function pageImage(paper: Paper, strokes: readonly Stroke[], i: number, want?: number): Promise<HTMLCanvasElement> {
  const page = paper.pages[i];
  const scale = want ?? Math.min(((paper.mm[i].w / 25.4) * DPI) / paper.w, Math.sqrt(MOST / (paper.w * page.h)));
  const base = await paper.draw(i, { x: 0, y: 0, w: paper.w, h: page.h }, scale).image;
  const over = document.createElement('canvas');
  over.width = base.width;
  over.height = base.height;
  const ctx = base.getContext('2d'), top = over.getContext('2d');
  if (!ctx || !top) throw new Error('画像を作れませんでした');
  const area: Box = [0, page.y, paper.w, page.y + page.h];
  ctx.setTransform(scale, 0, 0, scale, 0, -page.y * scale);
  paintLayer(ctx, strokes, 'base', area);
  for (const layer of ['marker', 'ink'] as const) {
    top.setTransform(1, 0, 0, 1, 0, 0);
    top.clearRect(0, 0, over.width, over.height);
    top.setTransform(scale, 0, 0, scale, 0, -page.y * scale);
    paintLayer(top, strokes, layer, area);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = layer === 'marker' ? 'multiply' : 'source-over';
    ctx.drawImage(over, 0, 0);
  }
  over.width = 0;
  return base;
}

const toBlob = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を作れませんでした'))), type, 0.95));

/** 1ページ（ふつうは1ページ目）を、小さなJPEG(data URL)にする。一覧の表紙サムネに使う */
export async function pageThumb(paper: Paper, strokes: readonly Stroke[], i: number, maxW = 360): Promise<string> {
  await photosReady(strokes);
  const img = await pageImage(paper, strokes, i, maxW / paper.w);
  const out = document.createElement('canvas');
  out.width = img.width;
  out.height = img.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('画像を作れませんでした');
  ctx.fillStyle = '#ffffff'; // JPEGは透けないので、白地にしてから重ねる
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(img, 0, 0);
  img.width = 0;
  const url = out.toDataURL('image/jpeg', 0.6);
  out.width = 0;
  return url;
}

/** 紙と書き込みを重ねたPDFを組み立てる。保存・共有で中身は同じ。margin(mm) は用紙のまわりの余白 */
async function buildPdf(paper: Paper, strokes: readonly Stroke[], margin: number, onPage: (page: number) => void) {
  const [{ jsPDF }] = await Promise.all([import('jspdf'), photosReady(strokes)]);
  const sheet = (i: number) => ({ size: [paper.mm[i].w, paper.mm[i].h] as [number, number], way: paper.mm[i].w > paper.mm[i].h ? ('landscape' as const) : ('portrait' as const) });
  const first = sheet(0);
  const doc = new jsPDF({ unit: 'mm', format: first.size, orientation: first.way });
  for (let i = 0; i < paper.pages.length; i++) {
    onPage(i + 1);
    const { size, way } = sheet(i);
    if (i) doc.addPage(size, way);
    const image = await pageImage(paper, strokes, i), w = size[0] - margin * 2;
    doc.addImage(new Uint8Array(await (await toBlob(image, 'image/jpeg')).arrayBuffer()), 'JPEG', margin, margin, w, (w * size[1]) / size[0]);
    image.width = 0;
  }
  return doc;
}

/** PDFにして保存する。用紙は元の資料と同じ大きさ。margin(mm) は用紙のまわりの余白 */
export async function savePdf(paper: Paper, strokes: readonly Stroke[], file: string, margin: number, onPage: (page: number) => void): Promise<void> {
  (await buildPdf(paper, strokes, margin, onPage)).save(file);
}

/** PDFをBlobで作る（資料への共有など、ダウンロードせずに中身がほしいとき） */
export async function makePdfBlob(paper: Paper, strokes: readonly Stroke[], margin: number, onPage: (page: number) => void): Promise<Blob> {
  return (await buildPdf(paper, strokes, margin, onPage)).output('blob');
}

/** 1ページを、紙と書き込みを重ねたJPEGのBlobにする（資料への共有など） */
export async function pageJpegBlob(paper: Paper, strokes: readonly Stroke[], i: number): Promise<Blob> {
  await photosReady(strokes);
  const image = await pageImage(paper, strokes, i);
  try { return await toBlob(image, 'image/jpeg'); }
  finally { image.width = 0; }
}

/** 印刷する。画面を移らないよう、見えない枠の中で印刷する（iPadで編集画面に戻れなくなるため） */
export async function printPaper(paper: Paper, strokes: readonly Stroke[], title: string, css: string | null, onPage: (page: number) => void): Promise<void> {
  const urls: string[] = [], wide = paper.mm[0].w > paper.mm[0].h;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-9999px;top:0;border:0;width:${wide ? 297 : 210}mm;height:${wide ? 210 : 297}mm`;
  const clean = () => { frame.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); };
  try {
    await photosReady(strokes);
    for (let i = 0; i < paper.pages.length; i++) {
      onPage(i + 1);
      const image = await pageImage(paper, strokes, i);
      urls.push(URL.createObjectURL(await toBlob(image, 'image/png')));
      image.width = 0;
    }
    document.body.append(frame);
    const doc = frame.contentDocument, win = frame.contentWindow;
    if (!doc || !win) throw new Error('印刷の準備ができませんでした');
    doc.title = title;
    const style = doc.createElement('style');
    style.textContent = `html,body{margin:0}img{display:block;margin:0 auto;break-after:page}img:last-child{break-after:auto}` +
      (css ?? `@page{size:${wide ? 'landscape' : 'portrait'};margin:8mm}img{max-width:100%;max-height:99vh}`);
    doc.head.append(style);
    const images = urls.map((src) => { const img = doc.createElement('img'); img.src = src; doc.body.append(img); return img; });
    await Promise.all(images.map((img) => img.decode()));
    win.focus();
    win.print();
  } catch (e) {
    clean();
    throw e;
  }
  setTimeout(clean, 60_000); // iPadでは print() がすぐ戻り、あとから枠の中身を読みに来るので、しばらく残しておく
}
