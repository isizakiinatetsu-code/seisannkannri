import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliveriesQuery, buildDuplicateQuery } from '../lib/deliveriesQuery.ts';

const IMPL = '2026-07-01';

const DUP_BASE = {
  delivery_date: '2026-12-11',
  project_name: 'A物件',
  item: 'H鋼',
  vendor: '山田鋼業',
  unload_location: '第二北',
};

test('重複判定: 規格が空なら specification is null を使い、規格値は積まない', () => {
  const { sql, values } = buildDuplicateQuery({ ...DUP_BASE, specification: null });
  assert.match(sql, /specification is null/);
  assert.match(sql, /deleted is not true/);
  assert.equal(values.length, 5); // date/project/item/vendor/unload_location
  assert.ok(!values.includes(''));
});

test('重複判定: 規格があれば = で突き合わせ、値を積む', () => {
  const { sql, values } = buildDuplicateQuery({ ...DUP_BASE, specification: 'SS400' });
  assert.match(sql, /specification = \$\d+/);
  assert.ok(values.includes('SS400'));
  assert.equal(values.length, 6);
});

test('重複判定: 降し場所もキーに含める（場所が違えば別物＝重複ではない）', () => {
  const { sql, values } = buildDuplicateQuery({ ...DUP_BASE, specification: 'SS400' });
  assert.match(sql, /unload_location = \$\d+/);
  assert.ok(values.includes('第二北'));
});

test('フリー検索は % と _ をエスケープし各列 ILIKE の OR を作る', () => {
  const { sql, values } = buildDeliveriesQuery({ q: 'A%B_C', implStartDate: IMPL });
  // 8列すべてに ILIKE、OR は列数-1 本
  const orCount = (sql.match(/ ILIKE /g) || []).length;
  assert.equal(orCount, 8);
  assert.match(sql, /ILIKE \$\d+ ESCAPE/);
  // % と _ がエスケープされた値が渡る
  assert.ok(values.includes('%A\\%B\\_C%'));
});

test('month=YYYY-MM は当月1日以上・翌月1日未満に展開する', () => {
  const { sql, values } = buildDeliveriesQuery({ month: '2026-12', implStartDate: IMPL });
  assert.match(sql, /delivery_date >= \$\d+/);
  assert.match(sql, /delivery_date < \$\d+/);
  assert.ok(values.includes('2026-12-01'));
  assert.ok(values.includes('2027-01-01'));
});

test('運用開始日の下限が常に効く', () => {
  const { sql, values } = buildDeliveriesQuery({ implStartDate: IMPL });
  assert.match(sql, /delivery_date >= \$\d+/);
  assert.ok(values.includes(IMPL));
});

test('date_from が運用開始日より後なら、その日が下限になる', () => {
  const { values } = buildDeliveriesQuery({ date_from: '2026-09-01', implStartDate: IMPL });
  assert.ok(values.includes('2026-09-01'));
  assert.ok(!values.includes(IMPL));
});

test('並び順は delivery_date, delivery_time nulls last, id', () => {
  const { sql } = buildDeliveriesQuery({ implStartDate: IMPL });
  assert.match(
    sql,
    /order by delivery_date asc, delivery_time asc nulls last, id asc\s*$/,
  );
});

test('has_slip=yes は納入伝票ありの EXISTS を付ける（発注書・荷下ろし写真は伝票に数えない）', () => {
  const { sql } = buildDeliveriesQuery({ hasSlip: 'yes', implStartDate: IMPL });
  assert.match(sql, /exists \(select 1 from delivery_slips/i);
  assert.doesNotMatch(sql, /not exists/i);
  assert.match(sql, /slip_/); // 納入伝票（slip_）だけを対象にする
});

test('has_slip=no は納入伝票なしの NOT EXISTS を付ける', () => {
  const { sql } = buildDeliveriesQuery({ hasSlip: 'no', implStartDate: IMPL });
  assert.match(sql, /not exists \(select 1 from delivery_slips/i);
});

test('has_slip 未指定なら伝票の条件を付けない', () => {
  const { sql } = buildDeliveriesQuery({ implStartDate: IMPL });
  assert.doesNotMatch(sql, /delivery_slips/i);
});

test('excludeDeleted で deleted=false を付ける', () => {
  const withDel = buildDeliveriesQuery({ excludeDeleted: true, implStartDate: IMPL });
  assert.match(withDel.sql, /deleted = false/);
  const without = buildDeliveriesQuery({ implStartDate: IMPL });
  assert.doesNotMatch(without.sql, /deleted = false/);
});
