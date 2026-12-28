// 旧システム（Vercel＋Supabase）にだけある荷下ろし写真を、自社サーバーへ移す。
// 切り替えの時期に、旧システムのほうで撮った写真のためのもの。
//
// ・旧システムは読むだけ。自社サーバーも足すだけで、今ある予定・写真は変えない・消さない。
// ・何度実行しても二重にならない（写真のファイル名で見分ける）。途中で止まっても、もう一度実行すれば残りだけ移す。
//
// 実行（サーバーで。アプリの中で動かす）:
//   docker compose -f docker-compose.lan.yml exec app node scripts/import-old-photos.mjs
// 移す写真の一覧を出し、移してよいかたずねてから移す。後ろに付けられるもの:
//   --apply        たずねずに移す
//   --all          納入伝票・発注書も移す
//   --add-missing  自社側に無い予定の写真は、旧システムの予定ごと足す
//
// 旧システムは、.env に SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY があれば、それで読む。
// 無ければ、旧システムのログイン用パスワードをたずねて、画面と同じ入口から読む（パスワードは残さない）。
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { DELIVERY_COLS, fetchAll, isCopy, toRelativeSlipPath } from './migrate-from-supabase.mjs';

const OLD_SITE = process.env.OLD_SITE || 'https://seisannkannri.vercel.app';
const IMAGE_DIR = process.env.IMAGE_DIR || path.join(process.cwd(), 'data', 'slips');
const KINDS = { recv: '荷下ろし写真', slip: '納入伝票', order: '発注書' };
const kindOf = (p) => /^\/slips\/(recv|slip|order)_[\w.-]+$/.exec(p.path)?.[1];
const fileOf = (p) => path.join(IMAGE_DIR, path.basename(p.path));

const plain = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const same = (a, b, ...cols) => cols.every((c) => plain(a[c]) === plain(b[c]));

/**
 * 旧システムの写真を、自社側の今のようすと比べて分ける。
 *   have … もうある　lost … 記録はあるが画像が無い　gone … 自社側で消した（戻さない）　rest … まだ移っていない
 * rows は 写真のパス → { id: 記録の番号, to: 付いている予定 }、files は 写真のパス → 画像の大きさ
 */
export function sortOut(photos, { rows, files }) {
  // 引っ越しで写した記録は、番号も同じ。その中でいちばん新しいものより前の写真は、引っ越しのときに全部移っている。
  // それなのに記録も画像も無いものは、その後に自社側で消した写真
  const moved = photos.reduce((n, p) => (rows.get(p.path)?.id === p.id ? Math.max(n, p.id) : n), 0);
  const out = { have: [], lost: [], gone: [], rest: [] };
  for (const p of photos) {
    const row = rows.get(p.path), file = files.get(p.path) > 0;
    out[row ? (row.to.deleted ? 'gone' : file ? 'have' : 'lost') : !file && p.id <= moved ? 'gone' : 'rest'].push(p);
  }
  return out;
}

/** 旧システムの予定 olds を、自社側のどの予定に当てるか。旧システムの予定の番号 → 自社側の予定。見つからないものは入れない */
export function findPlaces(olds, news) {
  const live = news.filter((d) => !d.deleted), found = new Map(), used = new Set();
  const put = (o, d) => { if (d) { found.set(o.id, d); used.add(d); } return d; };
  const rest = olds.toSorted((a, b) => a.id - b.id).filter((o) => !put(o, live.find((d) => isCopy(d, o)))
    // スプレッドシートの同じ行（どちらのシステムも、同じ番号 No を持つ）
    && !put(o, live.find((d) => o.sheet_no && String(d.sheet_no) === String(o.sheet_no) && same(d, o, 'project_name')
      && (same(d, o, 'delivery_date') || same(d, o, 'item')))));
  // 同じ内容の予定。いくつもあるときは、細かい所まで同じもの・まだ当てていないものを先に
  const close = (d, o) => ['specification', 'unload_location', 'delivery_time'].filter((c) => same(d, o, c)).length;
  for (const o of rest) {
    put(o, live.filter((d) => same(d, o, 'delivery_date', 'project_name', 'item', 'vendor'))
      .sort((a, b) => close(b, o) - close(a, o) || used.has(a) - used.has(b) || a.id - b.id)[0]);
  }
  return found;
}

/** 画像か PDF の中身か（途中の機械が返した、断りの文章などを写真として残さないため） */
const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || b.toString('latin1', 1, 4) === 'PNG'
  || b.toString('latin1', 8, 12) === 'WEBP' || b.subarray(0, 1024).includes('%PDF');

// ---- 旧システムを読む ----
// どちらの読み方も、photos（写真と、付いている予定。旧システムの画面に出ているものだけ）と image（画像を取る）を返す。unseen は、その読み方では見えない種類
const web = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(60_000) })
  .catch((e) => { throw new Error(`${new URL(url).host} につながりませんでした（${e.cause?.code ?? e.message}）`); });
const STOPPED = `旧システムのデータ置き場（Supabase）から返事がありません。しばらく使わないと、自動で止まることがあります。
  https://supabase.com/dashboard でプロジェクトを開き、止まっていたら動かし直して、数分たってからもう一度実行してください。`;

async function fromSupabase(url, key) {
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(url, key, { auth: { persistSession: false }, global: { fetch: web } });
  const rows = await fetchAll(supabase, 'delivery_slips', 'id', '*, deliveries(*)');
  return {
    photos: rows.filter((r) => r.deliveries && !r.deliveries.deleted)
      .map((r) => ({ id: r.id, path: toRelativeSlipPath(r.slip_image_path), created_at: r.created_at, delivery: r.deliveries })),
    image: async (p) => {
      const { data, error } = await supabase.storage.from('slips').download(path.basename(p.path));
      if (error) throw new Error(error.message);
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

/** パスワードが違えば null */
async function fromOldSite(password) {
  const login = await web(`${OLD_SITE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });
  if (login.status === 401) return null;
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const get = async (p) => {
    const res = await web(OLD_SITE + p, { headers: { cookie } });
    if (!res.ok) throw new Error(res.status >= 500 ? STOPPED : `旧システムを読めませんでした（${p}: ${res.status}）`);
    return res.json();
  };
  const rows = [...await get('/api/slips?kind=receipt'), ...await get('/api/slips')];
  // 写真の一覧には予定の一部の項目しか無いので、予定そのものを月ごとに読んで合わせる
  const full = new Map();
  for (const month of Map.groupBy(rows, (r) => r.delivery_date.slice(0, 7)).values()) {
    const days = month.map((r) => r.delivery_date).sort();
    for (const d of await get(`/api/deliveries?date_from=${days[0]}&date_to=${days.at(-1)}`)) full.set(d.id, d);
  }
  return {
    photos: rows.map((r) => ({
      id: r.id, path: toRelativeSlipPath(r.slip_image_path), url: r.slip_image_path, created_at: r.created_at,
      delivery: full.get(r.delivery_id) ?? { ...r, id: r.delivery_id, created_at: null },
    })),
    unseen: 'order',
    image: async (p) => {
      const res = await web(p.url);
      if (!res.ok) throw new Error(`画像を取れませんでした（${res.status}）`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

/** 画面でたずねる。secret は、打った文字を画面に出さない */
async function ask(question, secret = false) {
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: secret ? nowhere : process.stdout, terminal: true });
  if (secret) process.stdout.write(question);
  try { return (await rl.question(secret ? '' : question)).trim(); } finally { rl.close(); if (secret) console.log(); }
}

async function openOld() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (url && key) {
    try {
      return await fromSupabase(url, key);
    } catch (e) {
      if (!/api key|jwt|401|403/i.test(e.message)) throw new Error(`${STOPPED}\n  （${e.message}）`);
      console.log('.env にある鍵は、もう使えませんでした。旧システムの画面の入口から読みます。');
    }
  }
  if (!process.stdin.isTTY) throw new Error('旧システムのパスワードをたずねる必要があります。ssh -t を付けて実行してください。');
  for (let left = 3; left; left--) {
    const old = await fromOldSite(await ask('旧システムのログイン用パスワード（打っても画面には出ません）: ', true));
    if (old) return old;
    console.log('パスワードが違います。');
  }
  throw new Error('旧システムにログインできませんでした。');
}

// ---- 本体 ----
async function main() {
  const has = (option) => process.argv.includes(option);
  const old = await openOld();
  const { default: pg } = await import('pg');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try { await move(old, db, has); } finally { await db.end(); }
}

async function move(old, db, has) {
  console.log('旧システムと自社サーバーを見比べています…');
  const news = (await db.query('select to_json(d) as d from deliveries d')).rows.map((r) => r.d); // 旧システムから届くのと同じ形にする
  const byId = new Map(news.map((d) => [d.id, d]));
  const photos = old.photos.filter(kindOf);
  const rows = new Map((await db.query('select id, delivery_id, slip_image_path from delivery_slips')).rows
    .map((r) => [r.slip_image_path, { id: Number(r.id), to: byId.get(Number(r.delivery_id)) }]));
  const files = new Map();
  for (const p of photos) files.set(p.path, (await fs.stat(fileOf(p)).catch(() => null))?.size ?? 0);

  const wanted = has('--all') ? Object.keys(KINDS) : ['recv'];
  const mine = (list) => list.filter((p) => wanted.includes(kindOf(p)));
  const all = sortOut(photos, { rows, files });
  const [have, lost, gone, rest] = [all.have, all.lost, all.gone, all.rest].map(mine);

  const olds = [...new Map(rest.map((p) => [p.delivery.id, p.delivery])).values()];
  const places = findPlaces(olds, news);
  const erased = findPlaces(olds, news.filter((d) => d.deleted).map((d) => ({ ...d, deleted: false }))); // 自社側で消した予定
  const photosOf = (d, kind = 'recv') => [...rows].filter(([p, r]) => r.to === d && kindOf({ path: p }) === kind).map(([p]) => p);
  const go = [], none = [], twins = [];
  for (const p of rest) {
    p.to = places.get(p.delivery.id);
    (p.to ? (await twin(p)) ? twins : go : has('--add-missing') && !erased.has(p.delivery.id) ? go : none).push(p);
  }

  // ---- 一覧 ----
  const day = (d) => d.delivery_date.slice(5).split('-').map(Number).join('/');
  const show = (title, list, note = () => []) => {
    if (!list.length) return;
    console.log(`\n${title}`);
    const groups = Map.groupBy(list, (p) => p.to ?? p.delivery.id);
    const lines = [...groups.values()].map((g) => [g[0].to ?? g[0].delivery, g]);
    for (const [d, g] of lines.sort(([a], [b]) => (a.delivery_date < b.delivery_date ? -1 : 1))) {
      const notes = note(g[0], d).filter(Boolean);
      console.log(`  ${day(d)} ${d.project_name} / ${d.item} / ${d.vendor} … ${g.length}枚${notes.length ? `（${notes.join('、')}）` : ''}`);
    }
  };
  console.log(`\n旧システムの${wanted.map((k) => KINDS[k]).join('・')}: ${mine(photos).length}枚`);
  console.log(`  自社サーバーにもうある … ${have.length}枚`);
  if (lost.length) console.log(`  記録だけあって画像が無い … ${lost.length}枚（画像を取り直します）`);
  console.log(`  これから移す … ${go.length}枚`);
  if (twins.length) console.log(`  同じ写真を、もう自社側にも入れてある … ${twins.length}枚（とばします）`);
  if (none.length) console.log(`  付ける予定が自社側に無い … ${none.length}枚`);
  if (gone.length) console.log(`  自社側で消した … ${gone.length}枚（戻しません）`);
  show('これから移すもの', go, ({ to, delivery: o }) => (to ? [
    day(to) !== day(o) && `旧システムでは ${day(o)}`, !same(to, o, 'specification') && '内容・規格の書き方が違う', photosOf(to).length && `自社側に今 ${photosOf(to).length}枚あり`,
  ] : ['予定も足す']));
  show('付ける予定が自社側に無いもの', none, (p) => [erased.has(p.delivery.id) && '自社側で消した予定']);
  show('自社側で消したもの', gone);
  const odd = have.filter((p) => !isCopy(rows.get(p.path).to, p.delivery) && !same(rows.get(p.path).to, p.delivery, 'project_name'));
  show('【要確認】自社側で、別の物件の予定に付いているもの', odd, (p) => [`自社側では ${rows.get(p.path).to.project_name}`]);

  // ---- 移す ----
  const done = [], failed = [];
  const agreed = async () => {
    if (has('--apply')) return true;
    const yes = process.stdin.isTTY && plain(await ask(`\nこの ${go.length + lost.length}枚を移しますか？　移すなら y、やめるなら n を押して Enter: `)) === 'y';
    if (!yes) console.log(process.stdin.isTTY ? '移さずに終わりました。' : '\n※ まだ移していません。移すときは、最後に --apply を付けてもう一度実行してください。');
    return yes;
  };
  if (go.length + lost.length && await agreed()) {
    const added = new Map();
    for (const p of [...lost, ...go]) {
      try { await bring(p, added); done.push(p); } catch (e) { failed.push([p, e.message]); }
      if ((done.length + failed.length) % 20 === 0) console.log(`  … ${done.length + failed.length}枚まで終わりました`);
    }
    const kept = new Set((await db.query('select slip_image_path from delivery_slips where slip_image_path = any($1)', [done.map((p) => p.path)])).rows.map((r) => r.slip_image_path));
    const sound = (await Promise.all(done.map(async (p) => kept.has(p.path) && (await fs.stat(fileOf(p)).catch(() => null))?.size > 0))).filter(Boolean).length;
    console.log(`\n移しました … ${done.length}枚（記録と画像がそろっているのを確かめた … ${sound}枚）`);
    const { rows: [{ n }] } = await db.query(`select count(*)::int as n from delivery_slips s join deliveries d on d.id = s.delivery_id where s.slip_image_path like '/slips/recv\\_%' and not d.deleted`);
    console.log(`自社サーバーの画面【荷下ろし写真】に出る枚数 … ${n}枚`);
    if (failed.length) {
      console.log(`移せませんでした … ${failed.length}枚（もう一度実行すると、残りだけ移します）`);
      for (const [p, why] of failed.slice(0, 10)) console.log(`  ${day(p.delivery)} ${p.delivery.project_name} ${path.basename(p.path)}: ${why}`);
      if (failed.length > 10) console.log(`  ほか ${failed.length - 10}枚`);
    }
    if (failed.length || sound !== done.length) process.exitCode = 1;
  }

  // ---- 残りの案内 ----
  if (none.some((p) => !erased.has(p.delivery.id))) console.log('\n付ける予定が無いものも移すとき: 最後に --add-missing を付けて実行（旧システムの予定ごと足します）');
  const others = Object.keys(KINDS).filter((k) => !wanted.includes(k)).map((k) => [KINDS[k], all.rest.filter((p) => kindOf(p) === k).length]).filter(([, n]) => n);
  if (others.length) console.log(`\n${others.map(([k, n]) => `${k} ${n}枚`).join('・')} も、旧システムにだけあります。移すとき: 最後に --all を付けて実行`);
  if (old.unseen) console.log(`（${KINDS[old.unseen]}は、パスワードでの読み方では見えないので、確かめていません）`);
  const open = [...new Set(done.filter((p) => p.to && p.delivery.status === '納入済み' && p.to.status !== '納入済み').map((p) => p.to))];
  if (open.length) {
    console.log('\n写真を移した予定のうち、旧システムでは納入済み・自社側では「予定」のままのもの（必要なら画面で［納入済み］に）');
    for (const d of open) console.log(`  ${day(d)} ${d.project_name} / ${d.item} / ${d.vendor}`);
  }

  /** 手で自社側にも入れてある写真か（付ける予定に、中身のまったく同じ写真がもうあるか） */
  async function twin(p) {
    const there = photosOf(p.to, kindOf(p));
    if (!there.length || files.get(p.path) > 0) return false;
    p.data = await old.image(p).catch(() => null); // 取れなければ、移すときにもう一度取りに行く
    for (const other of p.data ? there : []) {
      if ((await fs.readFile(fileOf({ path: other })).catch(() => null))?.equals(p.data)) return true;
    }
    return false;
  }

  /** 1枚を移す */
  async function bring(p, added) {
    // 画像だけ先に来ているもの（前に途中で止まったときなど）は、記録だけ付ける
    const data = files.get(p.path) > 0 ? null : p.data ?? await old.image(p);
    if (data) {
      if (!isPicture(data)) throw new Error('写真として読めない中身でした');
      // 途中で止まっても、欠けた画像が本物の名前で残らないように、書き終えてから名前を付ける
      await fs.writeFile(`${fileOf(p)}.part`, data);
      await fs.rename(`${fileOf(p)}.part`, fileOf(p));
    }
    if (rows.has(p.path)) return; // 画像の取り直し
    await db.query('begin');
    try {
      const to = p.to?.id ?? added.get(p.delivery.id) ?? await addDelivery(p.delivery);
      const { rows: [r] } = await db.query('insert into delivery_slips (delivery_id, slip_image_path, created_at) values ($1, $2, $3) returning id', [to, p.path, p.created_at]);
      // 番号が旧システムとたまたま同じだと、引っ越しで来た記録と見分けられなくなる（sortOut）ので、付け直す
      if (Number(r.id) === p.id) await db.query('update delivery_slips set id = default where id = $1', [r.id]);
      await db.query('commit');
      if (!p.to) added.set(p.delivery.id, to);
    } catch (e) {
      await db.query('rollback');
      if (data) await fs.rm(fileOf(p), { force: true });
      throw e;
    }
  }

  /** 旧システムの予定を、自社側に足す。シートの番号(No)は、ほかの予定が使っていなければ引き継ぐ */
  async function addDelivery(o) {
    const cols = DELIVERY_COLS.filter((c) => o[c] != null && !['id', 'slip_image_path', 'updated_at'].includes(c)
      && !(c === 'sheet_no' && news.some((d) => String(d.sheet_no) === String(o.sheet_no))));
    const { rows: [d] } = await db.query(
      `insert into deliveries (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, cols.map((c) => o[c]));
    return d.id;
  }
}

// 直接実行されたときだけ動かす（テストからの import では動かさない）
if (process.argv[1]?.replace(/\\/g, '/').endsWith('import-old-photos.mjs')) {
  main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
}
