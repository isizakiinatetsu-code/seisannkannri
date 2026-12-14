import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPool } from '../lib/db.ts';

// DATABASE_URL が無いときは、曖昧な接続エラーではなく明確なメッセージで即落ちすること。
test('getPool throws a clear error when DATABASE_URL is unset', () => {
  delete process.env.DATABASE_URL;
  assert.throws(() => getPool(), /DATABASE_URL/);
});
