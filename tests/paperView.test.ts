import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layPages, fitScale, fitView, clampView, zoomAt, pageAt, visiblePages } from '../lib/paperView.ts';

const near = (a: number, b: number, e = 0.001) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

// 以前に保存した書き込みの位置がずれないよう、紙の座標（幅1000・ページのすき間10）は変えない
test('PDFのページは、幅を1000にそろえて10あけて縦に並べる', () => {
  const paper = layPages([{ w: 595, h: 842 }, { w: 842, h: 595 }], 1000);
  assert.equal(paper.w, 1000);
  assert.equal(paper.pages[0].y, 0);
  near(paper.pages[0].h, 1415.126);
  near(paper.pages[1].y, 1425.126);
  near(paper.pages[1].h, 706.651);
  assert.equal(paper.h, Math.round(1415.126 + 706.651 + 10));
});

const a4 = { w: 1000, h: 1414, first: 1414 };

test('最初の表示: iPad縦・スマホでは幅いっぱい、パソコンでは大きくしすぎない', () => {
  near(fitScale(a4, { w: 820, h: 1000 }), 0.788);  // 左右16ずつあける（以前と同じ）
  near(fitScale(a4, { w: 375, h: 600 }), 0.363);   // スマホは余白を6に
  near(fitScale(a4, { w: 1920, h: 900 }), 1);      // 縦長の紙は幅1000まで（以前と同じ）
});

test('横長の図面は、全体が画面に入る大きさまで広げる', () => {
  near(fitScale({ w: 1000, h: 707, first: 707 }, { w: 1920, h: 932 }), 900 / 707);
});

test('最初の表示は、上端・左右中央', () => {
  const v = fitView(a4, { w: 1920, h: 900 });
  assert.deepEqual(v, { s: 1, x: 460, y: 16 });
});

test('拡大は、押した場所を動かさない', () => {
  const v = zoomAt({ s: 1, x: 10, y: 20 }, 300, 400, 2.5);
  near((300 - v.x) / v.s, 290);
  near((400 - v.y) / v.s, 380);
});

test('紙が画面の外へ行ってしまわない', () => {
  const box = { w: 800, h: 1000 };
  assert.equal(clampView({ s: 2, x: 500, y: 0 }, a4, box).x, 16);
  assert.equal(clampView({ s: 2, x: -5000, y: 0 }, a4, box).x, 800 - 16 - 2000);
  assert.equal(clampView({ s: 0.5, x: -300, y: 0 }, a4, box).x, 150);          // 紙が細いときは中央
  assert.equal(clampView({ s: 1, x: 0, y: 900 }, a4, box).y, 16);
  assert.equal(clampView({ s: 1, x: 0, y: -9999 }, a4, box).y, 500 - 1414);    // 紙の下端は画面の中ほどまで上げられる
});

// 広い画面では、色や太さの帯が紙の左に浮かぶ（side＝帯に隠れる幅）
test('左に浮かぶ帯の下に、紙が隠れたままにならない', () => {
  const box = { w: 1024, h: 1260, side: 90 }, v = fitView(a4, box);
  near(v.s, 0.902);                                                         // 最初は、帯の右側に幅いっぱい
  assert.equal(v.x, 106);
  assert.equal(clampView({ s: 2, x: 500, y: 0 }, a4, box).x, 106);          // 拡大しても、左端を帯の右まで引き出せる
  assert.equal(clampView({ s: 2, x: -5000, y: 0 }, a4, box).x, 1024 - 16 - 2000);
  assert.equal(clampView({ s: 0.9, x: 500, y: 0 }, a4, box).x, 106);        // 中央に置くと隠れる紙は、中央から帯の右までの間
  assert.equal(clampView({ s: 0.9, x: -500, y: 0 }, a4, box).x, 62);
});

test('帯にかからない紙は、左右中央のまま動かない', () => {
  const box = { w: 1180, h: 717, side: 90 };
  assert.deepEqual(fitView(a4, box), { s: 1, x: 90, y: 16 });
  assert.equal(clampView({ s: 1, x: 500, y: 0 }, a4, box).x, 90);
  assert.equal(clampView({ s: 0.5, x: -500, y: 0 }, a4, box).x, 340);
});

test('画面に見えているページと、いま見ているページ', () => {
  const paper = layPages(Array.from({ length: 5 }, () => ({ w: 100, h: 100 })), 1000);
  const box = { w: 500, h: 500 };
  assert.deepEqual(visiblePages(paper, { s: 0.5, x: 0, y: 0 }, box), [0, 0]);
  assert.deepEqual(visiblePages(paper, { s: 0.5, x: 0, y: -700 }, box), [1, 2]);
  assert.equal(pageAt(paper, { s: 0.5, x: 0, y: -700 }, box), 1);
  assert.equal(pageAt(paper, { s: 0.5, x: 0, y: -900 }, box), 2);
  assert.equal(pageAt(paper, { s: 0.5, x: 0, y: -99999 }, box), 4);
});
