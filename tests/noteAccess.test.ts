import './helpers/nextImports.mjs';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

// ノートは、書いた本人にだけ見える。入口(route)は本物のまま動かし、データベースの代わりに、問い合わせを控えて確かめる。
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.IMAGE_DIR = dir;
process.env.SESSION_SECRET = 'test-only-secret';
process.env.DATABASE_URL = 'postgres://not-used';
delete process.env.ADMIN_INIT_ID;

interface Asked { sql: string; params: unknown[] }
let asked: Asked[] = [], answer: (q: Asked) => object[] = () => [];
beforeEach(() => { asked = []; answer = () => []; });
pg.Pool.prototype.query = (async (sql: string, params: unknown[] = []) => {
  if (/from user_sessions/.test(sql)) { // 'user-<ID>-<役割>' というセッションの持ち主を返す
    const [, id, role] = String(params[0]).match(/^user-(\d+)-(\w+)$/) ?? [];
    return { rows: id ? [{ id, login_id: `u${id}`, email: null, display_name: '見本', department: null, role, disabled: false }] : [] };
  }
  if (!/notebook/.test(sql) || /create table/.test(sql)) return { rows: [] };
  asked.push({ sql, params });
  const rows = answer({ sql, params });
  return { rows, rowCount: rows.length };
}) as never;

const { NextRequest } = await import('next/server');
const { signToken } = await import('../lib/session.ts');
const books = await import('../app/api/notebooks/route.ts');
const book = await import('../app/api/notebooks/[id]/route.ts');
const pages = await import('../app/api/notebooks/[id]/pages/route.ts');
const photo = await import('../app/api/ink/photo/route.ts');
const slips = await import('../app/slips/[name]/route.ts');
const listing = await import('../app/api/storage/slips/list/route.ts');
const recompress = await import('../app/api/storage/slips/recompress/route.ts');

const cookie = async (who: string) => `inatetsu_session=${await signToken(who, 60)}`;
const [owner, other, admin] = await Promise.all(['user-7-view', 'user-8-edit', 'user-9-admin'].map(cookie));
type Body = FormData | object;
const ask = (url: string, who: string, method = 'GET', body?: Body) =>
  new NextRequest(`http://192.168.1.252:1229${url}`, { method, headers: who ? { cookie: who } : {}, body: body instanceof FormData ? body : body && JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const form = (fields: Record<string, string>, ...files: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  for (const [name, text] of files) f.append('file', new File([Buffer.from(text, 'latin1')], name));
  return f;
};
const A4 = JSON.stringify([{ kind: 'grid', w: 210, h: 297 }]);
const PDF = '%PDF-1.7 sample', JPG = '\xff\xd8\xff\xe0 sample';
const every = (who: string) => [
  books.GET(ask('/api/notebooks', who)),
  books.POST(ask('/api/notebooks', who, 'POST', form({ title: '打合せ', pages: A4 }))),
  book.GET(ask('/api/notebooks/5', who), at('5')),
  book.PATCH(ask('/api/notebooks/5', who, 'PATCH', { title: '別の名前' }), at('5')),
  book.PATCH(ask('/api/notebooks/5', who, 'PATCH', { order: [2, 1] }), at('5')),
  book.DELETE(ask('/api/notebooks/5', who, 'DELETE'), at('5')),
  pages.GET(ask('/api/notebooks/5/pages?ids=1,2', who), at('5')),
  pages.POST(ask('/api/notebooks/5/pages', who, 'POST', form({ pages: A4 })), at('5')),
  pages.PUT(ask('/api/notebooks/5/pages', who, 'PUT', { editor: 'a', pages: [{ id: 1, rev: 0, strokes: [] }] }), at('5')),
  pages.DELETE(ask('/api/notebooks/5/pages?id=1', who, 'DELETE'), at('5')),
];

test('ログインしていなければ、どの入口も使えない。データベースにも聞きに行かない', async () => {
  for (const res of await Promise.all(every(''))) assert.equal(res.status, 401);
  assert.deepEqual(asked, []);
});

test('どの問い合わせも、ログインしている本人のノートに絞る', async () => {
  for (const [who, id] of [[owner, 7], [admin, 9]] as const) { // 管理者でも、見えるのは自分のノートだけ
    asked = [];
    await Promise.all(every(who));
    assert.ok(asked.length >= 10, `${asked.length}回`);
    for (const { sql, params } of asked) {
      const n = Number(sql.match(/user_id = \$(\d+)/)?.[1] ?? sql.match(/insert into notebooks \(user_id[^)]*\)\s*values \(\$(\d+)/)?.[1]);
      assert.equal(params[n - 1], id, sql);
    }
  }
});

test('他人のノート・無いノートは、同じ「見つかりません」になる', async () => {
  const [list, made, ...rest] = await Promise.all(every(other));
  assert.equal(list.status, 200);
  assert.equal(made.status, 500); // 作れたのに番号が返らないのは、故障
  for (const res of rest) assert.equal(res.status, 404, res.url);
  assert.equal((await book.GET(ask('/api/notebooks/abc', owner), at('abc'))).status, 404);
});

test('取り込んだPDF・写真は、持ち主にだけ返す。ほかの人には「無い」と答える', async () => {
  fs.writeFileSync(path.join(dir, 'note_7_1_a.pdf'), 'private-pdf');
  fs.writeFileSync(path.join(dir, 'note_7x_1_a.pdf'), 'broken-name');
  const open = (name: string, who: string, more: Record<string, string> = {}) =>
    slips.GET(new NextRequest(`http://192.168.1.252:1229/slips/${name}`, { headers: { cookie: who, ...more } }), { params: Promise.resolve({ name }) });
  const mine = await open('note_7_1_a.pdf', owner), etag = mine.headers.get('etag')!;
  assert.equal(mine.status, 200);
  assert.equal(await mine.text(), 'private-pdf');
  for (const who of [other, admin]) {
    assert.equal((await open('note_7_1_a.pdf', who)).status, 404);
    assert.equal((await open('note_7_1_a.pdf', who, { 'if-none-match': etag })).status, 404);
    assert.equal((await open('note_7x_1_a.pdf', who)).status, 404);
  }
  assert.equal((await open('note_7_1_a.pdf', '')).status, 401);
});

test('伝票画像の再圧縮の道具には、ノートのファイルを出さない。上書きもさせない', async () => {
  fs.writeFileSync(path.join(dir, 'note_8_1_a.jpg'), 'private');
  fs.writeFileSync(path.join(dir, 'slip_1_1.jpg'), 'slip');
  const list = await (await listing.GET(ask('/api/storage/slips/list', other))).json();
  assert.deepEqual(list.files.map((f: { name: string }) => f.name), ['slip_1_1.jpg']);
  const put = (name: string) => recompress.POST(ask('/api/storage/slips/recompress', other, 'POST', form({ path: name }, ['a.jpg', JPG])));
  assert.equal((await put('note_8_1_a.jpg')).status, 400);
  assert.equal(fs.readFileSync(path.join(dir, 'note_8_1_a.jpg'), 'utf8'), 'private');
  assert.equal((await put('slip_1_1.jpg')).status, 200);
});

test('ノートに貼る写真は、持ち主の名前で置く。資料への書き込みの写真は、今までどおり', async () => {
  const src = async (url: string) => (await (await photo.POST(ask(url, owner, 'POST', form({}, ['a.jpg', JPG])))).json()).src;
  assert.match(await src('/api/ink/photo?own=1'), /^\/slips\/note_7_\d+_\w+\.jpg$/);
  assert.match(await src('/api/ink/photo'), /^\/slips\/ink_\d+_\w+\.jpg$/);
});

test('取り込むのはPDFと写真だけ。中身で見分け、名前だけ変えた物は受け取らない', async () => {
  const before = fs.readdirSync(dir).length;
  const send = (specs: object[], ...files: [string, string][]) => books.POST(ask('/api/notebooks', owner, 'POST', form({ title: 'x', pages: JSON.stringify(specs) }, ...files)));
  const bad = await send([{ kind: 'pdf', w: 210, h: 297, file: 0, page: 1 }], ['図面.pdf', '<html>']);
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /図面\.pdf/);
  assert.equal((await send([{ kind: 'photo', w: 210, h: 297, file: 0 }], ['a.pdf', PDF])).status, 400);
  assert.equal((await send([{ kind: 'grid', w: -1, h: 297 }])).status, 400);
  assert.equal(fs.readdirSync(dir).length, before, '断ったファイルは残さない');
});

test('ページの行には、置いたファイルの名前を持ち主のIDつきで入れる。記録に失敗したら、置いたファイルは消す', async () => {
  const specs = JSON.stringify([{ kind: 'pdf', w: 210, h: 297, file: 0, page: 2 }, { kind: 'photo', w: 210, h: 280, file: 1 }, { kind: 'plain', w: 210, h: 297 }]);
  const make = () => books.POST(ask('/api/notebooks', owner, 'POST', form({ title: '見本', pages: specs }, ['a.pdf', PDF], ['b.jpg', JPG])));
  answer = () => [{ id: 31 }];
  const before = fs.readdirSync(dir), made = await make();
  assert.deepEqual(await made.json(), { id: 31 });
  const rows = JSON.parse(asked.at(-1)!.params.find((p) => typeof p === 'string' && p.startsWith('[')) as string);
  assert.deepEqual(rows.map((r: { kind: string; file_page: number | null }) => [r.kind, r.file_page]), [['pdf', 2], ['photo', null], ['plain', null]]);
  assert.match(rows[0].file, /^note_7_\d+_\w+\.pdf$/);
  assert.match(rows[1].file, /^note_7_\d+_\w+\.jpg$/);
  assert.equal(rows[2].file, null);
  const placed = fs.readdirSync(dir).filter((f) => !before.includes(f));
  assert.deepEqual(placed.sort(), [rows[0].file, rows[1].file].sort());
  answer = () => { throw new Error('db'); };
  assert.equal((await make()).status, 500);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...before, ...placed].sort());
});

test('書き込みの保存は、8MBまで・書き込みの形をした物だけ', async () => {
  const put = (body: object) => pages.PUT(ask('/api/notebooks/5/pages', owner, 'PUT', body), at('5'));
  assert.equal((await put({ editor: 'a', pages: [] })).status, 400);
  assert.equal((await put({ editor: 'a', pages: [{ id: 1, rev: 0, strokes: 'x' }] })).status, 400);
  assert.equal((await put({ editor: 'a', pages: [{ id: 'x', rev: 0, strokes: [] }] })).status, 400);
  assert.equal((await put({ pages: [{ id: 1, rev: 0, strokes: [] }] })).status, 400);
  assert.equal((await put({ editor: 'a', pages: [{ id: 1, rev: 0, strokes: ['x'.repeat(8.1 * 1024 * 1024)] }] })).status, 413);
  assert.deepEqual(asked, []);
});

test('保存すると、進んだ版を返す。版が合わずに保存できなかったページは、返さない（画面側で混ぜて、送り直す）', async () => {
  answer = ({ sql }) => (/^\s*with b/.test(sql) ? [{ book: 5, id: 1, rev: 4 }] : []);
  const res = await pages.PUT(ask('/api/notebooks/5/pages', owner, 'PUT', { editor: 'abc', pages: [{ id: 1, rev: 3, strokes: [] }, { id: 2, rev: 9, strokes: [] }] }), at('5'));
  assert.deepEqual(await res.json(), { saved: [{ id: 1, rev: 4 }] });
});
