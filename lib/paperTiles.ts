import type { Area, Drawing, Paper } from './paper.ts';
import { fitScale, visiblePages, type Room, type View } from './paperView.ts';

// 紙の絵の用意。見えているページから順に描き、拡大したら見えている所だけを細かく描き直す。

/** 画面への映し方。ratio は画面1つ分あたりの画素数 */
export interface Screen { view: View; box: Room; ratio: number }

export interface Tiles {
  /** 紙を入れ替える */
  open(paper: Paper | null): void;
  /** いまある絵で、見えている所を描く */
  paint(ctx: CanvasRenderingContext2D): void;
  /** 動きが止まったときに呼ぶ。要らない絵を捨てて、足りない絵を頼む */
  settle(): void;
  /** 字を書き終えたときに呼ぶ。休んでいた続きを描く */
  resume(): void;
}

interface Picture { canvas: HTMLCanvasElement; area: Area; scale: number }
interface Sheet { whole?: Picture; part?: Picture; failed?: boolean }
interface Want { page: number; part: boolean; area: Area; scale: number }

/** writing は字を書いている途中か（その間は紙を描く仕事を休む）、changed は絵が増えたときの知らせ */
export function createTiles(look: () => Screen, writing: () => boolean, changed: () => void): Tiles {
  let paper: Paper | null = null, sheets: Sheet[] = [];
  let job: { drawing: Drawing; want: Want; stopped: boolean } | null = null;
  const waiting: (() => void)[] = [];
  const hold = () => (writing() ? new Promise<void>((go) => { waiting.push(go); }) : null);
  const drop = (picture?: Picture) => { if (picture) picture.canvas.width = 0; };
  const stop = () => { if (job) { job.stopped = true; job.drawing.cancel(); job = null; } };

  function next(sheet: Paper): Want | null {
    const { view, box, ratio } = look(), k = view.s * ratio, [a, b] = visiblePages(sheet, view, box);
    const whole = (i: number): Want | null => {
      if (!sheet.pages[i] || sheets[i].failed) return null;
      const h = sheet.pages[i].h, scale = Math.min(fitScale(sheet, box) * ratio, Math.sqrt(8e6 / (sheet.w * h)));
      return (sheets[i].whole?.scale ?? 0) < scale * 0.95 ? { page: i, part: false, area: { x: 0, y: 0, w: sheet.w, h }, scale } : null;
    };
    for (let i = a; i <= b; i++) { const want = whole(i); if (want) return want; }
    for (let i = a; i <= b; i++) {
      if (sheets[i].failed || k <= (sheets[i].whole?.scale ?? 0) * 1.01) continue;
      const w = Math.round(sheet.w * k), h = Math.round(sheet.pages[i].h * k);
      const x = Math.round(view.x * ratio), y = Math.round((view.y + sheet.pages[i].y * view.s) * ratio);
      const seen = (room: number): Area => {
        const x0 = Math.max(0, Math.floor(-x - room)), y0 = Math.max(0, Math.floor(-y - room));
        const x1 = Math.min(w, Math.ceil(box.w * ratio - x + room)), y1 = Math.min(h, Math.ceil(box.h * ratio - y + room));
        return { x: x0 / k, y: y0 / k, w: (x1 - x0) / k, h: (y1 - y0) / k };
      };
      const need = seen(0), have = sheets[i].part;
      if (need.w <= 0 || need.h <= 0) continue;
      const covered = have && Math.abs(have.scale - k) < 1e-6 && have.area.x <= need.x + 0.01 && have.area.y <= need.y + 0.01
        && have.area.x + have.area.w >= need.x + need.w - 0.01 && have.area.y + have.area.h >= need.y + need.h - 0.01;
      if (!covered) return { page: i, part: true, area: seen(Math.min(box.w, box.h) * ratio * 0.12), scale: k };
    }
    return whole(b + 1) ?? whole(a - 1);
  }

  function feed() {
    if (job || writing() || !paper || !look().box.w) return;
    const sheet = paper, want = next(sheet);
    if (!want) return;
    const failed = () => { if (paper === sheet) { sheets[want.page].failed = true; changed(); } };
    let drawing: Drawing;
    try { drawing = sheet.draw(want.page, want.area, want.scale, hold); } catch { failed(); return; }
    const own = (job = { drawing, want, stopped: false });
    drawing.image.then((canvas) => {
      if (paper !== sheet) { canvas.width = 0; return; }
      const slot = want.part ? 'part' : 'whole';
      drop(sheets[want.page][slot]);
      sheets[want.page][slot] = { canvas, area: want.area, scale: want.scale };
      changed();
    }, () => { if (!own.stopped) failed(); }).finally(() => { if (job === own) { job = null; feed(); } });
  }

  return {
    open(next) {
      stop();
      for (const s of sheets) { drop(s.whole); drop(s.part); }
      paper = next;
      sheets = next ? next.pages.map(() => ({})) : [];
    },
    paint(ctx) {
      const { view, box, ratio } = look();
      if (!paper || !box.w) return;
      const k = view.s * ratio, [a, b] = visiblePages(paper, view, box);
      for (let i = a; i <= b; i++) {
        const p = paper.pages[i], sheet = sheets[i];
        const x = Math.round(view.x * ratio), y = Math.round((view.y + p.y * view.s) * ratio), w = Math.round(paper.w * k), h = Math.round(p.h * k);
        ctx.fillStyle = '#c3cad5';
        ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, y, w, h);
        if (sheet.whole) ctx.drawImage(sheet.whole.canvas, x, y, w, h);
        else {
          ctx.fillStyle = '#94a3b8';
          ctx.font = `${13 * ratio}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(sheet.failed ? 'このページは表示できませんでした' : '読み込み中…', x + w / 2, Math.max(y, 0) + 60 * ratio);
        }
        if (sheet.part) {
          const { canvas, area, scale } = sheet.part, same = Math.abs(scale - k) < 1e-6;
          ctx.drawImage(canvas, x + Math.round(area.x * k), y + Math.round(area.y * k), same ? canvas.width : area.w * k, same ? canvas.height : area.h * k);
        }
      }
    },
    settle() {
      const { view, box, ratio } = look();
      if (!paper || !box.w) return;
      const [a, b] = visiblePages(paper, view, box);
      sheets.forEach((s, i) => {
        if (i < a || i > b) { drop(s.part); s.part = undefined; }
        if (i < a - 2 || i > b + 2) { drop(s.whole); s.whole = undefined; }
      });
      if (job && (job.want.part ? Math.abs(job.want.scale - view.s * ratio) > 1e-6 : job.want.page < a - 1 || job.want.page > b + 1)) stop();
      feed();
    },
    resume() {
      for (const go of waiting.splice(0)) go();
      feed();
    },
  };
}
