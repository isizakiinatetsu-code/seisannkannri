// 製作台帳（出来高）の保存先を「無ければ作る」。
// 台帳は全物件が1枚なので物件ごとに分けて持ち、IFCの物件フォルダとは名前の対応で結ぶ。
import { run } from './db';

const DDL = `
create table if not exists ledger_projects (
  name       text primary key,             -- 台帳の物件名
  rows       jsonb not null,               -- lib/ledger.ts の LedgerRow[]
  file_name  text not null,
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists ledger_links (
  project_name text primary key,           -- IFCの物件フォルダ（'' = 全物件共通）
  ledger_name  text not null
);
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensureLedgerSchema(): Promise<void> {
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
