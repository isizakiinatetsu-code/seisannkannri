import test from 'node:test';
import assert from 'node:assert/strict';
import type { LineStroke, Stroke } from '../lib/ink.ts';
import type { InkBoard } from '../lib/inkBoard.ts';
import type { PageRow } from '../lib/note.ts';
import { openNote } from '../lib/noteBook.ts';
import type { Paper } from '../lib/paper.ts';

// 偽のボード：ストアが呼ぶぶんだけ。strokes を書き換えると「書いた」ことになる
function fakeBoard() {
  let strokes: Stroke[] = [], savedAs: Stroke[] = [];
  const log: { load: number; swap: number; goPage: number[] } = { load: 0, swap: 0, goPage: [] };
  const board: InkBoard = {
    load(_p: Paper, list: Stroke[]) { strokes = list; savedAs = list; log.load++; },
    swap(_p: Paper, again: (l: Stroke[]) => Stroke[]) { strokes = again(strokes); savedAs = strokes; log.swap++; },
    peek: () => strokes,
    busy: () => false,
    dirty: () => strokes !== savedAs,
    saved: (list: Stroke[]) => { savedAs = list; },
    goPage: (i: number) => log.goPage.push(i),
    strokes: () => strokes,
    // 使わないもの
    setTool() {}, setFinger() {}, setRuler() {}, undo() {}, redo() {}, clear() {},
    zoomBy() {}, fit() {}, addPhotos() {}, restyle() {}, copy() {}, remove() {},
    order() {}, edit() {}, unpick() {}, destroy() {},
  } as unknown as InkBoard;
  return {
    board,
    log,
    write(list: Stroke[]) { strokes = list; }, // ユーザーが書いた状態にする
    get strokes() { return strokes; },
  };
}

// 状態を持つ偽サーバー。ページ・書き込み・版を覚えていて、本物と同じ道筋で応答する
function fakeServer(start: PageRow[], ink: Record<number, Stroke[]> = {}) {
  const pages = start.map((p) => ({ ...p }));
  const inkOf = new Map<number, Stroke[]>(Object.entries(ink).map(([id, s]) => [Number(id), s]));
  let nextId = Math.max(0, ...pages.map((p) => p.id)) + 1;
  const calls: string[] = [];
  // 本物の fetch と同じく、毎回あたらしいJSONを返す（内部の参照は渡さない）
  const reply = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(data)) });

  const net = (async (input: string, req?: { method?: string; body?: unknown }) => {
    const method = req?.method ?? 'GET';
    const [path, query] = input.split('?');
    calls.push(`${method} ${path}${query ? '?' + query : ''}`);
    if (path === '/api/notebooks/7' && method === 'GET') return reply({ title: 'テスト', pages });
    if (path === '/api/notebooks/7/pages' && method === 'GET') {
      const ids = new URLSearchParams(query).get('ids')!.split(',').map(Number);
      return reply({ pages: ids.map((id) => ({ id, rev: pages.find((p) => p.id === id)!.rev, strokes: inkOf.get(id) ?? [] })) });
    }
    if (path === '/api/notebooks/7/pages' && method === 'PUT') {
      const { pages: sent } = JSON.parse(req!.body as string) as { pages: { id: number; rev: number; strokes: Stroke[] }[] };
      const saved: { id: number; rev: number }[] = [];
      for (const s of sent) {
        const row = pages.find((p) => p.id === s.id);
        if (row && row.rev === s.rev) { inkOf.set(s.id, s.strokes); row.rev++; saved.push({ id: s.id, rev: row.rev }); }
      }
      return reply({ saved });
    }
    if (path === '/api/notebooks/7/pages' && method === 'POST') {
      const body = req!.body as FormData;
      const before = body.get('before');
      const add = JSON.parse(body.get('pages') as string) as { kind: string; w: number; h: number }[];
      const made = add.map((a) => ({ id: nextId++, kind: a.kind as PageRow['kind'], file: null, file_page: null, w: a.w, h: a.h, color: 'white' as const, rev: 0 }));
      const at = before == null ? pages.length : pages.findIndex((p) => p.id === Number(before));
      pages.splice(at < 0 ? pages.length : at, 0, ...made);
      return reply({ ids: made.map((m) => m.id) });
    }
    if (path === '/api/notebooks/7' && method === 'PATCH') {
      const body = JSON.parse(req!.body as string) as { order?: number[] };
      if (Array.isArray(body.order)) {
        const by = new Map(pages.map((p) => [p.id, p]));
        const next = body.order.map((id) => by.get(id)).filter((p): p is PageRow => !!p);
        if (next.length === pages.length) pages.splice(0, pages.length, ...next);
      }
      return reply({ ok: true });
    }
    return reply({ error: 'not found' }, 404);
  }) as unknown as typeof fetch;

  return { net, calls, pages, inkOf };
}

const page = (id: number, rev = 0): PageRow => ({ id, kind: 'grid', file: null, file_page: null, w: 210, h: 297, color: 'white', rev });
const line = (x: number, y: number): LineStroke => ({ t: 'p', c: '#111111', w: 2, k: 'ball', pts: [[x, y], [x + 10.25, y + 4.5]] });
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

test('開くと、ページと各ページの書き込みを読んで、ボードに載せる', async () => {
  const b = fakeBoard();
  const srv = fakeServer([page(1, 2), page(2, 1)], { 1: [line(100, 200)], 2: [line(1, 2)] });
  const note = openNote(7, b.board, srv.net);
  await settle();
  assert.equal(b.log.load, 1, 'ボードに一度だけ載せる');
  assert.deepEqual(b.strokes, [line(100, 200), line(1, 1424 + 2)], '2ページ目の線は下に積まれる');
  assert.equal(note.state().status, 'saved');
  assert.equal(note.state().pages.length, 2);
  await note.close();
});

test('書いたら、変わったページだけを版つきで送る', async () => {
  const b = fakeBoard();
  const srv = fakeServer([page(1, 2), page(2, 1)], { 1: [line(100, 200)], 2: [line(1, 2)] });
  const note = openNote(7, b.board, srv.net);
  await settle();
  b.write([...b.strokes, line(33.33, 1424 + 77.77)]); // 2ページ目に1本足した
  await note.flush();
  const put = srv.calls.filter((c) => c.startsWith('PUT'));
  assert.equal(put.length, 1);
  assert.deepEqual(srv.inkOf.get(2), [line(1, 2), line(33.33, 77.77)], 'ページの中の位置に直して保存される');
  assert.equal(srv.pages.find((p) => p.id === 2)!.rev, 2, '版が1つ上がる');
  assert.equal(srv.pages.find((p) => p.id === 1)!.rev, 2, '1ページ目は変わらない');
  assert.equal(note.state().status, 'saved');
  await note.close();
});

test('版が合わなければ（別の端末が先に保存）、取り直して混ぜる', async () => {
  const b = fakeBoard();
  const srv = fakeServer([page(1, 2)], { 1: [line(100, 200)] });
  const note = openNote(7, b.board, srv.net);
  await settle();
  // こちらが読んだあとに、別の端末が1ページ目を保存して版を進めた
  srv.pages[0].rev = 5;
  srv.inkOf.set(1, [line(100, 200), line(9, 9)]);
  b.write([...b.strokes, line(5, 5)]); // こちらの未保存の1本
  await note.flush();
  await settle();
  assert.ok(b.log.swap >= 1, '取り直してボードを入れ替える');
  // 別端末の線(9,9)が入り、こちらの未保存(5,5)も残る
  assert.ok(b.strokes.some((s) => (s as LineStroke).pts[0][0] === 9), '別の端末の分が入る');
  assert.ok(b.strokes.some((s) => (s as LineStroke).pts[0][0] === 5), '自分の未保存の分も残る');
  await note.close();
});

test('ページを足すと、サーバーに頼んでから並びを取り直す', async () => {
  const b = fakeBoard();
  const srv = fakeServer([page(1, 1)], { 1: [line(1, 1)] });
  const note = openNote(7, b.board, srv.net);
  await settle();
  await note.addPages(null, [{ kind: 'grid', w: 210, h: 297 }]);
  await settle();
  assert.ok(srv.calls.includes('POST /api/notebooks/7/pages'), 'POSTで足す');
  assert.equal(srv.pages.length, 2);
  assert.equal(note.state().pages.length, 2, '取り直した並びが画面に出る');
  await note.close();
});

test('並べ替えると、見ていたページもその新しい位置へついていく', async () => {
  const b = fakeBoard();
  const srv = fakeServer([page(1, 1), page(2, 1)], { 1: [line(1, 1)], 2: [line(2, 2)] });
  const note = openNote(7, b.board, srv.net);
  await settle();
  note.setPage(0); // 1ページ目（id 1）を見ている
  assert.equal(note.state().page, 0);
  await note.orderPages([2, 1]); // id 2 を先頭へ
  await settle();
  assert.equal(srv.calls.filter((c) => c.startsWith('PATCH')).length, 1, 'PATCHで並べ替える');
  assert.deepEqual(srv.pages.map((p) => p.id), [2, 1], 'サーバーの並びが変わる');
  assert.deepEqual(note.state().pages.map((p) => p.id), [2, 1], '画面の並びも変わる');
  assert.equal(note.state().page, 1, '見ていた id1 は、新しい位置（2ページ目＝index1）へついていく');
  await note.close();
});
