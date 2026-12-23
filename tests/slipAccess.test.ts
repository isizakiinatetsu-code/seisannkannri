import './helpers/nextImports.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

// 伝票の写真・資料（/slips/…）は、ログインしている人にだけ返す。
// 入口(proxy)と、画像を返す本体(route)を、どちらも本物のまま動かして確かめる。
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slips-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.IMAGE_DIR = dir;
process.env.SESSION_SECRET = 'test-only-secret';
process.env.DATABASE_URL = 'postgres://not-used';
delete process.env.ADMIN_INIT_ID;

// DBのうち「このセッションは今も有効か」の問い合わせにだけ答える。有効なのは 'alive' だけ。
pg.Pool.prototype.query = (async (sql: string, params?: unknown[]) => {
  const rows = /from user_sessions/.test(sql) && params?.[0] === 'alive'
    ? [{ id: '1', login_id: 'viewer', email: null, display_name: '見本', department: null, role: 'view', disabled: false }]
    : [];
  return { rows, rowCount: rows.length };
}) as never;

const { NextRequest } = await import('next/server');
const { GET } = await import('../app/slips/[name]/route.ts');
const { proxy, config } = await import('../proxy.ts');
const { signToken } = await import('../lib/session.ts');
const { unstable_doesMiddlewareMatch: matches } = await import('next/experimental/testing/server.js');

const PHOTO = 'slip_1_1.jpg';
fs.writeFileSync(path.join(dir, PHOTO), 'photo-1');
fs.writeFileSync(path.join(dir, 'order_1_1.pdf'), 'pdf-1');

const alive = `inatetsu_session=${await signToken('alive', 60)}`;
const loggedOut = `inatetsu_session=${await signToken('deleted-session', 60)}`; // 署名は正しいが、もう消えたセッション
const request = (name: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://192.168.1.252:1229/slips/${name}`, { headers });
const open = (name: string, headers: Record<string, string> = {}) =>
  GET(request(name, headers), { params: Promise.resolve({ name }) });

test('ログインしていなければ、写真もPDFも返さない', async () => {
  for (const name of [PHOTO, 'order_1_1.pdf']) {
    for (const cookie of ['', 'inatetsu_session=alive.9999999999.forged', loggedOut]) {
      const res = await open(name, cookie ? { cookie } : {});
      assert.equal(res.status, 401, `${name} / ${cookie || 'Cookieなし'}`);
      assert.doesNotMatch(await res.text(), /photo-1|pdf-1/);
    }
  }
});

test('ログインしていない人には、ファイルがあるかどうかも教えない', async () => {
  assert.equal((await open('slip_999_9.jpg')).status, 401);
  assert.equal((await open('slip_999_9.jpg', { cookie: alive })).status, 404);
});

test('ログイン中なら返す。端末に残る写しは、開くたびにサーバーへ確認させる', async () => {
  const res = await open(PHOTO, { cookie: alive });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(await res.text(), 'photo-1');
  // public だと途中の機器にも残り、max-age や immutable だとログアウト後も確認なしで開けてしまう
  assert.equal(res.headers.get('cache-control'), 'private, no-cache');
});

test('2回目からは写真を送り直さない。ただしログアウトしていれば、写しも使わせない', async () => {
  const etag = (await open(PHOTO, { cookie: alive })).headers.get('etag');
  assert.ok(etag);
  const again = await open(PHOTO, { cookie: alive, 'if-none-match': etag });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  assert.equal(again.headers.get('cache-control'), 'private, no-cache');
  assert.equal((await open(PHOTO, { 'if-none-match': etag })).status, 401);
  assert.equal((await open(PHOTO, { cookie: loggedOut, 'if-none-match': etag })).status, 401);
});

test('同じ名前で写真を差し替えたら（再圧縮）、新しいほうを返す', async () => {
  const name = 'slip_2_1.jpg';
  fs.writeFileSync(path.join(dir, name), 'before');
  const etag = (await open(name, { cookie: alive })).headers.get('etag');
  assert.ok(etag);
  fs.writeFileSync(path.join(dir, name), 'after!!');
  const res = await open(name, { cookie: alive, 'if-none-match': etag });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'after!!');
});

test('写真のアドレスを直接開いたら、ログイン画面へ案内する。ログイン後はその写真へ戻る', async () => {
  assert.equal(matches({ config, url: `/slips/${PHOTO}` }), true);
  assert.equal(matches({ config, url: '/slips/doc_1_a.PNG' }), true);
  const res = await proxy(request(PHOTO));
  const to = new URL(res.headers.get('location') ?? '', 'http://192.168.1.252:1229');
  assert.equal(to.pathname, '/login');
  assert.equal(to.searchParams.get('next'), `/slips/${PHOTO}`);
  assert.equal((await proxy(request(PHOTO, { cookie: alive }))).headers.get('location'), null);
});

test('ログイン画面のロゴやアイコンは、ログイン前でも出る', () => {
  for (const url of ['/inatetsu-logo.jpg', '/icon-192.png', '/apple-touch-icon.png', '/manifest.json', '/favicon.ico']) {
    assert.equal(matches({ config, url }), false, url);
  }
});

test('縮小画像の入口（/_next/image）は閉じておく。作り置きの縮小版を、ログインを確かめずに返すため', async () => {
  const { default: nextConfig } = await import('../next.config.ts');
  assert.equal(nextConfig.images?.unoptimized, true);
});
