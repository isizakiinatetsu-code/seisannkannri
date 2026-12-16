import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePassword, PASSWORD_GEN_CHARS } from '../lib/passwordGen.ts';

test('既定で16文字を生成する', () => {
  assert.equal(generatePassword().length, 16);
});

test('長さを指定できる', () => {
  assert.equal(generatePassword(20).length, 20);
});

test('8文字未満を指定しても8文字以上にする', () => {
  assert.ok(generatePassword(4).length >= 8);
});

test('英大文字・小文字・数字・記号を最低1つずつ含む', () => {
  for (let i = 0; i < 50; i++) {
    const pw = generatePassword();
    assert.match(pw, /[a-z]/, `小文字が無い: ${pw}`);
    assert.match(pw, /[A-Z]/, `大文字が無い: ${pw}`);
    assert.match(pw, /[0-9]/, `数字が無い: ${pw}`);
    assert.match(pw, /[^a-zA-Z0-9]/, `記号が無い: ${pw}`);
  }
});

test('紛らわしい文字 (l I 1 0 O o) を含まない', () => {
  for (let i = 0; i < 50; i++) {
    const pw = generatePassword();
    assert.doesNotMatch(pw, /[lI10Oo]/, `紛らわしい文字を含む: ${pw}`);
  }
});

test('許可された文字集合のみを使う', () => {
  const allowed = new Set(PASSWORD_GEN_CHARS.split(''));
  for (let i = 0; i < 50; i++) {
    for (const ch of generatePassword()) {
      assert.ok(allowed.has(ch), `想定外の文字: ${ch}`);
    }
  }
});

test('毎回異なる値を返す（乱数が効く）', () => {
  const a = generatePassword();
  const b = generatePassword();
  assert.notEqual(a, b);
});
