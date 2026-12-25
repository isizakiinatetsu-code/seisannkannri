// 「めっき予定」のデータ層（Postgres）。純ロジックは lib/plating.ts。
import { query, one, run, transaction } from './db.ts';
import { ensurePlatingSchema } from './platingSchema.ts';
import { dedupKey, type Plating, type PlatingInput } from './plating.ts';

// 日付は to_char で 'YYYY-MM-DD' の文字列に統一して返す（pg/PGlite どちらでもズレない）。
const COLS = `id, project_name, content, galvanizer,
  to_char(dropoff_date,'YYYY-MM-DD') as dropoff_date, dropoff_cert,
  to_char(pickup_date,'YYYY-MM-DD') as pickup_date, pickup_cert,
  pickup_to, vehicle, note, source, created_by, created_at, updated_at`;

const VALS = (p: PlatingInput): unknown[] => [
  p.project_name, p.content, p.galvanizer, p.dropoff_date || null, p.dropoff_cert,
  p.pickup_date || null, p.pickup_cert, p.pickup_to, p.vehicle, p.note,
];

/** 期間内（持込日 or 引取日 が [from,to]）の一覧。from/to が無ければ全件。 */
export async function listPlatings(from: string | null, to: string | null): Promise<Plating[]> {
  await ensurePlatingSchema();
  let where = '';
  const vals: unknown[] = [];
  if (from && to) {
    vals.push(from, to);
    where = `where (dropoff_date between $1 and $2) or (pickup_date between $1 and $2)`;
  }
  return query<Plating>(`select ${COLS} from platings ${where} order by coalesce(dropoff_date, pickup_date), id`, vals);
}

/** 手入力の追加。 */
export async function createPlating(input: PlatingInput, createdBy: string | null): Promise<Plating> {
  await ensurePlatingSchema();
  const row = await one<Plating>(
    `insert into platings (project_name, content, galvanizer, dropoff_date, dropoff_cert, pickup_date, pickup_cert, pickup_to, vehicle, note, source, dedup_key, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11,$12) returning ${COLS}`,
    [...VALS(input), dedupKey(input), createdBy],
  );
  return row as Plating;
}

/** 1件の編集（由来はそのまま）。見つからなければ null。 */
export async function updatePlating(id: number, input: PlatingInput): Promise<Plating | null> {
  await ensurePlatingSchema();
  return one<Plating>(
    `update platings set project_name=$1, content=$2, galvanizer=$3, dropoff_date=$4, dropoff_cert=$5,
       pickup_date=$6, pickup_cert=$7, pickup_to=$8, vehicle=$9, note=$10, dedup_key=$11, updated_at=now()
     where id=$12 returning ${COLS}`,
    [...VALS(input), dedupKey(input), id],
  );
}

/** 1件の削除（めっきはシート同期しないので物理削除でよい）。 */
export async function removePlating(id: number): Promise<boolean> {
  await ensurePlatingSchema();
  return (await run('delete from platings where id=$1', [id])) > 0;
}

/** Excel取り込み（upsert）。同じ突き合わせキーのExcel行は確度・引取先・車両・備考を更新、無ければ追加。
 *  手入力（source='manual'）の行には触らない。追加／更新の件数を返す。 */
export async function importPlatings(rows: PlatingInput[], createdBy: string | null): Promise<{ added: number; updated: number }> {
  await ensurePlatingSchema();
  let added = 0, updated = 0;
  await transaction(async (client) => {
    for (const r of rows) {
      const res = await client.query<{ inserted: boolean }>(
        `insert into platings (project_name, content, galvanizer, dropoff_date, dropoff_cert, pickup_date, pickup_cert, pickup_to, vehicle, note, source, dedup_key, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'excel',$11,$12)
         on conflict (dedup_key) where source='excel'
         do update set dropoff_cert=excluded.dropoff_cert, pickup_cert=excluded.pickup_cert,
           pickup_to=excluded.pickup_to, vehicle=excluded.vehicle, note=excluded.note, updated_at=now()
         returning (xmax = 0) as inserted`,
        [...VALS(r), dedupKey(r), createdBy],
      );
      if (res.rows[0]?.inserted) added++; else updated++;
    }
  });
  return { added, updated };
}
