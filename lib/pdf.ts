import type { PDFDocumentProxy } from 'pdfjs-dist';

/**
 * PDFを開く。
 * 文字の形を埋め込んでいない日本語PDF（ExcelやCADから出したものに多い）は、文字表(cmaps)を渡さないと
 * 日本語が全部消えて表示される（エラーも出ない）ので、必ずここを通して開く。
 * 文字表は scripts/copy-pdfjs.mjs が public/pdfjs/ に置く。
 */
export async function loadPdf(url: string): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return pdfjs.getDocument({
    url,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  }).promise;
}
