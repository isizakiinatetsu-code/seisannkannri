import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCronAuthorized } from '../lib/cronAuth.ts';

test('正しい Bearer トークンなら許可する', () => {
  assert.equal(isCronAuthorized('Bearer secret-token', 'secret-token'), true);
});

test('トークンが未設定なら常に拒否する（自動同期は無効）', () => {
  assert.equal(isCronAuthorized('Bearer anything', undefined), false);
  assert.equal(isCronAuthorized('Bearer ', ''), false);
  assert.equal(isCronAuthorized('Bearer secret-token', ''), false);
});

test('ヘッダが無ければ拒否する', () => {
  assert.equal(isCronAuthorized(null, 'secret-token'), false);
  assert.equal(isCronAuthorized('', 'secret-token'), false);
});

test('トークンが違えば拒否する', () => {
  assert.equal(isCronAuthorized('Bearer wrong', 'secret-token'), false);
});

test('スキームが Bearer でなければ拒否する', () => {
  assert.equal(isCronAuthorized('secret-token', 'secret-token'), false);
  assert.equal(isCronAuthorized('Basic secret-token', 'secret-token'), false);
});
