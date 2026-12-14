import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.SESSION_SECRET = 'test-secret-value-abc-123';
import { signToken, verifyToken } from '../lib/session.ts';

test('signToken→verifyToken は元の payload を返す', async () => {
  const t = await signToken('session-abc', 60);
  assert.equal(await verifyToken(t), 'session-abc');
});

test('改ざんされた署名は null', async () => {
  const t = await signToken('session-abc', 60);
  const parts = t.split('.');
  parts[2] = parts[2].slice(0, -1) + (parts[2].endsWith('x') ? 'y' : 'x');
  assert.equal(await verifyToken(parts.join('.')), null);
});

test('期限切れ(exp過去)は null', async () => {
  const t = await signToken('x', -10);
  assert.equal(await verifyToken(t), null);
});

test('形式不正(ドット数違い)は null', async () => {
  assert.equal(await verifyToken('only.two'), null);
  assert.equal(await verifyToken(''), null);
  assert.equal(await verifyToken(undefined), null);
});
