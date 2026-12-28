import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Stroke } from '../lib/ink.ts';
import { firstSheet, mergeInk, saveSheet, type SavedInk, type Sheets } from '../lib/inkStore.ts';

const line = (n: number): Stroke => ({ t: 'p', c: '#c00', w: 2, pts: [[n, 0], [n, 50]] });
const [a, b, c, d] = [1, 2, 3, 4].map((n) => line(n * 100));
const ink = (strokes: Stroke[], updated_at = '1'): SavedInk => ({ strokes, updated_at });

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
/** サーバーのまね。since が今の保存日時と違えば 409 */
function server(now: Record<string, SavedInk | null>) {
  let clock = 10;
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    const { to, strokes, since } = JSON.parse(String(init.body));
    if ((now[to]?.updated_at ?? null) !== since) return Response.json({ error: 'x', now: now[to] }, { status: 409 });
    now[to] = ink(strokes, `${++clock}`);
    return Response.json({ saved: { updated_at: now[to]!.updated_at } });
  }) as never;
  return now;
}

test('最初に開くのは、共有があれば共有、無ければ個人', () => {
  assert.equal(firstSheet({ shared: ink([a]), own: ink([b]) }, false), 'shared');
  assert.equal(firstSheet({ shared: ink([]), own: ink([b]) }, true), 'own');
  assert.equal(firstSheet({ shared: null, own: null }, true), 'shared');
  assert.equal(firstSheet({ shared: null, own: null }, false), 'own');
});

test('mergeInk：自分が足した・消した分だけを、相手の内容に当てはめる', () => {
  assert.deepEqual(mergeInk([a, b], [a, c], [a, b, d]), [a, d, c]);
  assert.deepEqual(mergeInk([], [a, b], [a]), [a, b]); // 同じ物は二重にしない
});

test('開いていたほうへ保存：そのまま置き換わる', async () => {
  const sheets: Sheets = { shared: ink([a, b]), own: null }, now = server({ ...sheets });
  assert.deepEqual((await saveSheet('/x', sheets, 'shared', 'shared', [a])).strokes, [a]);
  assert.deepEqual(now.shared!.strokes, [a]);
});

test('もう片方へ保存：そこに前からある物を残して足す。元のほうは変わらない', async () => {
  const sheets: Sheets = { shared: ink([d]), own: ink([a]) }, now = server({ ...sheets });
  assert.deepEqual((await saveSheet('/x', sheets, 'own', 'shared', [a, b])).strokes, [d, a, b]);
  assert.deepEqual(now.own!.strokes, [a]);
});

test('開いている間にほかの人が保存していても、どちらの書き込みも消えない', async () => {
  const sheets: Sheets = { shared: ink([a, b]), own: null }, now = server({ shared: ink([a, b, d], '5'), own: null });
  assert.deepEqual((await saveSheet('/x', sheets, 'shared', 'shared', [a, c])).strokes, [a, d, c]);
  assert.deepEqual(now.shared!.strokes, [a, d, c]);
});

test('まだ誰も保存していないつもりで開いていたときも、先に保存した人の分を残す', async () => {
  server({ shared: ink([d], '5'), own: null });
  assert.deepEqual((await saveSheet('/x', { shared: null, own: null }, 'shared', 'shared', [a])).strokes, [d, a]);
});

test('権限が無いなどの断りは、案内文のまま伝える', async () => {
  globalThis.fetch = (async () => Response.json({ error: '編集権限がありません' }, { status: 403 })) as never;
  await assert.rejects(saveSheet('/x', { shared: null, own: null }, 'own', 'shared', [a]), /編集権限がありません/);
});
