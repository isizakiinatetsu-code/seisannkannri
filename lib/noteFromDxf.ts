import { renderDrawing } from './cadView.ts';
import { loadDrawing } from './loadDrawing.ts';
import { dxfPageSize, type NewPage } from './note.ts';

// 資料のDXFを、ノートのページに変える（画面側）。
// DXFは画面と同じ描き方（WebGL）で一度に描き、白い紙の画像にして「下絵」に使う。
// 書き出し（元図＋手書き＋寸法）のために、取り込み元の資料ID(source)をページに覚えさせる。

const MAX_PX = 2400; // 下絵の解像度（長いほうの辺・画素）
const QUALITY = 0.85; // JPEGの品質

const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('図面を画像にできませんでした'))), 'image/jpeg', QUALITY));

/** 資料のDXF1枚を、ノートのページ（下絵の画像＋取り込み元の資料ID）にする。post にそのまま渡せる形で返す。 */
export async function dxfToPage(docId: number, url: string, signal?: AbortSignal): Promise<{ pages: NewPage[]; files: File[] }> {
  const drawing = await loadDrawing(docId, url, { signal: signal ?? new AbortController().signal, retry: false, say: () => {} });
  const { canvas, bounds } = renderDrawing(drawing, MAX_PX);
  const blob = await toJpeg(canvas);
  const { w, h } = dxfPageSize(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0); // 図面の縦横比で用紙の大きさを決める
  const file = new File([blob], `dxf_${docId}.jpg`, { type: 'image/jpeg' });
  // 資料IDは API から文字列で届くことがある（bigint）。数値にそろえる。
  return { pages: [{ kind: 'dxf', w, h, file: 0, source: Number(docId) }], files: [file] };
}
