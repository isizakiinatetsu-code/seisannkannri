// 本番 Supabase から常駐PCの Postgres + ローカル画像へ、データと伝票画像を移す（一度きり）。
// ⚠ 自社サーバーを使い始めた後は使わない（使おうとすると止まる）。両方で別々に番号が付いていくので、写真が別の予定に付いてしまう。
//   切り替えの時期に旧システムで撮った写真は、scripts/import-old-photos.mjs で移す。
//
// 実行（常駐PCで、db コンテナが起動している状態で）:
//   docker compose -f docker-compose.lan.yml --profile migrate run --rm migrate
//
// 必要な環境変数（.env から渡す）:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY … 移行元（本番）
//   DATABASE_URL                            … 移行先（同梱Postgres。composeが自動設定）
//   IMAGE_DIR                               … 画像の保存先（composeが /data/slips に設定）
import { promises as fs } from 'node:fs';
import path from 'node:path';

// SupabaseのStorage公開URLを /slips/<filename> に相対化する。既に相対ならそのまま。
export function toRelativeSlipPath(url) {
  if (!url) return url;
  const noQuery = String(url).split('?')[0];
  const name = noQuery.split('/').pop();
  return `/slips/${name}`;
}

// 移行先スキーマの全列（この順で INSERT する）。本番に無い列は null になる。
export const DELIVERY_COLS = [
  'id', 'delivery_date', 'delivery_time', 'project_name', 'item', 'specification',
  'vendor', 'unload_location', 'storage_location', 'quantity', 'unit', 'order_number',
  'notes', 'status', 'delivered_at', 'slip_image_path', 'created_by', 'unloaded_by',
  'is_partial', 'deleted', 'sheet_no', 'original_delivery_date', 'created_at', 'updated_at',
];
const SLIP_COLS = ['id', 'delivery_id', 'slip_image_path', 'created_at'];

/** 時刻を 100万分の1秒まで（JS の Date では 1000分の1秒までしか見られない）。時差の書き方が違っても同じになる */
const stamp = (t) => Math.floor(Date.parse(t) / 1000) + (/\.\d+/.exec(t)?.[0].replace(/0+$/, '') ?? '');
/** 引っ越しで写した、同じ予定か。番号だけでは、切り替えの後に両方で別々に付いた番号と重なるので、作った時刻も見る */
export const isCopy = (a, b) => a.id === b.id && stamp(a.created_at) === stamp(b.created_at);

// テーブルの全行をページングで取得する。
export async function fetchAll(supabase, table, orderCol, cols = '*') {
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table).select(cols)
      .order(orderCol, { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`${table} 取得失敗: ${error.message}`);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

async function main() {
  const { createClient } = await import('@supabase/supabase-js');
  const pg = await import('pg');
  const { Pool } = pg.default ?? pg;

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const DATABASE_URL = process.env.DATABASE_URL;
  const IMAGE_DIR = process.env.IMAGE_DIR || path.join(process.cwd(), 'data', 'slips');
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY が必要です');
  if (!DATABASE_URL) throw new Error('DATABASE_URL が必要です');

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
  const pool = new Pool({ connectionString: DATABASE_URL });

  // 固定列・idを保持して一括INSERT（識別子列は overriding system value）。再実行時は既存idをスキップ。
  async function bulkInsert(client, table, cols, rows) {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const vals = [];
      const rowsSql = chunk.map((r) => {
        const ph = cols.map((c) => {
          let v = r[c] ?? null;
          if (c === 'slip_image_path') v = v ? toRelativeSlipPath(v) : null;
          vals.push(v);
          return `$${vals.length}`;
        });
        return `(${ph.join(', ')})`;
      });
      await client.query(
        `insert into ${table} (${cols.join(', ')}) overriding system value values ${rowsSql.join(', ')} on conflict (id) do nothing`,
        vals,
      );
    }
  }

  const client = await pool.connect();
  try {
    const deliveries = await fetchAll(supabase, 'deliveries', 'id');
    const here = new Map((await client.query('select to_json(d) as d from (select id, created_at from deliveries) d')).rows.map(({ d }) => [d.id, d]));
    if (deliveries.some((d) => here.has(d.id) && !isCopy(here.get(d.id), d))) {
      throw new Error('自社サーバーを使い始めた後なので、やめました（何も変えていません）。旧システムに残った写真は scripts/import-old-photos.mjs で移してください。');
    }
    console.log(`deliveries: ${deliveries.length} 件を移行`);
    await bulkInsert(client, 'deliveries', DELIVERY_COLS, deliveries);
    await client.query(
      `select setval(pg_get_serial_sequence('deliveries','id'), greatest((select coalesce(max(id),1) from deliveries),1))`,
    );

    const slips = await fetchAll(supabase, 'delivery_slips', 'id');
    console.log(`delivery_slips: ${slips.length} 件を移行`);
    await bulkInsert(client, 'delivery_slips', SLIP_COLS, slips);
    await client.query(
      `select setval(pg_get_serial_sequence('delivery_slips','id'), greatest((select coalesce(max(id),1) from delivery_slips),1))`,
    );

    const contacts = await fetchAll(supabase, 'daily_contacts', 'contact_date');
    console.log(`daily_contacts: ${contacts.length} 件を移行`);
    for (const r of contacts) {
      await client.query(
        `insert into daily_contacts (contact_date, contact, updated_at) values ($1, $2, $3)
         on conflict (contact_date) do update set contact = excluded.contact, updated_at = excluded.updated_at`,
        [r.contact_date, r.contact ?? null, r.updated_at ?? new Date().toISOString()],
      );
    }
  } finally {
    client.release();
    await pool.end();
  }

  // 伝票画像を Storage からダウンロードしてローカルへ保存。
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  const PAGE = 100;
  let offset = 0;
  let saved = 0;
  for (;;) {
    const { data, error } = await supabase.storage.from('slips').list('', {
      limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`storage list 失敗: ${error.message}`);
    const batch = data ?? [];
    for (const f of batch) {
      if (!f.name || f.name.endsWith('/') || f.name.includes('/') || f.name.includes('..')) continue;
      const { data: blob, error: dlErr } = await supabase.storage.from('slips').download(f.name);
      if (dlErr || !blob) { console.warn(`画像DL失敗（スキップ）: ${f.name}: ${dlErr?.message ?? ''}`); continue; }
      const buf = Buffer.from(await blob.arrayBuffer());
      await fs.writeFile(path.join(IMAGE_DIR, f.name), buf);
      saved++;
    }
    if (batch.length < PAGE) break;
    offset += PAGE;
  }
  console.log(`画像: ${saved} 件を ${IMAGE_DIR} に保存`);
  console.log('✅ 移行完了');
}

// 直接実行されたときだけ移行を走らせる（テストからのimportでは実行しない）。
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('migrate-from-supabase.mjs')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
