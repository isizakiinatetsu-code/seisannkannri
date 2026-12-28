import './helpers/nextImports.mjs';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

// 「個人ファイル」は持ち主にだけ見える。書き込みの「共有保存」は編集権限のある人だけ、「個人保存」は誰でもできる。
// 入口(route)は本物のまま動かし、データベースの代わりに、決まった2件（5=社員7の個人ファイル、6=みんなのファイル）を答える。
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.IMAGE_DIR = dir;
process.env.SESSION_SECRET = 'test-only-secret';
process.env.DATABASE_URL = 'postgres://not-used';
delete process.env.ADMIN_INIT_ID;

let asked: { sql: string; params: unknown[] }[] = [];
beforeEach(() => { asked = []; });
pg.Pool.prototype.query = (async (sql: string, params: unknown[] = []) => {
  if (/from user_sessions/.test(sql)) {
    const [, id, role] = String(params[0]).match(/^user-(\d+)-(\w+)$/) ?? [];
    return { rows: id ? [{ id, login_id: `u${id}`, email: null, display_name: '見本', department: null, role, disabled: false }] : [] };
  }
  if (/create table/.test(sql) || !/document/.test(sql)) return { rows: [] };
  asked.push({ sql, params });
  let rows: object[] = [];
  if (/owner_id is not null as mine from documents where id = \$1 and \(owner_id is null or owner_id = \$2\)/.test(sql)) {
    const doc = { id: Number(params[0]), kind: 'pdf', file_name: '図.pdf', file_path: '/slips/x.pdf', model_status: null, model_path: null };
    if (doc.id === 6) rows = [{ ...doc, mine: false }];
    if (doc.id === 5 && params[1] === 7) rows = [{ ...doc, mine: true }];
  } else if (/^\s*(insert|update|delete)/.test(sql)) rows = [{ id: 1, kind: 'pdf', file_path: '/slips/x.pdf', model_path: null, updated_at: '2026-12-25T00:00:00.000Z' }];
  return { rows, rowCount: rows.length };
}) as never;

const { NextRequest } = await import('next/server');
const { signToken } = await import('../lib/session.ts');
const { PERSONAL, checkName } = await import('../lib/fileNames.ts');
const { mayOpen, isPrivate } = await import('../lib/storage.ts');
const docs = await import('../app/api/documents/route.ts');
const doc = await import('../app/api/documents/[id]/route.ts');
const ink = await import('../app/api/documents/[id]/annotation/route.ts');
const measures = await import('../app/api/documents/[id]/measures/route.ts');
const status = await import('../app/api/documents/[id]/status/route.ts');
const folders = await import('../app/api/document-folders/route.ts');

const cookie = async (who: string) => `inatetsu_session=${await signToken(who, 60)}`;
const [owner, viewer, editor, admin] = await Promise.all(['user-7-view', 'user-8-view', 'user-9-edit', 'user-10-admin'].map(cookie));
const ask = (who: string, method = 'GET', body?: FormData | object) =>
  new NextRequest('http://192.168.1.252:1229/x', { method, headers: who ? { cookie: who } : {}, body: body instanceof FormData ? body : body && JSON.stringify(body) });
const at = (id: number) => ({ params: Promise.resolve({ id: `${id}` }) });
const upload = (project: string, name = '図.pdf') => { const f = new FormData(); f.append('file', new File(['x'], name)); f.append('project_name', project); return f; };
const every = (who: string, id: number) => [
  doc.PATCH(ask(who, 'PATCH', { name: '別名' }), at(id)), doc.DELETE(ask(who, 'DELETE'), at(id)),
  ink.GET(ask(who), at(id)), ink.PUT(ask(who, 'PUT', { to: 'own', strokes: [] }), at(id)), ink.PUT(ask(who, 'PUT', { to: 'shared', strokes: [] }), at(id)),
  measures.GET(ask(who), at(id)), status.GET(ask(who), at(id)),
];
const codes = async (list: Promise<Response>[]) => (await Promise.all(list)).map((r) => r.status);

test('ほかの人の個人ファイルは、管理者にも「無いファイル」に見える', async () => {
  for (const who of [viewer, editor, admin]) assert.deepEqual(await codes(every(who, 5)), Array(7).fill(404));
  assert.ok(asked.every((q) => /^select/.test(q.sql)), '書き換えは1つも行われない');
});

test('持ち主は、閲覧だけの人でも自分の個人ファイルを扱える（共有保存だけはできない）', async () => {
  assert.deepEqual(await codes(every(owner, 5)), [200, 200, 200, 200, 400, 200, 200]);
});

test('みんなのファイル：閲覧だけの人は個人保存だけ、編集できる人は共有保存もできる', async () => {
  assert.deepEqual(await codes(every(viewer, 6)), [403, 403, 200, 200, 403, 200, 200]);
  assert.deepEqual(await codes(every(editor, 6)), [200, 200, 200, 200, 200, 200, 200]);
});

test('ログインしていなければ、何もできない', async () => {
  assert.deepEqual(await codes([...every('', 6), docs.GET(ask('')), docs.POST(ask('', 'POST', upload(PERSONAL))), folders.GET(ask('')), folders.POST(ask('', 'POST', {}))]), Array(11).fill(401));
});

test('一覧は、みんなの物と自分の物だけを取り出す', async () => {
  await docs.GET(ask(owner));
  await folders.GET(ask(owner));
  const lists = asked.filter((q) => /order by/.test(q.sql));
  assert.equal(lists.length, 2);
  for (const q of lists) { assert.match(q.sql, /owner_id is null or owner_id = \$\d/); assert.ok(q.params.includes(7)); }
});

test('個人ファイルへの追加は、閲覧だけの人もできる。持ち主と、本人だけが開ける名前が付く', async () => {
  assert.equal((await docs.POST(ask(owner, 'POST', upload(PERSONAL)))).status, 200);
  const q = asked.find((x) => /insert into documents/.test(x.sql))!;
  assert.equal(q.params[0], null);
  assert.equal(q.params[7], 7);
  assert.match(String(q.params[2]), /^\/slips\/mine_7_/);
  assert.equal((await docs.POST(ask(owner, 'POST', upload('物件A')))).status, 403);
  assert.equal((await docs.POST(ask(owner, 'POST', upload(PERSONAL, '3D.ifc')))).status, 400);
});

test('個人ファイルの中のフォルダも、持ち主の分だけを変える', async () => {
  assert.equal((await folders.POST(ask(owner, 'POST', { project_name: PERSONAL, name: 'メモ' }))).status, 200);
  assert.equal(asked.find((x) => /insert into document_folders/.test(x.sql))!.params[4], 7);
  assert.equal((await folders.DELETE(ask(owner, 'DELETE', { project_name: PERSONAL, path: 'メモ' }))).status, 200);
  for (const q of asked.filter((x) => /from document/.test(x.sql) && /select/.test(x.sql))) assert.ok(q.params.includes(7));
  assert.equal((await folders.DELETE(ask(owner, 'DELETE', { project_name: PERSONAL, path: '' }))).status, 400, '「個人ファイル」そのものは消せない');
  assert.equal((await folders.PATCH(ask(owner, 'PATCH', { project_name: PERSONAL, path: '', name: '別名' }))).status, 400, '名前も変えられない');
  assert.equal((await folders.POST(ask(owner, 'POST', { project_name: '物件A', name: 'メモ' }))).status, 403);
  assert.equal((await folders.POST(ask(owner, 'POST', { top: true, project_name: PERSONAL, name: '物件B' }))).status, 403);
});

test('ファイル本体も、番号の似た人を含めて、持ち主にだけ返す', () => {
  assert.ok(isPrivate('mine_7_1_a.pdf'));
  assert.ok(mayOpen('mine_7_1_a.pdf', 7));
  for (const other of [1, 70, 77, 8]) assert.ok(!mayOpen('mine_7_1_a.pdf', other));
  assert.ok(!mayOpen('mine_x.pdf', 7));
  assert.ok(mayOpen('doc_1_a.pdf', 8));
});

test('「個人ファイル」は物件名に使えない', () => {
  assert.ok('error' in checkName('個人ファイル', 'project'));
  assert.ok('error' in checkName(PERSONAL, 'project'));
});

test('保存先の無い依頼（前の版の画面）は、前からある書き込みを消さないように断る', async () => {
  assert.equal((await ink.PUT(ask(editor, 'PUT', { strokes: [] }), at(6))).status, 400);
  assert.ok(!asked.some((q) => /insert/.test(q.sql)));
});
