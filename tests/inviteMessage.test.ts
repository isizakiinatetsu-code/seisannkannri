import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInviteMessage } from '../lib/inviteMessage.ts';

test('件名は固定の案内文', () => {
  const m = buildInviteMessage('http://example.test/setup?token=abc');
  assert.equal(m.subject, '納入管理システム アカウント設定のご案内');
});

test('本文に招待リンクがそのまま含まれる', () => {
  const link = 'http://192.168.1.252:1229/setup?token=XYZ123';
  const m = buildInviteMessage(link);
  assert.ok(m.text.includes(link));
});

test('本文に主要な案内文言が含まれる', () => {
  const m = buildInviteMessage('http://x/y');
  assert.ok(m.text.includes('アカウントが作成されました'));
  assert.ok(m.text.includes('パスワードを設定'));
});

test('ログインIDを渡すと本文に「ログインID: 〇〇」が入る', () => {
  const m = buildInviteMessage('http://x/y', 'tanaka');
  assert.ok(m.text.includes('ログインID'));
  assert.ok(m.text.includes('tanaka'));
});

test('ログインID未指定なら「ログインID」の行は入らない', () => {
  const m = buildInviteMessage('http://x/y');
  assert.ok(!m.text.includes('ログインID'));
});
