import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCrowded, nearbyMarks, placePoint, snapAt, snapIndexOf, undoPoint, type Snap } from '../lib/cadSnap.ts';
import { measureText, type MeasureMode } from '../lib/cadMeasure.ts';
import { buildDrawing } from '../lib/dxfBuild.ts';
import { FONT, bytesOf, dxf, ent, type Sheet } from './cad.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≒ ${b}`);
const line = (x1: number, y1: number, x2: number, y2: number, ...more: (string | number)[]) => ent('LINE', 10, x1, 20, y1, 11, x2, 21, y2, ...more);
const circle = (x: number, y: number, r: number) => ent('CIRCLE', 10, x, 20, y, 40, r);
// 画面と同じく、DXF → 準備した図面 → 吸い付く相手 の順に作る
const indexOf = (sheet: Sheet) => snapIndexOf(buildDrawing(bytesOf(dxf(sheet)), FONT));
const index = (...body: string[]) => indexOf({ body });
const at = (ix: ReturnType<typeof index>, x: number, y: number, mode: MeasureMode = 'dist', placed: Snap[] = [], tol = 10) =>
  snapAt(ix, { x, y }, tol, mode, placed)!;
// 画面と同じ手順で、押した所の並びから点を置く / 測った文字を出す
const place = (ix: ReturnType<typeof index>, mode: MeasureMode, ...taps: [number, number][]) =>
  taps.reduce<Snap[]>((pts, [x, y]) => placePoint(pts, at(ix, x, y, mode, pts), mode, 10), []);
const measure = (ix: ReturnType<typeof index>, mode: MeasureMode, ...taps: [number, number][]) => {
  const pts = place(ix, mode, ...taps);
  return measureText({ mode, points: pts, circle: pts[0]?.circle });
};

test('線の端に吸い付く。離れていれば吸い付かない', () => {
  const ix = index(line(0, 0, 1000, 0));
  assert.deepEqual([at(ix, 4, 3).kind, at(ix, 4, 3).x, at(ix, 4, 3).y], ['end', 0, 0]);
  assert.deepEqual([at(ix, 500, 50).kind, at(ix, 500, 50).x, at(ix, 500, 50).y], ['free', 500, 50]);
});

test('線どうしの交わりに吸い付く（線の端が無くてもよい）', () => {
  const ix = index(line(0, 0, 1000, 0), line(400, -500, 400, 500));
  const s = at(ix, 406, 5);
  assert.equal(s.kind, 'cross');
  near(s.x, 400); near(s.y, 0);
  // 届いていない線どうしの延長上には吸い付かない
  assert.equal(at(index(line(0, 0, 300, 0), line(400, 100, 400, 500)), 400, 0).kind, 'free');
});

test('近くに点が2つあれば、押した所に近いほうを選ぶ', () => {
  const ix = index(line(0, 0, 0, 1000), line(8, 0, 8, 1000));
  near(at(ix, 1, 1).x, 0);
  near(at(ix, 7, 1).x, 8);
});

test('円・円弧の中心と、円弧の端に吸い付く', () => {
  const ix = index(circle(0, 0, 100), ent('ARC', 10, 1000, 20, 0, 40, 200, 50, 0, 51, 90));
  assert.equal(at(ix, 3, 3).kind, 'center');
  const e = at(ix, 1203, 4);
  assert.equal(e.kind, 'end'); near(e.x, 1200); near(e.y, 0);
  near(at(ix, 1003, 197).y, 200);
});

test('ブロックの中身は、置かれた位置・倍率・回転・裏返しに合わせる。基準点そのものには吸い付かない', () => {
  const put = (...more: number[]) => indexOf({ blocks: { B: [line(100, 0, 200, 0)] }, body: [ent('INSERT', 2, 'B', 10, 5000, 20, 0, ...more)] });
  const turned = at(put(41, 2, 42, 2, 50, 90), 5000, 402);
  assert.equal(turned.kind, 'end'); near(turned.x, 5000); near(turned.y, 400);
  assert.equal(at(put(), 5000, 0).kind, 'free');
  // 裏返し（押し出し方向が-Z）は、画面の表示と同じく左右が反対になる
  near(at(put(210, 0, 220, 0, 230, -1), -5203, 0).x, -5200);
});

test('画面に出ていない図形には吸い付かない（隠した図形・消してある画層）', () => {
  const ix = indexOf({
    layers: [['off', 62, -7], ['ice', 62, 7, 70, 1], ['on', 62, 7]],
    body: [line(0, 0, 10, 0, 60, 1), line(1000, 0, 1010, 0, 8, 'off'), line(2000, 0, 2010, 0, 8, 'ice'), line(3000, 0, 3010, 0, 8, 'on')],
  });
  for (const x of [0, 1000, 2000]) assert.equal(at(ix, x, 0).kind, 'free', `${x}`);
  assert.equal(at(ix, 3000, 0).kind, 'end');
});

test('寸法: 線の途中を押すと、直前の点からまっすぐ下ろした所（垂線）に付く', () => {
  const ix = index(line(0, 0, 1000, 0), line(0, 250, 1000, 250));
  const a = at(ix, 300, 2);
  assert.equal(a.kind, 'online');
  const b = at(ix, 640, 252, 'dist', [a]);
  assert.equal(b.kind, 'perp'); near(b.x, 300); near(b.y, 250);
  assert.equal(measure(ix, 'dist', [300, 2], [640, 252]), '250');
});

test('寸法: ずれて並ぶ平行な線どうしは、延長した所まで垂線を下ろして間隔を出す', () => {
  const ix = index(line(0, 0, 1000, 0), line(3000, 250, 4000, 250));
  assert.equal(measure(ix, 'dist', [500, 0], [3500, 250]), '250');
});

test('寸法: 平行でない線で垂線の足が線の外に出るときは、押した所をそのまま使う', () => {
  const ix = index(line(0, 0, 1000, 0), line(3000, 0, 3000, 1000));
  const a = at(ix, 500, 1); // 足は (3000, 0)＝線の端なので垂線になる
  assert.equal(at(ix, 3000, 500, 'dist', [a]).kind, 'perp');
  const far = index(line(0, 0, 1000, 0), line(3000, 500, 3000, 1000)); // 足 (3000,0) は線の外
  const s = at(far, 3000, 700, 'dist', [at(far, 500, 1)]);
  assert.equal(s.kind, 'online'); near(s.y, 700);
});

test('寸法: 同じ線の端から途中までも測れる（0にならない）', () => {
  const ix = index(line(0, 0, 1000, 0));
  assert.equal(measure(ix, 'dist', [0, 0], [600, 3]), '600');
});

test('寸法: 線が無い所では、ほぼ水平・垂直なら揃える', () => {
  const ix = index(line(0, 0, 1000, 0));
  const a = at(ix, 0, 0);
  assert.equal(at(ix, 20, 3000, 'dist', [a]).kind, 'ortho-v');
  assert.equal(at(ix, 1500, 1500, 'dist', [a]).kind, 'free');
});

test('寸法以外では、垂線や水平垂直への吸い付きで点を動かさない', () => {
  const ix = index(line(0, 0, 1000, 20), line(0, 300, 1000, 300));
  const a = at(ix, 100, 2, 'horiz');
  for (const mode of ['horiz', 'vert', 'slope', 'angle'] as const) {
    const s = at(ix, 700, 302, mode, [a]);
    assert.equal(s.kind, 'online', mode); near(s.x, 700);
  }
});

test('続けて測るとき、終わった計測の点を基準にしない', () => {
  const ix = index(line(0, 0, 1000, 0), line(0, 250, 1000, 250));
  const pts = place(ix, 'dist', [300, 0], [640, 250]);
  assert.equal(pts.length, 2);
  const third = place(ix, 'dist', [300, 0], [640, 250], [800, 2]);
  assert.equal(third.length, 1);
  near(third[0].x, 800); // 押した所のまま
});

// 75°で交わる2本の線。交点までは届いていない
const deg = (d: number, r: number) => [r * Math.cos((d * Math.PI) / 180), r * Math.sin((d * Math.PI) / 180)] as [number, number];
test('角度: 線を2本押すだけで測れる（交点まで届いていなくてもよい）', () => {
  const ix = index(line(100, 0, 2000, 0), line(...deg(75, 100), ...deg(75, 2000)));
  assert.equal(measure(ix, 'angle', [900, 3], deg(75, 1200)), '75.0°');
  // 反対側どうしを押せば、その側の角度になる
  const x = index(line(-2000, 0, 2000, 0), line(...deg(75, -2000), ...deg(75, 2000)));
  assert.equal(measure(x, 'angle', [-900, 0], deg(75, 1200)), '105.0°');
});

test('角度: 端→頂点→もう一方の線の途中、の3回でも正しく測れる', () => {
  const ix = index(line(0, 0, 2000, 0), line(0, 0, ...deg(37, 2000)));
  assert.equal(measure(ix, 'angle', [2000, 0], [0, 0], deg(37, 1100)), '37.0°');
  assert.equal(measure(ix, 'angle', [900, 0], [0, 0], deg(37, 1100)), '37.0°');
  // 頂点が線の交わり（端ではない）でも測れる
  const x = index(line(-2000, 0, 2000, 0), line(...deg(37, -2000), ...deg(37, 2000)));
  assert.equal(measure(x, 'angle', [900, 0], [2, 1], deg(37, 1100)), '37.0°');
});

test('角度: 平行な線を2本押しても終わりにせず、3点目を待つ', () => {
  const ix = index(line(0, 0, 1000, 0), line(0, 250, 1000, 250));
  assert.equal(place(ix, 'angle', [500, 0], [500, 250]).length, 2);
});

test('角度: 線の端の近くを押して端に吸い付いても、2本押すだけで測れる', () => {
  const ix = index(line(100, 0, 2000, 0), line(...deg(75, 100), ...deg(75, 2000)));
  assert.equal(measure(ix, 'angle', [2000, 0], deg(75, 2000)), '75.0°');
  // 2本目の端が1本目の線に触れている所は頂点。3点目を待つ
  const t = index(line(-2000, 0, 2000, 0), line(0, 3, ...deg(75, 2000)));
  assert.equal(place(t, 'angle', [900, 0], [0, 3]).length, 2);
});

test('角度: 押した所の近くに別の線との交わりがあっても、押した線を使う', () => {
  const ix = index(line(100, 0, 2000, 0), line(...deg(75, 100), ...deg(75, 2000)), line(905, -500, 905, 500), line(0, 1160, 700, 1160));
  assert.equal(at(ix, 900, 2, 'angle').kind, 'online');
  assert.equal(measure(ix, 'angle', [900, 2], deg(75, 1200)), '75.0°');
  // 穴の中心どうしの角度も測れる（中心は線より優先）
  const holes = index(circle(1000, 0, 11), line(980, 0, 1020, 0), line(0, 0, 0, 50), circle(0, 500, 11));
  assert.equal(measure(holes, 'angle', [1001, 1], [0, 0], [1, 501]), '90.0°');
});

test('勾配: 傾いた線を1本押すだけで測れる。端どうしなど、2点でも測れる', () => {
  const ix = index(line(0, 0, 10000, 200), line(20000, 0, 20000, 500));
  assert.equal(measure(ix, 'slope', [5000, 101]), '2.00%（1:50）');
  assert.equal(measure(ix, 'slope', [0, 0], [10000, 200]), '2.00%（1:50）');
  assert.equal(measure(ix, 'slope', [10000, 200], [20000, 500]), '3.00%（1:33.33）');
  assert.deepEqual(undoPoint(place(ix, 'slope', [5000, 101])), []);
});

test('混み合っている所を知らせる（拡大して押さえるよう案内するため）', () => {
  const ix = index(line(0, 0, 0, 1000), line(6, 0, 6, 1000), line(500, 0, 500, 1000));
  assert.equal(isCrowded(ix, at(ix, 1, 1), 10), true); // 板の厚み(6mm)だけ離れた線の端どうし
  assert.equal(isCrowded(ix, at(ix, 1, 500), 10), true); // 線の途中どうし
  assert.equal(isCrowded(ix, at(ix, 1, 1), 5), false); // 拡大すれば押し分けられる
  assert.equal(isCrowded(ix, at(ix, 500, 1), 10), false);
});

test('最後の点だけ取り消せる。2本の線で測った角度は、2本目を押す前に戻る', () => {
  const ix = index(line(100, 0, 2000, 0), line(...deg(75, 100), ...deg(75, 2000)));
  const pts = place(ix, 'angle', [900, 0], deg(75, 1200));
  assert.deepEqual(pts.map((p) => p.kind), ['online', 'corner', 'online']);
  assert.deepEqual(undoPoint(pts), [pts[0]]);
  assert.deepEqual(undoPoint([pts[0]]), []);
});

test('円の線の上にも吸い付く。円弧を直線で結んだ所（描かれていない線）には吸い付かない', () => {
  const ix = index(circle(0, 0, 100));
  const s = at(ix, 0, 104);
  assert.equal(s.kind, 'online'); near(s.y, 100); assert.equal(s.circle?.r, 100);
  const arc = index(ent('LWPOLYLINE', 90, 2, 70, 0, 10, 0, 20, 0, 42, 1, 10, 1000, 20, 0));
  assert.equal(at(arc, 500, 0).kind, 'free');
  assert.equal(at(arc, 500, -498).kind, 'online');
  assert.deepEqual([at(arc, 1002, 1).kind, at(arc, 1002, 1).x], ['end', 1000]);
});

test('円弧は、描かれている側だけを拾う（0°をまたぐ弧も）', () => {
  const ix = index(ent('ARC', 10, 0, 20, 0, 40, 100, 50, 330, 51, 30));
  assert.equal(at(ix, 101, 0).circle?.r, 100);
  assert.equal(at(ix, -101, 0).kind, 'free');
});

test('ブロックの中の円は、拡大しても半径が分かる。縦横の倍率が違えば楕円なので、半径は出さない', () => {
  const put = (xs: number, ys: number) => indexOf({ blocks: { B: [circle(2, 0, 1)] }, body: [ent('INSERT', 2, 'B', 10, 100, 20, 50, 41, xs, 42, ys, 50, 90)] }).circles;
  const [c] = put(5, 5);
  near(c.x, 100); near(c.y, 60); near(c.r, 5);
  assert.equal(put(-5, 5).length, 1); // 反転は円のまま
  assert.equal(put(5, 2).length, 0);
});

test('長さ0の線があっても、ほかの線に正しく吸い付く', () => {
  const ix = index(line(500, 5, 500, 5), line(0, 0, 1000, 0));
  assert.deepEqual([at(ix, 300, 3).kind, at(ix, 300, 3).y], ['online', 0]);
  assert.equal(at(ix, 501, 6).kind, 'end'); // 点としては押さえられる
});

test('吸い付く数字は、原本に書かれた数字そのもの', () => {
  const ix = index(line(0.123457, -7.000001, 252300.000003, 9.1), ent('POINT', 10, 33333.333333, 20, 0.1));
  const e = at(ix, 252299, 9), p = at(ix, 33333, 0);
  assert.deepEqual([e.x, e.y, p.x, p.y], [252300.000003, 9.1, 33333.333333, 0.1]);
});

test('半径: 円の線の近くだけ拾い、何も無ければ点を置かない', () => {
  const ix = index(circle(0, 0, 11));
  const s = at(ix, 12, 0, 'radius', [], 2);
  near(s.x, 11); assert.equal(s.circle?.r, 11);
  assert.equal(snapAt(ix, { x: 0, y: 0 }, 2, 'radius'), null);
});

test('近くにある押さえられる点を並べる（拡大鏡に印を出すため）', () => {
  const ix = index(line(0, 0, 1000, 0), line(400, -500, 400, 500), circle(420, 20, 5));
  const m = nearbyMarks(ix, { x: 405, y: 5 }, 60).map((p) => p.kind).sort();
  assert.deepEqual(m, ['center', 'cross']);
});

test('長さは、端数があるときだけ小数1桁まで出す', () => {
  const ix = index(line(0, 0, 1234.5, 0), line(0, 100, 2999.9996, 100));
  assert.equal(measure(ix, 'dist', [0, 0], [1234, 0]), '1,234.5');
  assert.equal(measure(ix, 'horiz', [0, 100], [3000, 100]), '水平 3,000');
});

test('線がとても多い図面でも、1回の計算が画面の1コマに収まる', () => {
  const many = [];
  for (let i = 0; i < 60000; i++) many.push(line(i % 300, Math.floor(i / 300), (i % 300) + 0.9, Math.floor(i / 300) + 0.3));
  const ix = index(...many);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) snapAt(ix, { x: 100 + i, y: 100 }, 3, 'dist');
  const ms = (performance.now() - t0) / 20;
  assert.ok(ms < 16, `${ms.toFixed(1)}ms`);
});
