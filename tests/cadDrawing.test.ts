import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TABLE_NAMES, dashOf, inkOf, packDrawing, unpackDrawing, type CadDrawing } from '../lib/cadDrawing.ts';
import { emptyDrawing } from './cad.ts';

test('まとめて戻しても、座標が1ビットも変わらない', () => {
  // 10進では書き表せない数・大きい数・ごく小さい数・−0
  const lines = Float64Array.of(0.1, 252300.123456, 1e-300, -0, 1 / 3, 123456789.000001, Number.MAX_SAFE_INTEGER, -2.5e-7);
  const d: CadDrawing = { ...emptyDrawing(), lines, lineInk: Uint32Array.of(0xffffff, inkOf(0x00ff00, 3)), textHow: Uint8Array.of(1, 2, 0) };
  d.info.strings = ['Ｃ通り 2C-1「φ20」'];
  const packed = packDrawing(d), back = unpackDrawing(packed.buffer as ArrayBuffer);
  for (const k of TABLE_NAMES) assert.deepEqual(back[k], d[k], k);
  back.lines.forEach((v, i) => assert.ok(Object.is(v, lines[i]), `${i}`));
  assert.deepEqual(back.info, d.info);
});

test('壊れたデータや別のファイルは、図面として開かない', () => {
  assert.throws(() => unpackDrawing(new ArrayBuffer(4)));
  assert.throws(() => unpackDrawing(new TextEncoder().encode('  0\r\nSECTION\r\n  2\r\nHEADER\r\n').buffer as ArrayBuffer));
  const cut = packDrawing(emptyDrawing()).slice(0, 40);
  assert.throws(() => unpackDrawing(cut.buffer as ArrayBuffer));
});

test('見た目の番号から、色と線種を取り出せる', () => {
  const ink = inkOf(0xff8000, 255);
  assert.equal(dashOf(ink), 255);
  assert.equal(ink & 0xffffff, 0xff8000);
  assert.equal(dashOf(inkOf(0xffffff, 0)), 0);
});
