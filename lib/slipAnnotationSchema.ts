// 納入伝票（原本）への手書き書き込みの保存テーブルを「無ければ作る」。
// 伝票1枚（delivery_slips.id）につき1レコード。手書きはストローク(JSON)で保存し、
// あとで開いて追記・修正できる。入荷チェックシート(check_sheets)と同じ方式。
import { run } from './db';

const DDL = `
create table if not exists slip_annotations (
  id         bigint generated always as identity primary key,
  slip_id    bigint not null references delivery_slips (id) on delete cascade,
  strokes    jsonb not null default '[]'::jsonb,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (slip_id)
);
create index if not exists idx_slip_annotations_slip on slip_annotations (slip_id);

-- 「個人保存」した書き込み。1人に1枚で、本人だけに見える（上の slip_annotations は、みんなに見える「共有保存」）
create table if not exists slip_own_annotations (
  id         bigint generated always as identity primary key,
  slip_id    bigint not null references delivery_slips (id) on delete cascade,
  user_id    bigint not null,             -- 書き込んだ本人（app_users.id）
  strokes    jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (slip_id, user_id)
);
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensureSlipAnnotationSchema(): Promise<void> {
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
