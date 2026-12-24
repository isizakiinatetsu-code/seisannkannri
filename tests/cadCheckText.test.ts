import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkText } from '../lib/cadCheckText.ts';
import { emptyDrawing } from './cad.ts';

const info = (more: object, blank = '') => ({ ...emptyDrawing().info, blank, check: { figures: 51697, numbers: 243210, wrong: 0, off: 0, loose: {}, missing: {}, hidden: 0, paper: 0, ...more } });
const row = (t: ReturnType<typeof checkText>, name: string) => t?.rows.find(([k]) => k === name)?.[1];

test('全部同じなら「原本と差0」', () => {
  const t = checkText(info({}))!;
  assert.equal(t.ok, true); assert.equal(t.title, '原本と差0');
  assert.equal(row(t, '照合した図形'), '51,697個（数字 243,210個）');
  assert.equal(row(t, '原本との違い'), '0個（差 0）');
  assert.equal(row(t, '出せない図形'), 'なし');
  assert.equal(t.rows.length, 3); // 関係のない行は出さない
});

test('ブロックの置き換えの端数は、大きさを隠さず出す', () => {
  const t = checkText(info({ off: 2.9e-11 }))!;
  assert.equal(t.ok, true); assert.equal(t.title, '原本と一致');
  assert.equal(row(t, '原本との違い'), '0個（置き換えの計算の端数 0.0000001 未満）');
});

test('違いや、出せない図形があれば、はっきり知らせる', () => {
  const t = checkText(info({ wrong: 2, off: 0.5, missing: { OLE2FRAME: 1, FOO: 3 }, hidden: 85, paper: 4, loose: { HATCH: 12 } }, '①㌔'))!;
  assert.equal(t.ok, false); assert.equal(t.title, '原本と違う所があります');
  assert.equal(row(t, '原本との違い'), '2個（最大 0.5）');
  assert.equal(row(t, '出せない図形'), '貼り付けた表・画像 1個、FOO 3個');
  assert.equal(row(t, 'CADで非表示の図形'), '85個（ここでも出していません）');
  assert.equal(row(t, '別の用紙の図形'), '4個（出していません）');
  assert.equal(row(t, '形を計算して描いた図形'), 'ハッチング 12個');
  assert.equal(row(t, '字体に無い文字'), '「〓」で表示：①㌔');
  assert.equal(checkText(info({ missing: { IMAGE: 1 } }))!.ok, false);
});

test('図形が1つも無いファイルを「差0」とは言わない', () => {
  const t = checkText(info({ figures: 0, numbers: 0 }))!;
  assert.equal(t.ok, false); assert.equal(t.title, '図形がありません');
});

test('照合していない図面では、何も言わない', () => { assert.equal(checkText(emptyDrawing().info), null); });
