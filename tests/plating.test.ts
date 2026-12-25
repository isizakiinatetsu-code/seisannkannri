import test from 'node:test';
import assert from 'node:assert/strict';
import { platingStatus, dedupKey, validatePlatingInput, chipsForDate, isYmd, coercePlatingInput, type Plating } from '../lib/plating.ts';

const base: Plating = {
  id: 1, project_name: 'K-1', content: '柱', galvanizer: 'A社',
  dropoff_date: null, dropoff_cert: '', pickup_date: null, pickup_cert: '',
  pickup_to: '', vehicle: '', note: '', source: 'excel', created_by: null,
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
};
const p = (o: Partial<Plating>): Plating => ({ ...base, ...o });

test('状態は日付から決める：引取日が過ぎたら完了、持込済みで引取前はめっき中、持込前は予定', () => {
  const today = '2026-12-25';
  assert.equal(platingStatus({ dropoff_date: '2026-12-10', pickup_date: '2026-12-20' }, today), '完了');
  assert.equal(platingStatus({ dropoff_date: '2026-12-20', pickup_date: '2026-12-28' }, today), 'めっき中');
  assert.equal(platingStatus({ dropoff_date: '2026-12-28', pickup_date: null }, today), '予定');
  assert.equal(platingStatus({ dropoff_date: '2026-12-25', pickup_date: null }, today), 'めっき中', '持込日が今日ならめっき中');
  assert.equal(platingStatus({ dropoff_date: null, pickup_date: '2026-12-20' }, today), '完了', '引取のみでも過ぎれば完了');
  assert.equal(platingStatus({ dropoff_date: null, pickup_date: '2026-12-28' }, today), '予定', '引取のみ先の予定');
});

test('突き合わせキー：同じロットは同じ、日付や業者が違えば別。前後の空白は無視', () => {
  const a = { project_name: 'K-1', content: '柱', galvanizer: 'A社', dropoff_date: '2026-12-20', pickup_date: '2026-12-24' };
  const b = { project_name: ' K-1 ', content: '柱', galvanizer: 'A社 ', dropoff_date: '2026-12-20', pickup_date: '2026-12-24' };
  assert.equal(dedupKey(a), dedupKey(b), '空白差は同じキー');
  assert.notEqual(dedupKey(a), dedupKey({ ...a, dropoff_date: '2026-12-21' }), '持込日が違えば別キー');
  assert.notEqual(dedupKey(a), dedupKey({ ...a, galvanizer: 'B社' }), '業者が違えば別キー');
  assert.notEqual(dedupKey({ ...a, pickup_date: null }), dedupKey(a), '引取日の有無で別キー');
});

test('入力チェック：物件名必須・日付は片方必須・日付の形', () => {
  assert.equal(validatePlatingInput({ project_name: 'K-1', dropoff_date: '2026-12-20' }), null, '持込だけでOK');
  assert.equal(validatePlatingInput({ project_name: 'K-1', pickup_date: '2026-12-24' }), null, '引取だけでOK');
  assert.ok(validatePlatingInput({ project_name: '  ', dropoff_date: '2026-12-20' }), '物件名が空はダメ');
  assert.ok(validatePlatingInput({ project_name: 'K-1' }), '日付がどちらも無いのはダメ');
  assert.ok(validatePlatingInput({ project_name: 'K-1', dropoff_date: '2026/12/20' }), '日付の形が違うのはダメ');
});

test('coercePlatingInput：文字は trim、空や不正な日付は null、余分な項目は無視', () => {
  const inp = coercePlatingInput({ project_name: ' K-1 ', content: '柱 ', dropoff_date: '2026-12-20', pickup_date: '', dropoff_cert: '確定', junk: 'x' });
  assert.equal(inp.project_name, 'K-1');
  assert.equal(inp.content, '柱');
  assert.equal(inp.dropoff_date, '2026-12-20');
  assert.equal(inp.pickup_date, null);
  assert.equal(inp.dropoff_cert, '確定');
  assert.equal(inp.note, '');
});

test('isYmd：YYYY-MM-DD だけ true', () => {
  assert.ok(isYmd('2026-12-25'));
  assert.ok(!isYmd('2026/12/25'));
  assert.ok(!isYmd(''));
  assert.ok(!isYmd(null));
});

test('カレンダーのチップ：持込日に「持込」、引取日に「引取」。別の日には出ない', () => {
  const today = '2026-12-25';
  const a = p({ id: 1, project_name: 'K-1', dropoff_date: '2026-12-20', pickup_date: '2026-12-24' });
  const b = p({ id: 2, project_name: 'K-2', dropoff_date: '2026-12-24', pickup_date: null });
  const list = [a, b];
  const d20 = chipsForDate(list, '2026-12-20', today);
  assert.deepEqual(d20.map((c) => [c.plating.id, c.kind]), [[1, '持込']], '20日はK-1の持込だけ');
  const d24 = chipsForDate(list, '2026-12-24', today);
  // 24日は K-1 の引取 と K-2 の持込（両方出る）
  assert.equal(d24.length, 2);
  assert.ok(d24.some((c) => c.plating.id === 1 && c.kind === '引取'));
  assert.ok(d24.some((c) => c.plating.id === 2 && c.kind === '持込'));
  assert.deepEqual(chipsForDate(list, '2026-12-25', today), [], '予定の無い日は空');
});
