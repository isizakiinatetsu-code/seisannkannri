import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readSetting, subscribeSetting, writeSetting } from '../lib/deviceSetting.ts';

const store = new Map<string, string>();
const working = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
const use = (localStorage: unknown) => Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true, writable: true });
beforeEach(() => { store.clear(); use(working); });

test('端末の設定: 書いた値がそのまま読める。無い・壊れているときは undefined', () => {
  writeSetting('a', { on: true });
  assert.deepEqual(readSetting('a'), { on: true });
  assert.equal(readSetting('none'), undefined);
  store.set('inatetsu:bad', '{');
  assert.equal(readSetting('bad'), undefined);
});

test('端末の設定: 保存できない環境でも止まらず、開いている間は覚えている', () => {
  use({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  writeSetting('b', 3);
  assert.equal(readSetting('b'), 3);
});

test('端末の設定: 変えたことが、同じ設定を見ている所へ伝わる', () => {
  let n = 0;
  const stop = subscribeSetting('c', () => { n++; });
  writeSetting('c', 1); writeSetting('other', 1);
  stop(); writeSetting('c', 2);
  assert.equal(n, 1);
});
