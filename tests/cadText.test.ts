import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EM, fontRule, placeText } from '../lib/cadText.ts';
import { emptyDrawing } from './cad.ts';

// 試し用の字。半角は送り0.8、全角は送りEM（字の大きさは文字の高さを1とする）
const HALF = { adv: 0.8, x0: 0.1, x1: 0.7, p: 0, n: 0, i: 0, m: 0 }, WIDE = { ...HALF, adv: EM, x0: 0.05 * EM, x1: 0.95 * EM };
const FAT = { ...HALF, adv: 1.3, x0: 0, x1: 1.3 };

interface Opt { x?: number; y?: number; h?: number; rot?: number; wf?: number; obl?: number; span?: number; how?: [number, number]; font?: string; sjis?: boolean }
/** 文字を置いたときの、1字ずつの 左下・右下・左上（字の下端0〜上端1の枠） */
function put(s: string, o: Opt = {}) {
  const d = emptyDrawing();
  d.texts = Float64Array.of(o.x ?? 0, o.y ?? 0, o.h ?? 100, o.rot ?? 0, o.wf ?? 1, o.obl ?? 0, o.span ?? 0);
  d.textHow = Uint8Array.of(...(o.how ?? [0, 0]), 0);
  d.info = { ...d.info, strings: [s], fonts: [fontRule(o.font ?? 'TXT')], sjis: o.sjis ?? true, glyphs: Object.fromEntries([...s].map((c) => [c, c === 'W' ? FAT : c === '×' ? { ...HALF, adv: 0.94 } : c.codePointAt(0)! > 0xff && !/[｡-ﾟ]/.test(c) ? WIDE : HALF])) };
  const out: { l: number[]; r: number[]; up: number[] }[] = [];
  placeText(d, 0, (g, [a, b, c, e, x, y]) => {
    const at = (u: number, v: number) => [a * u + c * v + x, b * u + e * v + y];
    out.push({ l: at(g.x0, 0), r: at(g.x1, 0), up: at(g.x0, 1) });
  });
  return out;
}
const near = (a: number, b: number, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}${a} ≒ ${b}`);

test('全角の文字は「高さ×幅の倍率」ずつ進む（社内の図面の枠に収まる幅）', () => {
  const g = put('大梁一覧', { x: 1000, h: 100, wf: 0.9 });
  g.forEach((c, i) => near((c.l[0] + c.r[0]) / 2, 1000 + 90 * (i + 0.5), 1e-9)); // マスのまん中
  assert.ok(g[0].l[0] >= 1000 && g[3].r[0] <= 1000 + 360);
});

test('書体TXTの半角も同じ幅ずつ進み、幅の広い字もとなりに重ならない', () => {
  const g = put('1W2', { h: 100 });
  near(g[2].l[0] - g[0].l[0], 200, 1e-9);
  assert.ok(g[0].r[0] < g[1].l[0] && g[1].r[0] < g[2].l[0]);
  assert.ok(g[0].l[0] >= 0);
});

test('半角カナは半角、「×」は日本語の図面なら全角の幅', () => {
  near(put('ｱｱ')[1].l[0] - put('ｱｱ')[0].l[0], 100, 1e-9);
  const mid = (o: Opt) => { const [a, b, c] = put('1×2', { font: 'ＭＳ ゴシック', ...o }); return [a.l[0], (b.l[0] + b.r[0]) / 2, c.l[0]]; };
  near(mid({ sjis: true })[2] - mid({ sjis: true })[0], 80 + 100, 1e-9); // 半角の送り＋全角1マス
  near(mid({ sjis: false })[2] - mid({ sjis: false })[0], 80 + 94, 1e-9);
});

test('揃え: 左・中央・右と、下・中・上', () => {
  const x = (how: [number, number]) => { const g = put('大梁', { how }); return (g[0].l[0] + g[1].r[0]) / 2; };
  near(x([0, 0]), 100); near(x([1, 0]), 0); near(x([2, 0]), -100); near(x([4, 0]), 0);
  const y = (how: [number, number]) => put('1', { how })[0].l[1];
  near(y([0, 0]), 0); near(y([0, 2]), -50); near(y([0, 3]), -100); near(y([4, 0]), -50);
  assert.ok(y([0, 1]) > 0 && y([0, 1]) < 40);
});

test('傾き・斜体・左右の裏返し', () => {
  const up = put('12', { x: 10, y: 20, rot: 90 });
  near(up[0].l[0], 10, 0); near(up[1].l[1] - up[0].l[1], 100, 0); // 90°は端数なしで真上
  assert.ok(up[0].up[0] < up[0].l[0]);
  const it = put('1', { obl: 45 })[0];
  near(it.up[0] - it.l[0], 100, 1e-9);
  assert.ok(put('12', { wf: -1 })[1].l[0] < 0);
});

test('長さに合わせる文字は、2点の間にちょうど収まる', () => {
  for (const [kind, tall] of [[5, 100], [3, 50]]) { // 5=幅だけ、3=高さも一緒に
    const g = put('大梁一覧', { how: [kind, 0], span: 200 });
    near((g[0].l[0] + g[3].r[0]) / 2, 100); near(g[1].l[0] - g[0].l[0], 50);
    near(g[0].up[1] - g[0].l[1], tall * 0.72, 1e-9);
  }
});

test('縦書き（＠の書体）は、字を起こして上から下へ並べる', () => {
  const g = put('石川', { x: 500, y: 300, rot: 270, how: [1, 2], font: '@ＭＳ 明朝' });
  const mid = g.map((c) => [(c.l[0] + c.r[0]) / 2, (c.l[1] + c.up[1]) / 2]);
  for (const c of g) { near(c.l[1], c.r[1], 1e-9); assert.ok(c.r[0] > c.l[0] && c.up[1] > c.l[1]); } // 起きている
  near(mid[0][0], 500, 1); near(mid[1][0], 500, 1);
  near(mid[0][1] - mid[1][1], 100, 1e-9); // 1字目が上
  // 長音は、書く向きに沿った棒のまま
  const [, bar] = put('カー', { rot: 270, font: '@ＭＳ 明朝' });
  near(bar.l[0], bar.r[0], 1e-9);
});

test('書体の見分け: TXTは半角が等幅。アウトライン書体のファイル名なら、全角も大文字の高さに合わせる', () => {
  assert.deepEqual(fontRule('TXT'), { fixed: true, wide: 1, tate: false });
  assert.deepEqual(fontRule(' txt.shx'), { fixed: true, wide: 1, tate: false });
  assert.deepEqual(fontRule('ＭＳ ゴシック'), { fixed: false, wide: 1, tate: false });
  assert.deepEqual(fontRule('romans.shx'), { fixed: false, wide: 1, tate: false });
  assert.deepEqual(fontRule('msgothic.ttc'), { fixed: false, wide: EM, tate: false });
  assert.deepEqual(fontRule('@ＭＳ 明朝'), { fixed: false, wide: 1, tate: true });
});

test('書体に形の無い字があっても止まらない', () => {
  const d = emptyDrawing();
  d.texts = Float64Array.of(0, 0, 100, 0, 1, 0, 0); d.textHow = Uint8Array.of(1, 0, 0);
  d.info = { ...d.info, strings: ['無'], fonts: [fontRule('TXT')] };
  placeText(d, 0, () => assert.fail());
});
