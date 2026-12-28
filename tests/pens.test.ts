import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LineStroke, ShapeStroke, Stroke, TextStroke } from '../lib/ink.ts';
import { lookOf, NOTES, pensOr, PRESETS, startPens, styled, TEXT_SIZES, toolLook, toolOf, WIDTHS, withChange } from '../lib/pens.ts';

const base = startPens({ c: '#c0392b', w: 2.8 });
const line = (more: Partial<LineStroke> = {}): LineStroke => ({ t: 'p', c: '#111111', w: 2.8, pts: [[0, 0], [9, 9]], ...more });
const shape: ShapeStroke = { t: 'g', k: 'rect', c: '#111111', w: 2.8, f: [50, 50, 20, 10] };
const word: TextStroke = { t: 't', f: [50, 50, 60, 30], c: '#c0392b', z: 24, s: 'あ', r: ['あ'] };
const memo: TextStroke = { ...word, n: 1, c: '#111111', bg: NOTES[0].c };
const photo: Stroke = { t: 'i', f: [0, 0, 9, 9], src: '/slips/ink_a.jpg' };

test('端末に覚えた設定は、正しいところだけ使い、おかしいところは既定にする', () => {
  const read = pensOr(base);
  assert.deepEqual(read(undefined), base);
  assert.deepEqual(read('x'), base);
  const saved = { pen: 'marker', ball: { c: '#00AA88', w: 4 }, pencil: { c: 'red', w: 2.2 }, marker: { c: '#ffffff', w: 9999 }, erase: -1, whole: true, recent: ['#123456', 'bad', 5] };
  assert.deepEqual(read(saved), { ...base, pen: 'marker', ball: { c: '#00aa88', w: 4 }, marker: { c: '#ffffff', w: base.marker.w }, whole: true, recent: ['#123456'] });
  assert.equal(read({ ...base, pen: 'x' }).pen, 'ball');
});

test('図形・文字・付箋が無かったころの設定も、そのまま使える', () => {
  const now = { ...base, pen: 'pencil', erase: 56 }, { ball, pencil, marker, whole, recent } = now;
  assert.deepEqual(pensOr(base)({ pen: 'pencil', erase: 56, ball, pencil, marker, whole, recent }), now);
  const saved = { ...base, shape: { k: 'star', c: '#1f6fb0', w: 4 }, text: { c: '#1f6fb0', z: 9999, b: true, bg: 'x' }, note: { bg: '#bbf7d0', z: 16 } };
  const read = pensOr(base)(saved);
  assert.deepEqual(read.shape, { k: base.shape.k, c: '#1f6fb0', w: 4 });
  assert.deepEqual(read.text, { c: '#1f6fb0', z: base.text.z, b: true, bg: null });
  assert.deepEqual(read.note, { bg: '#bbf7d0', z: 16 });
  assert.deepEqual(pensOr(base)(JSON.parse(JSON.stringify(read))), read);
});

test('自由に選んだ色は、別の色に替えたときに「最近の色」へ残る（新しい順に4つまで・用意した色は残さない）', () => {
  let p = base;
  for (const c of ['#010101', '#020202', '#030303', '#040404', '#050505', '#020202']) p = withChange(p, 'pen', { c });
  assert.equal(p.ball.c, '#020202');
  assert.deepEqual(p.recent, ['#050505', '#040404', '#030303', '#020202']);
  p = withChange(p, 'pen', { c: PRESETS.ball[0].c });
  assert.deepEqual(p.recent, ['#020202', '#050505', '#040404', '#030303']);
  assert.deepEqual(withChange(p, 'pen', { c: '#aabbcc' }).recent, p.recent);
  assert.deepEqual(withChange({ ...p, ball: { c: '#aabbcc', w: 4 } }, 'pen', { w: 1 }).recent, p.recent);
});

test('書く相手に合わせて、文字の最初の大きさも変えられる（チェックシートは行が低いので小さく）', () => {
  assert.equal(base.text.z, 24);
  const sheet = startPens({ c: '#111111', w: 1.8 }, 16);
  assert.deepEqual([sheet.text.z, sheet.text.c, sheet.note.z], [16, '#111111', 24]);
  assert.ok(TEXT_SIZES.some((s) => s.z === sheet.text.z));
});

test('設定は、今使っている道具だけに付く。色を選んでいる途中の色は「最近の色」に残さない', () => {
  const p = withChange(withChange({ ...base, pen: 'marker' }, 'pen', { c: '#aa00aa' }, false), 'pen', { c: '#aa00bb' }, false);
  assert.equal(p.marker.c, '#aa00bb');
  assert.equal(p.ball.c, base.ball.c);
  assert.deepEqual(p.recent, []);
  const q = withChange(withChange(base, 'text', { z: 36, b: true }), 'shape', { w: 4 });
  assert.deepEqual([q.text.z, q.text.b, q.shape.w, q.ball.w, q.note.z], [36, true, 4, base.ball.w, base.note.z]);
  assert.equal(withChange(base, 'lasso', { c: '#aa00bb' }), base);
});

test('どの道具にも、色と太さ・大きさが用意されていて、最初の設定はその中にある', () => {
  for (const k of ['ball', 'pencil', 'marker'] as const) {
    assert.ok(PRESETS[k].length >= 5);
    assert.equal(WIDTHS[k].length, 4);
    for (const p of PRESETS[k]) assert.match(p.c, /^#[0-9a-f]{6}$/);
    assert.ok(PRESETS[k].some((p) => p.c === base[k].c) && WIDTHS[k].some((p) => p.w === base[k].w));
  }
  assert.equal(NOTES.length, 10);
  assert.ok(NOTES.some((n) => n.c === base.note.bg) && WIDTHS.ball.some((p) => p.w === base.shape.w));
  assert.ok([base.text.z, base.note.z].every((z) => TEXT_SIZES.some((s) => s.z === z)));
});

test('道具の設定から、書く面に渡す道具を作る', () => {
  assert.deepEqual(toolOf('pen', { ...base, pen: 'marker' }), { t: 'pen', k: 'marker', ...base.marker });
  assert.deepEqual(toolOf('erase', base), { t: 'erase', w: 24, whole: false });
  assert.deepEqual(toolOf('shape', base), { t: 'shape', ...base.shape });
  assert.deepEqual(toolOf('text', base), { t: 'text', c: base.text.c, z: base.text.z });
  assert.deepEqual(toolOf('text', { ...base, text: { c: '#111111', z: 16, b: true, bg: '#ffffff' } }), { t: 'text', c: '#111111', z: 16, b: 1, bg: '#ffffff' });
  assert.deepEqual(toolOf('note', base), { t: 'note', ...base.note });
  assert.deepEqual(toolOf('lasso', base), { t: 'lasso' });
});

test('選んだ物に合わせて、替えられる項目だけを出す', () => {
  assert.deepEqual(lookOf([line()]), { inks: 'ball', widths: 'ball', now: { c: '#111111', w: 2.8 } });
  assert.deepEqual(lookOf([line({ k: 'marker', w: 18, c: '#ffe14d' })]), { inks: 'marker', widths: 'marker', now: { c: '#ffe14d', w: 18 } });
  assert.deepEqual(lookOf([word]), { inks: 'ball', sizes: true, plain: true, now: { c: '#c0392b', z: 24, b: false, bg: null } });
  assert.deepEqual(lookOf([memo]), { notes: true, sizes: true, now: { bg: NOTES[0].c, z: 24 } });
  assert.deepEqual(lookOf([photo, { t: 's', x: 1, y: 1 }]), { now: {} });
});

test('いくつか選んだときは、そろっている値だけを選ばれた形で見せる', () => {
  assert.deepEqual(lookOf([line(), shape, photo]).now, { c: '#111111', w: 2.8 });
  assert.deepEqual(lookOf([line(), { ...shape, c: '#1f6fb0' }]).now, { w: 2.8 });
  assert.deepEqual(lookOf([line(), line({ k: 'marker', w: 18 })]), { inks: 'ball', now: { c: '#111111' } }); // ペンとマーカーでは太さの並びが違う
  assert.deepEqual(lookOf([line(), word, memo]), { inks: 'ball', now: {} });
});

test('色・太さ・大きさは、それがある物だけ替わる。付箋の文字は黒のまま', () => {
  const items: Stroke[] = [line(), shape, word, memo, photo];
  assert.deepEqual(items.map((s) => styled(s, { c: '#1f6fb0' })).map((s) => ('c' in s ? s.c : null)), ['#1f6fb0', '#1f6fb0', '#1f6fb0', '#111111', null]);
  assert.deepEqual(items.map((s) => styled(s, { w: 4 })).map((s) => ('w' in s ? s.w : null)), [4, 4, null, null, null]);
  assert.deepEqual(items.map((s) => styled(s, { z: 36 })).map((s) => ('z' in s ? s.z : null)), [null, null, 36, 36, null]);
  assert.equal(styled(photo, { c: '#1f6fb0', w: 1, z: 3 }), photo);
  assert.equal((styled(memo, { bg: '#ffffff' }) as TextStroke).bg, '#ffffff');
});

test('太字と白地は、付けたり外したりできる（外したら跡を残さない）', () => {
  const on = styled(styled(word, { b: true }), { bg: '#ffffff' }) as TextStroke;
  assert.deepEqual([on.b, on.bg], [1, '#ffffff']);
  assert.deepEqual(styled(styled(on, { b: false }), { bg: null }), word);
  assert.deepEqual(toolLook('text', base).now, { c: base.text.c, z: base.text.z, b: false, bg: null });
  assert.deepEqual(toolLook('hand', base), { now: {} });
});
