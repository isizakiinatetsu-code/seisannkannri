// 自社サーバー(常駐PC)の PostgreSQL に接続する薄いヘルパ。
// Supabase(supabase-js) の置き換え。DATABASE_URL で接続する。
import { Pool, types, type QueryResultRow } from 'pg';

// PostgreSQL の DATE 型(OID 1082)は、既定だと pg がローカルタイムゾーンの
// JS Date に変換してしまい、表示・絞り込みで日付が1日ずれる（例: 12/16 の納入が
// 12/15 や「予定なし」になる）。'YYYY-MM-DD' の文字列のまま返して防ぐ。
types.setTypeParser(1082, (v) => v);

// timestamptz 型(OID 1184)は既定だと JS Date に変換される。Supabase(supabase-js)
// 時代は ISO 文字列で返っていたため、サーバー側で文字列として扱うコード
// （created_at.localeCompare などの並び替え）が Date だと壊れる。ISO 文字列(UTC)に
// 揃えて返し、Supabase と同じ振る舞いにする。
types.setTypeParser(1184, (v) => (v == null ? v : new Date(v).toISOString()));

let pool: Pool | null = null;

/** 接続プールを返す（遅延生成）。DATABASE_URL が無ければ明確なエラーで即落ちする。 */
export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL が設定されていません');
    pool = new Pool({ connectionString: url });
  }
  return pool;
}

/** SELECT などの結果行を配列で返す。 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  const res = await getPool().query<T>(sql, params as unknown[] | undefined);
  return res.rows;
}

/** 先頭1行を返す（0件なら null）。 */
export async function one<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[],
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/** INSERT/UPDATE/DELETE の影響行数を返す。 */
export async function run(sql: string, params?: unknown[]): Promise<number> {
  const res = await getPool().query(sql, params as unknown[] | undefined);
  return res.rowCount ?? 0;
}
