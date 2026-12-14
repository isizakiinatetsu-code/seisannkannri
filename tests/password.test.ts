import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../lib/password.ts';

test('hash→verify は正しいパスワードで true', async () => {
  const stored = await hashPassword('correct horse battery');
  assert.equal(await verifyPassword('correct horse battery', stored), true);
});

test('verify は誤ったパスワードで false', async () => {
  const stored = await hashPassword('correct horse battery');
  assert.equal(await verifyPassword('wrong password', stored), false);
});

test('hash は毎回異なる（ソルトが効く）', async () => {
  const a = await hashPassword('same-password');
  const b = await hashPassword('same-password');
  assert.notEqual(a, b);
});

test('壊れた保存値では false（例外を投げない）', async () => {
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(await verifyPassword('x', ''), false);
  assert.equal(await verifyPassword('x', 'scrypt$onlytwo'), false);
  assert.equal(await verifyPassword('x', 'bcrypt$aaa$bbb'), false);
});
