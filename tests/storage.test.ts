import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeName, publicPath } from '../lib/storage.ts';

test('safeName は規則に合う名前をそのまま返す', () => {
  assert.equal(safeName('slip_1.jpg'), 'slip_1.jpg');
  assert.equal(safeName('order_abc-123.pdf'), 'order_abc-123.pdf');
  assert.equal(safeName('recv_x.png'), 'recv_x.png');
  assert.equal(safeName('ink_1766540000000_ab12cd34.jpg'), 'ink_1766540000000_ab12cd34.jpg'); // 書き込みに貼った写真
});

test('safeName はパストラバーサル・スラッシュ・空を弾く', () => {
  assert.equal(safeName('../etc/passwd'), null);
  assert.equal(safeName('a/b.jpg'), null);
  assert.equal(safeName('slip_../x.jpg'), null);
  assert.equal(safeName('slip_a..b.jpg'), null); // '..' を含む名前は拒否
  assert.equal(safeName('slip_a\\b.jpg'), null); // バックスラッシュ
  assert.equal(safeName('/slips/slip_1.jpg'), null); // 絶対パス
  assert.equal(safeName(''), null);
});

test('safeName は規則の接頭辞が無い名前を弾く', () => {
  assert.equal(safeName('evil.js'), null);
  assert.equal(safeName('passwd'), null);
});

test('publicPath は /slips/<filename> を返す', () => {
  assert.equal(publicPath('slip_1.jpg'), '/slips/slip_1.jpg');
  assert.equal(publicPath('order_x.pdf'), '/slips/order_x.pdf');
});
