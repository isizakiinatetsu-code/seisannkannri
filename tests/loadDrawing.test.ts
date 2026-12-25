import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { packDrawing } from '../lib/cadDrawing.ts';
import { loadDrawing, type Step } from '../lib/loadDrawing.ts';
import { FONT, bytesOf, dxf, emptyDrawing, ent } from './cad.ts';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

const READY = { model_status: 'ready', model_path: '/slips/doc_1.d1.cad' };
const file = () => { const d = emptyDrawing(); d.lines = Float64Array.of(1, 2, 3, 4); d.lineInk = Uint32Array.of(1); return new Response(packDrawing(d) as Uint8Array<ArrayBuffer>); };
/** サーバーの代わり。問い合わせには answers を順に返す（最後のものは繰り返す） */
function server(answers: object[], files: Record<string, () => Response>) {
  const calls: string[] = [], steps: string[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (`${url}`.endsWith('/status')) return Response.json(answers.length > 1 ? answers.shift() : answers[0]);
    return files[`${url}`]?.() ?? new Response(null, { status: 404 });
  };
  const say = (s: Step) => { steps.push(s.kind === 'wait' ? `wait ${s.waiting}` : s.kind); };
  return { calls, steps, load: (retry = false) => loadDrawing(1, '/slips/doc_1.dxf', { signal: new AbortController().signal, retry, say, pause: 1 }) };
}
const original = { '/slips/doc_1.dxf': () => new Response(bytesOf(dxf({ body: [ent('LINE', 10, 5, 20, 6, 11, 7, 21, 8)] })) as Uint8Array<ArrayBuffer>), '/fonts/ipaexg.ttf': () => new Response(FONT()) };

test('準備ができていれば、準備したものだけを読んで開く', async () => {
  const s = server([READY], { '/slips/doc_1.d1.cad': file });
  assert.deepEqual([...(await s.load()).lines], [1, 2, 3, 4]);
  assert.deepEqual(s.calls, ['GET /api/documents/1/status', 'GET /slips/doc_1.d1.cad']);
  assert.deepEqual(s.steps, []);
});

test('準備中なら、終わるのを待ってから開く', async () => {
  const s = server([{ model_status: 'pending', progress: 0, waiting: 2 }, { model_status: 'pending', progress: 0, waiting: 0 }, { model_status: 'pending' }, READY], { '/slips/doc_1.d1.cad': file });
  assert.equal((await s.load()).lineInk.length, 1);
  assert.deepEqual(s.steps, ['wait 2', 'wait 0']);
});

test('サーバーで準備できなかったら、この端末で原本を読み取って開く', async () => {
  for (const files of [original, { ...original, '/slips/doc_1.d1.cad': () => new Response('x') }]) {
    const s = server([files === original ? { model_status: 'failed', model_path: null } : READY], files), d = await s.load();
    assert.deepEqual([...d.lines], [5, 6, 7, 8]);
    assert.equal(d.info.check?.wrong, 0);
    assert.deepEqual(s.steps, ['here']);
  }
});

test('準備がいつまでも終わらない・古い版しか無いときも、この端末で開く', async () => {
  for (const answer of [{ model_status: 'pending' }, { model_status: 'ready', model_path: '/slips/doc_1.d0.cad' }]) {
    const s = server([answer], original);
    assert.equal((await s.load()).lineInk.length, 1);
    assert.deepEqual(s.steps, ['here']);
  }
});

test('「もう一度」では、サーバーにも準備のやり直しを頼む', async () => {
  const s = server([{ model_status: 'pending', progress: 0, waiting: 0 }, READY], { '/slips/doc_1.d1.cad': file });
  await s.load(true);
  assert.deepEqual(s.calls.slice(0, 2), ['POST /api/documents/1/status', 'GET /api/documents/1/status']);
});

test('どちらでも開けなければ、理由を付けて知らせる', async () => {
  await assert.rejects(server([{ model_status: 'failed' }], {}).load(), /図面のファイルを読み込めませんでした/);
});
