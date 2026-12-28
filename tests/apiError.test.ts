import './helpers/nextImports.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { NextRequest } = await import('next/server');
const { fail, formOf, jsonOf, BadInput } = await import('../lib/apiError.ts');
const post = (body?: string) => new NextRequest('http://localhost/api/x', { method: 'POST', body });

test('読めない内容は 400、サーバーの失敗は 500。くわしい理由は画面に出さない', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(fail(new BadInput()).status, 400);
  assert.equal(fail({ code: '22P02' }).status, 400); // 数でないID
  assert.equal(fail({ code: '22008' }).status, 400); // ありえない日付
  const res = fail(new Error('relation "secret_table" does not exist'), '保存できませんでした');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: '保存できませんでした' });
  assert.equal(fail(null).status, 500);
});

test('JSON は { … } だけを受け取る', async () => {
  assert.deepEqual(await jsonOf(post('{"a":1}')), { a: 1 });
  for (const bad of [undefined, 'null', '[]', '1', 'こわれた']) await assert.rejects(jsonOf(post(bad)), BadInput);
});

test('フォームでないものは断る', async (t) => {
  t.mock.method(console, 'error', () => {});
  await assert.rejects(formOf(post('{}')), BadInput);
});
