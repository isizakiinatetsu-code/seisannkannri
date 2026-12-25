// 材料入荷チェックシートの保存テーブルを「無ければ作る」。既存DBにも安全に適用でき、
// 1プロセス1回だけ実行する（ensureAuthSchema と同じ方式）。
// 手書きはストローク（JSON）で保存し、あとで開いて追記・修正できる。1予定1シート。
import { run } from './db';

const DDL = `
create table if not exists check_sheets (
  id          bigint generated always as identity primary key,
  delivery_id bigint not null references deliveries (id) on delete cascade,
  form_type   text not null check (form_type in ('plate','steel')),
  strokes     jsonb not null default '[]'::jsonb,
  updated_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (delivery_id)
);
create index if not exists idx_check_sheets_delivery on check_sheets (delivery_id);
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensureCheckSheetSchema(): Promise<void> {
  if (!ensured) {
    ensured = run(DDL)
      .then(() => undefined)
      .catch((e) => {
        ensured = null; // 失敗時は次回再試行できるようにする
        throw e;
      });
  }
  return ensured;
}
