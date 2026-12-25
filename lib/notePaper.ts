import { bgOf, linesOf, stackPages, type PageRow } from './note.ts';
import { openPaper, type Area, type Drawing, type Paper } from './paper.ts';

// ノートの「紙」。方眼・罫線・無地のページと、取り込んだPDF・写真のページを、1枚につないで扱う。
// 書き込みの面（inkBoard）は、資料や伝票と同じこの Paper を受け取るので、書き味・拡大・PDF書き出しが全部同じになる。
// PDF・写真は、そのページを初めて描くときに一度だけ開き、ページを並べ替えても開き直さないよう控えておく。

const W = 1000; // note.ts・paper.ts と同じ論理幅（保存済みの書き込みの基準）
const LINE = '#c7d2e0'; // 罫線の色（薄い青灰）
const DOT = '#aeb9ca';  // ドット方眼の点の色（罫線より少し濃い灰）
const LINE_MM = 0.15;   // 罫線の太さ（mm）

function blank(area: Area, scale: number, bg = '#ffffff'): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(area.w * scale));
  canvas.height = Math.max(1, Math.round(area.h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('この端末ではノートを表示できませんでした');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/** 白紙ページ（方眼・ドット方眼・罫線・無地）に線や点を引く。area はページ内の論理座標、hi はページの論理高さ */
function ruled(ctx: CanvasRenderingContext2D, area: Area, scale: number, row: PageRow, hi: number) {
  const { across, down } = linesOf(row.kind, row.w, row.h);
  if (!across.length && !down.length) return;
  const perX = W / row.w, perY = hi / row.h;
  ctx.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  if (row.kind === 'dot') { // ドット方眼：マスの交点に点を打つ（見えている範囲だけ）
    const r = Math.max(0.6 / scale, 0.35 * perX), [x0, x1, y0, y1] = [area.x, area.x + area.w, area.y, area.y + area.h];
    ctx.fillStyle = DOT;
    for (const y of across) { const ly = y * perY; if (ly < y0 - 2 || ly > y1 + 2) continue;
      for (const x of down) { const lx = x * perX; if (lx < x0 - 2 || lx > x1 + 2) continue; ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.fill(); } }
    return;
  }
  ctx.strokeStyle = LINE;
  ctx.lineWidth = Math.max(0.5 / scale, LINE_MM * perX); // 縮小してもかすれず、拡大しても太くなりすぎない
  ctx.beginPath();
  for (const y of across) { const ly = y * perY; ctx.moveTo(0, ly); ctx.lineTo(W, ly); }
  for (const x of down) { const lx = x * perX; ctx.moveTo(lx, 0); ctx.lineTo(lx, hi); }
  ctx.stroke();
}

/** ページの並びから、1枚につないだ紙を作る。rows は順番どおり */
export function notePaper(rows: PageRow[]): Paper {
  const stacked = stackPages(rows);
  const opened = new Map<string, Promise<Paper>>(); // 取り込んだファイル → 開いた紙（使い回す）
  const fileOf = (name: string) => { let p = opened.get(name); if (!p) opened.set(name, (p = openPaper(`/slips/${name}`))); return p; };

  return {
    ...stacked,
    mm: rows.map((r) => ({ w: r.w, h: r.h })),
    real: true,
    draw(page, area, scale, hold): Drawing {
      const row = rows[page], hi = stacked.pages[page].h;
      if ((row.kind === 'pdf' || row.kind === 'photo' || row.kind === 'dxf') && row.file) {
        // 取り込んだPDF・写真・DXF（下絵の画像）。開けるまで白紙を出し、開けたらそのページを描く
        const { canvas } = blank(area, scale);
        let stop: (() => void) | null = null, dead = false;
        const image = (async () => {
          const paper = await fileOf(row.file!);
          if (dead) return canvas;
          const d = paper.draw((row.file_page ?? 1) - 1, area, scale, hold);
          stop = d.cancel;
          return d.image;
        })();
        return { image, cancel: () => { dead = true; stop?.(); } };
      }
      const { canvas, ctx } = blank(area, scale, bgOf(row.color));
      ruled(ctx, area, scale, row, hi);
      return { image: Promise.resolve(canvas), cancel() {} };
    },
    close() { for (const p of opened.values()) void p.then((paper) => paper.close()).catch(() => {}); },
  };
}
