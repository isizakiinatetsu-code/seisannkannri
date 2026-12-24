import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressureFactor, startTrace, runsOf, boxOf, pencilShape, type LineStroke, type InkPoint } from '../lib/ink.ts';
import { pensOr, withColor, PRESETS, WIDTHS, type Pens } from '../lib/pens.ts';

const line = (pts: InkPoint[], more: Partial<LineStroke> = {}): LineStroke => ({ t: 'p', c: '#111111', w: 2, pts, ...more });
/** path の文字列から、通る点（最後の座標）を取り出す */
const ends = (d: string) => [...d.matchAll(/[MLQ]([-\d. ]+)/g)].map((m) => m[1].trim().split(' ').map(Number).slice(-2));
const joined = (s: LineStroke) => runsOf(s).map((r) => r.d).join('');

test('以前に書いた線（ペンの種類の記録がない線）は、点をそのまま結び、太さも変えない', () => {
  const runs = runsOf(line([[0, 0], [10, 0], [10, 10]], { w: 2.8 }));
  assert.deepEqual(runs, [{ d: 'M0 0L10 0L10 10', w: 2.8 }]);
});

test('消しゴムの線も太さは一定', () => {
  assert.deepEqual(runsOf({ ...line([[0, 0], [5, 5]]), t: 'e', w: 24 }).map((r) => r.w), [24]);
});

test('新しい線は、始点から始まり終点で終わる（ペン先の位置からずれない）', () => {
  const s = line([[0, 0], [10, 4], [20, 0], [30, 9]], { k: 'ball' });
  const at = ends(joined(s));
  assert.deepEqual(at[0], [0, 0]);
  assert.deepEqual(at.at(-1), [30, 9]);
});

test('筆圧が同じなら、線は1つながり（途中で切れない）', () => {
  assert.equal(runsOf(line([[0, 0], [10, 4], [20, 0], [30, 9]], { k: 'ball' })).length, 1);
});

test('筆圧が変わると太さが変わり、つなぎ目の位置は一致する', () => {
  const runs = runsOf(line([[0, 0, 0.8], [10, 0, 0.8], [20, 0, 1.2], [30, 0, 1.2]], { k: 'ball', w: 10 }));
  assert.ok(runs.length >= 2);
  assert.equal(runs[0].w, 8);
  assert.equal(runs.at(-1)!.w, 12);
  for (let i = 1; i < runs.length; i++) assert.deepEqual(ends(runs[i].d)[0], ends(runs[i - 1].d).at(-1));
});

test('点を1つ置いただけでも、点として見える', () => {
  for (const s of [line([[5, 5]]), line([[5, 5]], { k: 'ball' })]) {
    const [r] = runsOf(s);
    assert.match(r.d, /^M5 5L/);
    assert.ok(r.w > 0);
  }
  assert.deepEqual(runsOf(line([])), []);
});

test('筆圧の効き方: ボールペンは少し、鉛筆は大きく、マーカーは変わらない。マウス(0.5)はどれも選んだ太さのまま', () => {
  for (const k of ['ball', 'pencil', 'marker'] as const) assert.equal(pressureFactor(k, 0.5), 1);
  const spread = (k: 'ball' | 'pencil' | 'marker') => pressureFactor(k, 1) - pressureFactor(k, 0.1);
  assert.ok(spread('ball') > 0 && spread('pencil') > spread('ball'));
  assert.equal(spread('marker'), 0);
});

test('書いている途中の線: 細かいふるえはならし、ペン先は常に本当の位置にある', () => {
  const trace = startTrace('ball', 1);
  const raw: [number, number][] = Array.from({ length: 40 }, (_, i) => [i, i % 2 ? 0.4 : -0.4]);
  raw.forEach(([x, y]) => {
    trace.add(x, y, 0.5);
    assert.deepEqual(trace.pts.at(-1)!.slice(0, 2), [x, y]);
  });
  const wobble = trace.pts.slice(2, -2).reduce((sum, p) => sum + Math.abs(p[1]), 0) / (trace.pts.length - 4);
  assert.ok(wobble < 0.2, `ふるえが残っている: ${wobble}`);
});

test('速く書いた角は丸めない（点の間が広いところはそのまま）', () => {
  const trace = startTrace('ball', 1);
  for (const [x, y] of [[0, 0], [20, 0], [40, 0], [40, 20], [40, 40]]) trace.add(x, y, 0.5);
  assert.deepEqual(trace.pts[2], [40, 0]);
});

test('ほとんど動いていない点は間引く。最後の位置は finish で必ず入る', () => {
  const trace = startTrace('ball', 1);
  trace.add(0, 0, 0.5); trace.add(0.1, 0, 0.5); trace.add(0.2, 0, 0.5); trace.add(5, 0, 0.5); trace.add(5.2, 0, 0.5);
  assert.equal(trace.pts.length, 2);
  trace.finish();
  assert.deepEqual(trace.pts.at(-1), [5.2, 0]);
});

test('拡大して書いたときは、その分だけ細かい点まで残す', () => {
  const at = (scale: number) => { const t = startTrace('ball', scale); for (let i = 0; i <= 100; i++) t.add(i * 0.1, 0, 0.5); return t.pts.length; };
  assert.ok(at(4) > at(1) * 2);
});

test('保存する数字は必要な桁だけにする（筆圧なしのときは太さの倍率も書かない）', () => {
  const trace = startTrace('ball', 1);
  trace.add(1.23456, 2.34567, 0.5);
  assert.deepEqual(trace.pts, [[1.23, 2.35]]);
  const pen = startTrace('ball', 1);
  pen.add(1, 2, 0.8);
  assert.equal(pen.pts[0].length, 3);
});

test('線の範囲には太さの分も含める', () => {
  assert.deepEqual(boxOf(line([[10, 10], [20, 30]], { w: 4 })), [7, 7, 23, 33]);
});

// 鉛筆は筆圧で太さが変わる。重なりが濃くならないよう、線全体を1つの面にして塗る。
/** 面に含まれるか。path は多角形と、半円2つで描いた丸だけなので、半円は折れ線に直して数える */
function inside(d: string, x: number, y: number): boolean {
  let wind = 0;
  for (const shape of d.split('Z').filter(Boolean)) {
    const pts: [number, number][] = [];
    for (const [, cmd, args] of shape.matchAll(/([MLA])([-\d. ]+)/g)) {
      const n = args.trim().split(' ').map(Number), [ex, ey] = n.slice(-2), last = pts.at(-1);
      if (cmd === 'A' && last) {
        const cx = (last[0] + ex) / 2, cy = (last[1] + ey) / 2, from = Math.atan2(last[1] - cy, last[0] - cx);
        const turn = (n[4] ? 1 : -1) * Math.PI;
        for (let k = 1; k < 16; k++) pts.push([cx + n[0] * Math.cos(from + (turn * k) / 16), cy + n[0] * Math.sin(from + (turn * k) / 16)]);
      }
      pts.push([ex, ey]);
    }
    pts.forEach(([ax, ay], i) => {
      const [bx, by] = pts[(i + 1) % pts.length], cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
      if (ay <= y && by > y && cross > 0) wind++;
      else if (ay > y && by <= y && cross < 0) wind--;
    });
  }
  return wind !== 0;
}

test('鉛筆の面: 線の上は塗られ、太さの外は塗られない（折り返しや急な角でも穴があかない）', () => {
  const zigzag: InkPoint[] = [[0, 0, 0.6], [40, 0, 1], [80, 0, 1.4], [80, 60, 1.4], [78, 0, 1.2], [20, 50, 0.6]];
  const d = pencilShape(line(zigzag, { k: 'pencil', w: 10 }));
  for (const [x, y] of [[0, 0], [20, 0], [60, 5], [60, -5], [79, 20], [20, 50], [1, 2]]) assert.ok(inside(d, x, y), `穴: ${x},${y}`);
  for (const [x, y] of [[-6, 0], [20, 9], [60, -12], [120, 0], [20, 60], [40, 20]]) assert.ok(!inside(d, x, y), `はみ出し: ${x},${y}`);
});

test('鉛筆の面: 筆圧の強いところほど太い', () => {
  const d = pencilShape(line([[0, 0, 0.5], [50, 0, 0.5], [100, 0, 1.5], [150, 0, 1.5]], { k: 'pencil', w: 10 }));
  assert.ok(!inside(d, 15, 4) && inside(d, 15, 2));
  assert.ok(inside(d, 135, 7) && !inside(d, 135, 8.5));
});

test('鉛筆の面: 点を1つ置いただけなら丸い点', () => {
  const d = pencilShape(line([[5, 5]], { k: 'pencil', w: 4 }));
  assert.ok(inside(d, 5, 5) && inside(d, 6.5, 5) && !inside(d, 7.5, 5));
  assert.equal(pencilShape(line([], { k: 'pencil' })), '');
});

// ---- ペンの設定 ----

test('端末に覚えたペンの設定は、正しいところだけ使い、おかしいところは既定にする', () => {
  const read = pensOr(base);
  assert.deepEqual(read(undefined), base);
  assert.deepEqual(read('x'), base);
  const saved = { pen: 'marker', ball: { c: '#00AA88', w: 4 }, pencil: { c: 'red', w: 2 }, marker: { c: '#ffffff', w: 9999 }, erase: -1, whole: true, recent: ['#123456', 'bad', 5] };
  assert.deepEqual(read(saved), { ...base, pen: 'marker', ball: { c: '#00aa88', w: 4 }, marker: { c: '#ffffff', w: 20 }, whole: true, recent: ['#123456'] });
  assert.equal(read({ ...base, pen: 'x' }).pen, 'ball');
});

test('ちょんと押しただけの点も、必ず見える形で残る（長さ0の線は描かれないため）', () => {
  for (const kind of ['ball', 'pencil', 'marker'] as const) {
    for (const [dx, dy] of [[0, 0], [0.003, 0.002]]) {
      const t = startTrace(kind, 0.8);
      t.add(50, 60, 0.5);
      t.add(50 + dx, 60 + dy, 0.5);
      t.finish();
      assert.equal(t.pts.length, 1);
      const [from, to] = ends(runsOf(line(t.pts, { k: kind }))[0].d);
      assert.notDeepEqual(from, to);
    }
  }
});

const base: Pens = { pen: 'ball', ball: { c: '#c0392b', w: 2.8 }, pencil: { c: '#111111', w: 2 }, marker: { c: '#ffe14d', w: 20 }, erase: 24, whole: false, recent: [] };

test('自由に選んだ色は、別の色に替えたときに「最近の色」へ残る（新しい順に4つまで・用意した色は残さない）', () => {
  let p = base;
  for (const c of ['#010101', '#020202', '#030303', '#040404', '#050505', '#020202']) p = withColor(p, c);
  assert.equal(p.ball.c, '#020202');
  assert.deepEqual(p.recent, ['#050505', '#040404', '#030303', '#020202']);
  p = withColor(p, PRESETS.ball[0].c);
  assert.deepEqual(p.recent, ['#020202', '#050505', '#040404', '#030303']);
  assert.deepEqual(withColor(p, '#aabbcc').recent, p.recent);
});

test('色は、今使っているペンだけに付く。色を選んでいる途中の色は「最近の色」に残さない', () => {
  const p = withColor(withColor({ ...base, pen: 'marker' }, '#aa00aa', false), '#aa00bb', false);
  assert.equal(p.marker.c, '#aa00bb');
  assert.equal(p.ball.c, base.ball.c);
  assert.deepEqual(p.recent, []);
});

test('どのペンにも、色と4段階の太さが用意されている', () => {
  for (const k of ['ball', 'pencil', 'marker'] as const) {
    assert.ok(PRESETS[k].length >= 5);
    assert.equal(WIDTHS[k].length, 4);
    for (const p of PRESETS[k]) assert.match(p.c, /^#[0-9a-f]{6}$/);
  }
});
