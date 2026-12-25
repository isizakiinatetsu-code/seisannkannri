// jsPDF の標準フォントには日本語が無く、doc.text だと文字化けする。
// 文字を画像に描いて貼る（フォントファイルを配らずに済み、端末の日本語フォントで出る）。
import type { jsPDF } from 'jspdf';

const PX_PER_MM = 12; // 約300dpi

/** (x, y)=左上[mm] に1行の文字を置く。maxW を超える長さは、横幅に収まるまで縮める。 */
export function addTextImage(doc: jsPDF, text: string, x: number, y: number, heightMm: number, maxW: number): void {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const h = Math.round(heightMm * PX_PER_MM);
  const font = `${Math.round(h * 0.78)}px sans-serif`;
  ctx.font = font;
  canvas.width = Math.max(1, Math.ceil(ctx.measureText(text).width));
  canvas.height = h;
  // 大きさを変えると描画の設定が消えるので、設定し直す
  ctx.font = font;
  ctx.fillStyle = '#111827';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, h / 2);
  const scale = Math.min(1, maxW / (canvas.width / PX_PER_MM));
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', x, y, (canvas.width / PX_PER_MM) * scale, heightMm * scale);
}
