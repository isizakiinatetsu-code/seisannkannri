import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliveriesQuery } from '../lib/deliveriesQuery.ts';

const IMPL = '2026-07-01';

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

test('excludeDeleted で deleted=false を付ける', () => {
  const withDel = buildDeliveriesQuery({ excludeDeleted: true, implStartDate: IMPL });
  assert.match(withDel.sql, /deleted = false/);
  const without = buildDeliveriesQuery({ implStartDate: IMPL });
  assert.doesNotMatch(without.sql, /deleted = false/);
});
