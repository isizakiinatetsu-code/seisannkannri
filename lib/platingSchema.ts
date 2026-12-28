// 「めっき予定」の保存テーブルを「無ければ作る」。1プロセス1回だけ（notebookSchema と同じ方式）。
// 納入予定とは別テーブル。1件が持込日・引取日の2つの日付を持つ。
import { run } from './db.ts';

const DDL = `
create table if not exists platings (
  id            bigint generated always as identity primary key,
  project_name  text not null,                 -- 物件名
  content       text not null default '',      -- 部材・内容
  galvanizer    text not null default '',      -- めっき業者
  dropoff_date  date,                          -- 持込日（未定は null）
  dropoff_cert  text not null default '',      -- 持込確度（空／確定／仮）
  pickup_date   date,                          -- 引取日（未定は null）
  pickup_cert   text not null default '',      -- 引取確度
  pickup_to     text not null default '',      -- 引取先
  vehicle       text not null default '',      -- 車両・台数
  note          text not null default '',      -- 備考
  source        text not null default 'manual',-- 由来（'excel' 取り込み ／ 'manual' 手入力）
  dedup_key     text not null default '',      -- Excel再取り込みの突き合わせ用（lib/plating.ts の dedupKey）
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_platings_dropoff on platings (dropoff_date);
create index if not exists idx_platings_pickup on platings (pickup_date);
-- Excel由来の重複取り込みを防ぐ（手入力は対象外なので部分インデックス）。
create unique index if not exists uq_platings_excel_key on platings (dedup_key) where source = 'excel';
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensurePlatingSchema(): Promise<void> {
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
