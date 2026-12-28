// アプリで登録・変更した予定を、スプレッドシートへ確実に反映するための控え（sheet_pending）と順番待ち。
//
// 予定をDBに書くのと同時に「まだシートに書いていない」と控えておき、書けたら控えを消す。
// 控えが残っている間は、同期がシートの古い内容でアプリの変更を上書きすることはなく、次の同期で書き直す。
// （控えが無いと、通信の失敗などでシートに書けなかった変更が、次の同期で元に戻ってしまう）
import { one, query, run } from './db';
import { appendDeliveryToSheet, pushDeliveryToSheetByNo, setSheetRowDeliveredByNo, type SheetRowFields } from './gsheetsWrite';

const DDL = `
create table if not exists sheet_pending (
  delivery_id bigint primary key references deliveries (id) on delete cascade,
  rev         int not null default 1   -- 変更のたびに増える。書いている間に次の変更が来たかどうかの判定用
)`;
let ensured: Promise<unknown> | null = null;
export const ensureSheetPending = () => (ensured ??= run(DDL).catch((e) => { ensured = null; throw e; }));

/** 予定を書くSQL（with u as (… returning *)）に続けて、同じ命令の中で控えを付ける */
export const NOTE_PENDING = 'insert into sheet_pending (delivery_id) select id from u where %s on conflict (delivery_id) do update set rev = sheet_pending.rev + 1';

// シートの読み書きは1つずつ行う。同時に動くと、番号(No)が重なったり、行の移動中に別の行へ書いたりするため。
let last: Promise<unknown> = Promise.resolve();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  // 通信が固まったままになっても、後の人を永久に待たせない
  last = Promise.race([mine.catch(() => {}), new Promise((done) => setTimeout(done, 10 * 60_000).unref())]);
  return mine;
}

type Row = SheetRowFields & { id: number; sheet_no: string | null; status: string; deleted: boolean | null };

/** 控えの1件を、今のDBの内容でシートに書く。書けたら控えを消して true。inTurn の中で呼ぶ */
async function writeOne(id: number | string): Promise<boolean> {
  const row = await one<Row & { rev: number }>('select d.*, p.rev from sheet_pending p join deliveries d on d.id = p.delivery_id where p.delivery_id = $1', [id]);
  if (!row) return true;
  if (!row.deleted) {
    if (row.sheet_no) {
      const w = await pushDeliveryToSheetByNo(row.sheet_no, row);
      if (!w.ok && w.reason !== 'row-not-found') { console.warn('sheet write-back failed:', w.reason); return false; }
    } else {
      const w = await appendDeliveryToSheet(row);
      if (!w.ok || !w.sheetNo) { console.warn('sheet append failed:', w.reason); return false; }
      await run('update deliveries set sheet_no = $1 where id = $2', [w.sheetNo, id]);
      if (row.status === '納入済み') await setSheetRowDeliveredByNo(w.sheetNo, true);
    }
  }
  await run('delete from sheet_pending where delivery_id = $1 and rev = $2', [id, row.rev]);
  return true;
}

export const writePending = (id: number | string) => inTurn(() => writeOne(id));

/** 残っている控えをまとめて書く。added=true はまだシートに行が無い予定、false は行がある予定。書けなければ次の同期に回す */
export async function writeAllPending(added: boolean): Promise<void> {
  const rows = await query<{ id: string }>(
    `select d.id from sheet_pending p join deliveries d on d.id = p.delivery_id where (d.sheet_no is null) = $1 order by d.id`, [added]);
  for (const { id } of rows) if (!(await writeOne(id))) return; // 続けても失敗するので、ここでやめる
}

/** シートにまだ書けていない予定。同期で上書きしない */
export async function pendingIds(): Promise<Set<string>> {
  return new Set((await query<{ delivery_id: string }>('select delivery_id from sheet_pending')).map((r) => String(r.delivery_id)));
}
