import { photoSize, type NewPage } from './note.ts';
import { loadPdf } from './pdf.ts';

// 取り込んだPDF・写真を、ノートのページの指定（NewPage）と、サーバーに送るファイルに変える。
// サーバーは中身でファイルの種類を見分ける（isJpeg / %PDF-）ので、写真は必ずJPEGにしてから送る。
// PDFはページごとに1枚のページにする。大きさはPDFの実寸（pt）をmmに直す。

const PT_MM = 25.4 / 72; // PDFの1pt = 1/72インチ
const LONG = 2200;        // 取り込む写真の長い辺の画素数

/** 画像をJPEGにして送れる形にし、元の画素の大きさも返す */
async function toJpeg(file: File): Promise<{ file: File; w: number; h: number }> {
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode();
  } catch {
    throw new Error(`「${file.name}」は開けませんでした。JPEGかPNGの画像を選んでください。`);
  } finally {
    URL.revokeObjectURL(url);
  }
  const k = Math.min(1, LONG / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  const w = (canvas.width = Math.max(1, Math.round(image.naturalWidth * k)));
  const h = (canvas.height = Math.max(1, Math.round(image.naturalHeight * k)));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('写真を読み込めませんでした。');
  ctx.fillStyle = '#ffffff'; // 透明な所は白に
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((go) => canvas.toBlob(go, 'image/jpeg', 0.85));
  canvas.width = 0;
  if (!blob) throw new Error('写真を読み込めませんでした。');
  return { file: new File([blob], 'page.jpg', { type: 'image/jpeg' }), w: image.naturalWidth, h: image.naturalHeight };
}

export interface Imported { pages: NewPage[]; files: File[] }

/** 取り込むファイル（PDF・画像）を、ページの指定と、送るファイル（番号順）に変える */
export async function importFiles(list: File[]): Promise<Imported> {
  const pages: NewPage[] = [], files: File[] = [];
  for (const file of list) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const url = URL.createObjectURL(file);
      try {
        const pdf = await loadPdf(url);
        const at = files.length;
        files.push(file); // PDFはそのまま送る（中身が %PDF- なのでサーバーがPDFと判定する）
        for (let i = 1; i <= pdf.numPages; i++) {
          const v = (await pdf.getPage(i)).getViewport({ scale: 1 });
          pages.push({ kind: 'pdf', w: v.width * PT_MM, h: v.height * PT_MM, file: at, page: i });
        }
        await pdf.destroy();
      } catch {
        throw new Error(`「${file.name}」を取り込めませんでした。PDFが壊れていないか確認してください。`);
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      const { file: jpg, w, h } = await toJpeg(file);
      const size = photoSize(w, h);
      pages.push({ kind: 'photo', w: size.w, h: size.h, file: files.length });
      files.push(jpg);
    }
  }
  if (!pages.length) throw new Error('取り込めるページがありませんでした。');
  return { pages, files };
}
