import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRelativeSlipPath } from '../scripts/migrate-from-supabase.mjs';

test('Supabaseの公開URLを /slips/<filename> に相対化する', () => {
  assert.equal(
    toRelativeSlipPath('https://x.supabase.co/storage/v1/object/public/slips/slip_1.jpg'),
    '/slips/slip_1.jpg',
  );
});

test('既に相対パスならそのまま', () => {
  assert.equal(toRelativeSlipPath('/slips/order_12_3.pdf'), '/slips/order_12_3.pdf');
});

test('末尾のクエリ(?token=...)は除去する', () => {
  assert.equal(
    toRelativeSlipPath('https://x.supabase.co/storage/v1/object/public/slips/recv_9.png?token=abc'),
    '/slips/recv_9.png',
  );
});

test('空・nullはそのまま返す', () => {
  assert.equal(toRelativeSlipPath(''), '');
  assert.equal(toRelativeSlipPath(null), null);
});
