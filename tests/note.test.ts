import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LineStroke, Stroke } from '../lib/ink.ts';
import { align, dxfPageSize, linesOf, pagesOr, paperSize, photoSize, splitInk, stackPages, titleOr, unsaved, type Held, type PageRow } from '../lib/note.ts';

const page = (id: number, rev = 0, wide = false): PageRow => ({ id, kind: 'grid', file: null, file_page: null, w: wide ? 297 : 210, h: wide ? 210 : 297, color: 'white', rev });
const line = (x: number, y: number): LineStroke => ({ t: 'p', c: '#111111', w: 2, k: 'ball', pts: [[x, y], [x + 10.25, y + 4.5]] });
/** ノートを開いたところ。ink は、ページのID → ページの中の位置で書いた書き込み */
const opened = (rows: PageRow[], ink: Record<number, Stroke[]> = {}) => {
  const r = align([], rows, new Map(Object.entries(ink).map(([id, s]) => [Number(id), s])), []);
  return { held: r.held, now: r.again([]) };
};
const texts = (list: readonly Stroke[]) => list.map((s) => JSON.stringify(s));
/** サーバーに送る形 */
const sent = (held: Held[], now: Stroke[]) => unsaved(held, now).map(({ row, strokes }) => ({ id: row.id, rev: row.rev, strokes }));

// ---- 用紙 ----
test('方眼は5mmおき、罫線は7mmおき、無地は線なし。紙の端には引かない', () => {
  const grid = linesOf('grid', 210, 297);
  assert.deepEqual([grid.down[0], grid.down.at(-1), grid.down.length], [5, 205, 41]);
  assert.deepEqual([grid.across[0], grid.across.at(-1), grid.across.length], [5, 295, 59]);
  const ruled = linesOf('ruled', 210, 297);
  assert.deepEqual(ruled.down, []);
  assert.equal(ruled.across[1] - ruled.across[0], 7);
  assert.ok(ruled.across[0] >= 15 && ruled.across.at(-1)! <= 290, '上に題名を書く余白をとる');
  assert.deepEqual(linesOf('plain', 210, 297), { across: [], down: [] });
});

test('ドット方眼は方眼と同じマスの位置、罫線(幅大)は10mmおき', () => {
  assert.deepEqual(linesOf('dot', 210, 297), linesOf('grid', 210, 297)); // 点は方眼のマスの位置に打つ
  const wide = linesOf('ruledW', 210, 297);
  assert.deepEqual(wide.down, []);
  assert.equal(wide.across[1] - wide.across[0], 10);
  assert.ok(wide.across[0] >= 15 && wide.across.at(-1)! <= 290, '上に題名を書く余白をとる');
});

test('紙サイズは縦向きの寸法。よこは幅と高さを入れ替える', () => {
  assert.deepEqual(paperSize('a4', false), { w: 210, h: 297 });
  assert.deepEqual(paperSize('a3', false), { w: 297, h: 420 });
  assert.deepEqual(paperSize('a3', true), { w: 420, h: 297 });
  assert.deepEqual(paperSize('a5', false), { w: 148, h: 210 });
  assert.deepEqual(paperSize('b4', false), { w: 257, h: 364 });
  assert.deepEqual(paperSize('b5', false), { w: 182, h: 257 });
});

test('足すページの色は、白かうすい黄色だけ。無ければ白とみなす。新しい種類も受け取る', () => {
  assert.ok(pagesOr([{ kind: 'dot', w: 210, h: 297, color: 'yellow' }], []), 'ドット＋黄色');
  assert.ok(pagesOr([{ kind: 'ruledW', w: 210, h: 297 }], []), '罫線(幅大)も種類として受け取る');
  assert.ok(pagesOr([{ kind: 'grid', w: 210, h: 297 }], []), '色が無くても受け取る（白とみなす）');
  assert.equal(pagesOr([{ kind: 'grid', w: 210, h: 297, color: 'blue' }], []), null, '知らない色は断る');
});

test('写真のページは、縦長ならA4の幅、横長ならA4よこの幅にする', () => {
  assert.deepEqual(photoSize(3000, 4000), { w: 210, h: 280 });
  assert.deepEqual(photoSize(4000, 3000), { w: 297, h: 222.8 });
});

test('DXFのページは図面の縦横比を保ち、長辺を420mmに。細長い図面も範囲(10〜5000mm)に収める', () => {
  assert.deepEqual(dxfPageSize(1000, 500), { w: 420, h: 210 });  // よこ長：長辺420、短辺はその半分
  assert.deepEqual(dxfPageSize(500, 1000), { w: 210, h: 420 });  // たて長
  assert.deepEqual(dxfPageSize(1000, 1000), { w: 420, h: 420 });  // 正方形
  const thin = dxfPageSize(100000, 500);  // 200:1 の極端に細長い図面
  assert.ok(thin.w >= 10 && thin.w <= 5000 && thin.h >= 10 && thin.h <= 5000, '両辺とも範囲に収める');
  assert.deepEqual(dxfPageSize(0, 0), { w: 420, h: 420 });  // 大きさが取れないときも落ちない
});

// ---- 積み方 ----
test('ページは縦に積む。位置は必ず整数にする（行き来しても書き込みの値が変わらないように）', () => {
  const sheet = stackPages([page(1), page(2, 0, true), { ...page(3), w: 215.9, h: 279.4 }]);
  assert.deepEqual(sheet.pages, [{ y: 0, h: 1414 }, { y: 1424, h: 707 }, { y: 2141, h: 1294 }]);
  assert.equal(sheet.w, 1000);
});

test('書いた物は、真ん中があるページの物になる', () => {
  const { pages } = stackPages([page(1), page(2)]);
  const across = line(50, 1410);  // 1ページ目の下の端から、すき間に少しはみ出した線
  const lists = splitInk(pages, [line(10, 20), line(10, 1500), across, line(30, -40)]);
  assert.deepEqual(lists.map((l) => l.length), [3, 1]);
  assert.equal(lists[0][1], across);
});

// ---- 開く・送る ----
test('開くと、各ページの書き込みがそのページの位置に来る。何も書いていなければ、送る物は無い', () => {
  const { held, now } = opened([page(7, 2), page(9, 1)], { 7: [line(100, 200)], 9: [line(100.25, 200.5)] });
  assert.deepEqual(now, [line(100, 200), line(100.25, 1624.5)]);
  assert.deepEqual(sent(held, now), []);
});

test('送るのは変わったページだけ。書き込みは、ページの中の位置に直す', () => {
  const { held, now } = opened([page(7, 2), page(9, 1)], { 7: [line(100, 200)], 9: [line(1, 2)] });
  const next = [...now, line(33.33, 1424 + 77.77)];
  assert.deepEqual(sent(held, next), [{ id: 9, rev: 1, strokes: [line(1, 2), line(33.33, 77.77)] }]);
});

test('物を隣のページへ動かしたら、両方のページをまとめて送る', () => {
  const { held, now } = opened([page(7), page(9)], { 7: [line(100, 200)] });
  assert.deepEqual(sent(held, [line(100, 1624)]).map((p) => [p.id, p.strokes.length]), [[7, 0], [9, 1]]);
  assert.equal(now.length, 1);
});

test('重なりの順だけを変えたときも送る', () => {
  const { held, now } = opened([page(7, 1)], { 7: [line(1, 1), line(2, 2)] });
  assert.equal(sent(held, [now[1], now[0]]).length, 1);
});

// ---- ページを足す・動かす・消す ----
test('ページを間に足すと、後ろのページの書き込みだけが下がる。保存していない分も「戻す」の控えも、いっしょに動く', () => {
  const { held, now } = opened([page(1, 1), page(2, 1)], { 1: [line(5, 5)], 2: [line(6, 6)] });
  const mine = line(8, 1424 + 8), r = align(held, [page(1, 1), page(3), page(2, 1)], new Map(), [...now, mine]);
  const list = r.again([...now, mine]);
  assert.equal(list[0], now[0], '動かないページの線は、そのままの物');
  assert.deepEqual(list.slice(1), [line(6, 2848 + 6), line(8, 2848 + 8)]);
  assert.equal(r.again(now)[1], list[1], '同じ線は、どの控えの中でも同じ物になる');
  assert.deepEqual(r.from, [0, -1, 1]);
  assert.deepEqual(sent(r.held, list), [{ id: 2, rev: 1, strokes: [line(6, 6), line(8, 8)] }]);
});

test('並べ替えても、中身は送り直さない', () => {
  const { held, now } = opened([page(1, 1), page(2, 1, true), page(3)], { 1: [line(5, 5)], 2: [line(6, 6)] });
  const r = align(held, [page(2, 1, true), page(3), page(1, 1)], new Map(), now), list = r.again(now);
  assert.deepEqual(texts(list).sort(), texts([line(6, 6), line(5, 717 + 1424 + 5)]).sort());
  assert.deepEqual(sent(r.held, list), []);
  assert.deepEqual(r.from, [1, 2, 0]);
});

test('ページを消すと、そのページの書き込みも消える', () => {
  const { held, now } = opened([page(1, 1), page(2, 1)], { 1: [line(5, 5)], 2: [line(6, 6)] });
  const r = align(held, [page(2, 1)], new Map(), now);
  assert.deepEqual(r.again(now), [line(6, 6)]);
});

// ---- 別の端末と同じページを書いたとき ----
test('別の端末で足した分・消した分を混ぜる。自分がまだ送っていない分は残り、次に送る', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1), line(2, 2)] }), mine = line(9, 9);
  const theirs = [line(2, 2), line(3, 3)]; // (1,1) を消して、(3,3) を足した
  const r = align(held, [page(1, 6)], new Map([[1, theirs]]), [...now, mine]);
  const list = r.again([...now, mine]);
  assert.deepEqual(list, [line(2, 2), mine, line(3, 3)]);
  assert.equal(list[0], now[1]);
  const [send] = sent(r.held, list);
  assert.equal(send.rev, 6);
  assert.deepEqual(send.strokes, list);
});

test('自分が何も書いていなければ、別の端末の分を受け取るだけで、送り返さない', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1)] });
  const r = align(held, [page(1, 5)], new Map([[1, [line(1, 1), line(3, 3)]]]), now);
  assert.deepEqual(sent(r.held, r.again(now)), []);
});

test('自分が消した物は、別の端末の分を混ぜても戻ってこない', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1), line(2, 2)] });
  const r = align(held, [page(1, 5)], new Map([[1, [line(1, 1), line(2, 2), line(3, 3)]]]), [now[1]]);
  assert.deepEqual(r.again([now[1]]), [line(2, 2), line(3, 3)]);
});

test('混ぜたあとに「戻す」を押しても、別の端末の分は消えない', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1)] }), mine = line(9, 9);
  const r = align(held, [page(1, 5)], new Map([[1, [line(1, 1), line(3, 3)]]]), [...now, mine]);
  assert.deepEqual(r.again(now), [line(1, 1), line(3, 3)]); // now は、自分の線を書く前の控え
});

test('保存はできていたのに返事が届かなかったとき、同じ線を二重にしない', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1)] }), mine = line(9, 9);
  const r = align(held, [page(1, 5)], new Map([[1, [line(1, 1), line(9, 9)]]]), [...now, mine]);
  const list = r.again([...now, mine]);
  assert.deepEqual(list, [line(1, 1), mine]);
  assert.deepEqual(sent(r.held, list), []);
});

test('サーバーで項目の並び順が入れ替わっていても、同じ線と見分ける', () => {
  const { held, now } = opened([page(1, 4)], { 1: [line(1, 1)] });
  const turned = Object.fromEntries(Object.entries(line(1, 1)).reverse()) as unknown as Stroke;
  const r = align(held, [page(1, 5)], new Map([[1, [turned]]]), now);
  assert.equal(r.again(now)[0], now[0]);
});

// ---- 受け取る値の確かめ ----
test('足すページは、種類・大きさ・ファイルの番号が正しいものだけ受け取る', () => {
  const ok = [{ kind: 'grid', w: 210, h: 297 }, { kind: 'pdf', w: 420, h: 297, file: 0, page: 3 }, { kind: 'photo', w: 210, h: 280, file: 1 }];
  assert.deepEqual(pagesOr(ok, ['pdf', 'jpg']), ok);
  const no = (p: unknown, files: ('pdf' | 'jpg')[] = ['pdf', 'jpg']) => assert.equal(pagesOr(p, files), null, JSON.stringify(p));
  no([]);
  no(null);
  no({ length: 1 });
  no([{ kind: 'lined', w: 210, h: 297 }]);
  no([{ kind: 'grid', w: 0, h: 297 }]);
  no([{ kind: 'grid', w: 210, h: 1e9 }]);
  no([{ kind: 'grid', w: '210', h: 297 }]);
  no([{ kind: 'pdf', w: 210, h: 297, file: 1, page: 1 }]);           // 1番目はPDFではない
  no([{ kind: 'pdf', w: 210, h: 297, file: 0 }]);                    // 何ページ目か無い
  no([{ kind: 'photo', w: 210, h: 297, file: 2 }]);                  // そんなファイルは無い
  no(Array.from({ length: 2001 }, () => ok[0]));
});

test('資料のDXFから作ったページは、下絵の画像(jpg)＋取り込み元の資料IDが要る', () => {
  const ok = [{ kind: 'dxf', w: 297, h: 210, file: 0, source: 42 }];
  assert.deepEqual(pagesOr(ok, ['jpg']), ok, 'jpgの下絵＋資料IDなら受け取る');
  const no = (p: unknown, files: ('pdf' | 'jpg')[] = ['jpg']) => assert.equal(pagesOr(p, files), null, JSON.stringify(p));
  no([{ kind: 'dxf', w: 297, h: 210, file: 0 }]);                    // 取り込み元の資料IDが無い
  no([{ kind: 'dxf', w: 297, h: 210, source: 42 }]);                // 下絵のファイルが無い
  no([{ kind: 'dxf', w: 297, h: 210, file: 0, source: 42 }], ['pdf']); // 下絵がjpgでない
  no([{ kind: 'dxf', w: 297, h: 210, file: 0, source: 0 }]);        // 資料IDが0
  no([{ kind: 'dxf', w: 297, h: 210, file: 0, source: 1.5 }]);      // 資料IDが整数でない
});

test('ノートの名前は、前後の空白を除いて80文字まで。空なら受け取らない', () => {
  assert.equal(titleOr('  打合せ　メモ \n'), '打合せ　メモ');
  assert.equal(titleOr('あ'.repeat(100))?.length, 80);
  assert.equal(titleOr('　 '), null);
  assert.equal(titleOr(12), null);
});
