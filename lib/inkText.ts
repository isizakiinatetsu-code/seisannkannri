import { anchored, cos, outOf, sin } from './frame.ts';
import type { TextStroke } from './ink.ts';
import type { View } from './paperView.ts';

// 文字を組む（折り返し・枠の大きさ）のと、入力欄。
// 入力欄（HTML）とキャンバスで見た目が変わらないよう、どちらも FINE 倍の大きさで組んで縮める。

export const FINE = 4;
export const LINE = 1.4; // 行の高さ（文字の大きさに対する割合）
const FACE = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, "Yu Gothic", sans-serif';
export const fontOf = (z: number, bold?: 1) => `${bold ? 700 : 400} ${z}px ${FACE}`;
/** 地の端と文字の間 */
export const padOf = (s: TextStroke) => (s.n ? s.z * 0.5 : s.bg ? s.z * 0.25 : 0);

let mirror: HTMLDivElement | null = null;

/** ブラウザに折り返させて、行ごとの文字と幅を読み取る（禁則も入力欄と同じになる） */
function broken(s: TextStroke, width: number, full: boolean): { rows: string[]; w: number } {
  if (!mirror) {
    mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere';
    document.body.append(mirror);
  }
  const node = document.createTextNode(`${s.s}\u200b`), range = document.createRange(), rows: string[] = [];
  mirror.style.font = fontOf(s.z * FINE, s.b);
  mirror.style.lineHeight = `${LINE}`;
  mirror.style.width = full ? `${width * FINE}px` : 'max-content';
  mirror.style.maxWidth = `${width * FINE}px`;
  mirror.replaceChildren(node);
  let row = '', top = NaN;
  for (let i = 0; i < s.s.length;) {
    const n = (s.s.codePointAt(i) ?? 0) > 0xffff ? 2 : 1, c = s.s.slice(i, i + n);
    if (c === '\n') { rows.push(row); row = ''; top = NaN; i += n; continue; }
    range.setStart(node, i);
    range.setEnd(node, i + n);
    const rects = range.getClientRects(), y = rects.length ? rects[rects.length - 1].top : top;
    if (y - top > s.z * FINE * 0.7) { rows.push(row); row = ''; }
    row += c;
    top = y;
    i += n;
  }
  return { rows: [...rows, row].map((r) => r.trimEnd()), w: mirror.getBoundingClientRect().width / FINE };
}

/** 折り返して、行と枠の大きさを決める。左上の角は動かさない。room は、幅を決めていない文字が広がれる幅 */
export function lay(s: TextStroke, room: number): TextStroke {
  const pad = padOf(s) * 2, fixed = !!(s.n || s.own), most = Math.max(s.z * 2, room);
  const { rows, w } = broken(s, (fixed ? s.f[2] : most) - pad, fixed), tall = rows.length * s.z * LINE + pad;
  return { ...s, r: rows, f: anchored(s.f, -1, -1, fixed ? s.f[2] : Math.min(most, w + pad + 1.5), s.n ? Math.max(s.f[3], tall) : tall) };
}

export interface TextInput {
  /** いまの内容（折り返し済み） */
  now(): TextStroke;
  /** 色・大きさなどを替える */
  set(next: TextStroke): void;
  /** 紙の移動・拡大に合わせる */
  place(view: View): void;
  rect(): DOMRect;
  close(): void;
}

/**
 * 入力欄を開く。iPadでキーボードが出るように、押した指やペンを離したときの処理の中で呼ぶこと。
 * 欄の外をさわっても閉じない（色や大きさを替えながら打てるように）。閉じるのは呼んだ側。
 */
export function openText(parent: HTMLElement, first: TextStroke, room: number, view: View, on: { input(): void; done(): void }): TextInput {
  const el = document.createElement('textarea'), page = { x: window.scrollX, y: window.scrollY };
  el.value = first.s;
  el.placeholder = '文字を入力';
  el.setAttribute('aria-label', first.n ? '付箋の文字' : '文字');
  el.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;box-sizing:border-box;margin:0;border:0;resize:none;overflow:hidden;'
    + 'background:transparent;border-radius:0;white-space:pre-wrap;overflow-wrap:anywhere;caret-color:#2563eb;-webkit-user-select:text;user-select:text;touch-action:auto;z-index:5';
  let s = first, at = view;

  function draw() {
    const { f, z } = s, k = at.s / FINE, c = cos(f[4]) * k, d = sin(f[4]) * k, nw = outOf(f, -f[2] / 2, -f[3] / 2);
    const wide = s.s || s.n || s.own ? f[2] : Math.max(f[2], z * 5.6); // 何も打っていない間は、案内の文字が入る幅
    el.style.font = fontOf(z * FINE, s.b);
    el.style.lineHeight = `${LINE}`;
    el.style.color = s.c;
    el.style.padding = `${padOf(s) * FINE}px`;
    el.style.width = `${wide * FINE}px`;
    el.style.height = `${f[3] * FINE}px`;
    el.style.outline = `${1.5 / k}px dashed #2563eb`;
    el.style.outlineOffset = `${(s.bg ? 0 : 4) / k}px`;
    el.style.transform = `matrix(${c},${d},${-d},${c},${nw.x * at.s + at.x},${nw.y * at.s + at.y})`;
  }
  el.addEventListener('input', () => { s = lay({ ...s, s: el.value }, room); draw(); on.input(); });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation(); // 打っている間は、画面のほうの「戻す」「消す」を働かせない
    if (!e.isComposing && (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))) { e.preventDefault(); on.done(); }
  });
  draw();
  parent.append(el);
  el.focus({ preventScroll: true });
  el.setSelectionRange(el.value.length, el.value.length);
  return {
    now: () => s,
    set(next) {
      s = lay({ ...next, s: el.value }, room);
      draw();
      if (!(document.activeElement instanceof HTMLInputElement)) el.focus({ preventScroll: true }); // 色を選ぶ小窓を閉じてしまわないように
    },
    place(next) { at = next; draw(); },
    rect: () => el.getBoundingClientRect(),
    close() {
      el.remove();
      window.scrollTo(page.x, page.y); // iPadは、キーボードを出すときに後ろの画面をずらすことがある
    },
  };
}
