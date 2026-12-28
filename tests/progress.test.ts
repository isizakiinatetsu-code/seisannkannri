import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneParts, marksOf, matchProgress, pickLedger, stageOf } from '../lib/progress.ts';
import { listProducts } from '../lib/ifcParts.ts';
import { findFloors } from '../lib/ifcFloors.ts';
import type { LedgerRow } from '../lib/ledger.ts';
import { table } from './helpers/ifc.ts';

const row = (work: string, mark: string, more: Partial<LedgerRow> = {}): LedgerRow => ({ d: '2026-12-01', dept: '組立', work, mark, note: '', n: 1, ...more });

test('台帳の行の意味: 仕上がり・保留・改造・部品の工程を分ける', () => {
  const of = (work: string, note = '', dept = '組立') => stageOf({ work, note, dept });
  assert.deepEqual(['大梁', '小梁', '間柱', '柱', '柱(仕上げ)', '柱（仕上げ）'].map((w) => of(w)), Array(6).fill('done'));
  assert.deepEqual(['大梁（改造）', '柱(改造)'].map((w) => of(w)), ['rework', 'rework']);
  assert.deepEqual([of('大梁', 'インサート下地保留'), of('梁(保留有)')], ['held', 'held']);
  assert.deepEqual(['柱(大組)', 'サイコロ', '仕口', 'BK組立', 'BKガス加工', '柱(小物取付未)', ''].map((w) => of(w)), Array(7).fill('part'));
  assert.equal(of('母屋', '', '一次加工'), 'part');
});

const main = (type: string, name: string, n: number) => ({ '@class': 'IFCBEAM', '@name': name, Data_ComponentType: type, Data_Length: n });
const asm = (name?: string) => ({ '@class': 'IFCELEMENTASSEMBLY', ...(name ? { '@name': name } : {}) });
const t = table([
  /* 0 符号は製品の行 */ [-1, asm('1-1C')], [0, main('本柱', 'C1-3000', 3000)], [0, main('ブラケット', '1-BK-1', 900)],
  /* 3 符号は主材 */ [-1, asm()], [3, { '@class': 'IFCPLATE', '@name': 'PL-9', Data_ComponentType: 'スチフナー', Data_Length: 9000 }], [3, main('小梁', '2-B24-1', 2000)],
  /* 6 同じ符号が2台 */ [-1, asm('G1')], [6, main('大梁', 'H', 5000)], [-1, asm('G1')], [8, main('大梁', 'H', 5000)],
  /* 10 */ [-1, asm('G2')], [10, main('大梁', 'H', 5000)],
]);
const ps = listProducts(t, new Map(), findFloors(t, new Map())), marks = marksOf(t, ps);
const state = (rows: LedgerRow[]) => { const p = matchProgress(ps, marks, rows); return ps.map((q) => p.status.get(q.lo)?.state ?? '-'); };

test('製品の符号: 製品に無ければ、いちばん長い主材の符号を使う（板は見ない）', () => {
  assert.deepEqual(marks, ['1-1C', '2-B24-1', 'G1', 'G1', 'G2']);
});

test('柱は仕上げで製作済み。大組だけではまだ', () => {
  assert.equal(state([row('柱(大組)', '1-1C')])[0], '-');
  assert.equal(state([row('柱(大組)', '1-1C'), row('柱(仕上げ)', '1-1C')])[0], 'done');
});

test('保留は製作済みにしない。改造が入れば製作済み', () => {
  assert.equal(state([row('大梁', 'G2', { note: '保留' })])[4], 'held');
  assert.equal(state([row('大梁', 'G2', { note: '保留' }), row('大梁（改造）', 'G2')])[4], 'done');
});

test('同じ符号が何台もあれば、作った台数だけ。改造は台数に足さない', () => {
  assert.deepEqual(state([row('大梁', 'G1'), row('大梁（改造）', 'G1')]).slice(2, 4), ['done', '-']);
  assert.deepEqual(state([row('大梁', 'G1'), row('大梁', 'G1')]).slice(2, 4), ['done', 'done']);
  assert.deepEqual(state([row('大梁', 'G1', { n: 2 })]).slice(2, 4), ['done', 'done']);
});

test('全角や空白の違いは同じ符号とみなす', () => {
  assert.equal(state([row('小梁', '２－B24 -1')])[1], 'done');
});

test('IFCに無い符号・多すぎる台数・数えなかった行を知らせる', () => {
  const p = matchProgress(ps, marks, [row('大梁', 'G9'), row('大梁', 'G8', { note: '保留' }), row('大梁', 'G2', { n: 3 }), row('仕口', '2B'), row('仕口', '2C')]);
  assert.deepEqual(p.missing, [{ mark: 'G9', work: '大梁', n: 1 }]);
  assert.deepEqual(p.over, [{ mark: 'G2', made: 3, inIfc: 1 }]);
  assert.deepEqual(p.parts, [['仕口', 2]]);
});

test('着色する部材: 製作済みの製品まるごと', () => {
  assert.deepEqual([...doneParts(t.p.length, ps, matchProgress(ps, marks, [row('小梁', '2-B24-1')]))], [0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
});

test('台帳の物件は、符号がいちばん合うものを選ぶ。少ししか合わなければ選ばない', () => {
  const all = ['1-1C', '2-B24-1', 'G1', 'G2'].map((m) => row('大梁', m));
  assert.equal(pickLedger({ 別: [row('大梁', 'G1'), row('大梁', 'Z1')], 'AB HOTEL': all }, marks), 'AB HOTEL');
  assert.equal(pickLedger({ 別: [row('大梁', 'G1'), row('大梁', 'G2')] }, marks), null);
});
