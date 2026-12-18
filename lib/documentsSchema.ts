// 「資料」タブの保存テーブルを「無ければ作る」。物件(project_name)ごと、または
// 全物件共通(project_name = null)に PDF / DXF / JPG などの資料を紐づける。
// ファイル本体は storage(doc_ プレフィックス)に保存し、ここにはメタデータだけ持つ。
import { run } from './db';

const DDL = `
create table if not exists documents (
  id          bigint generated always as identity primary key,
  project_name text,                    -- null = 全物件共通
  file_name    text not null,           -- 表示用の元ファイル名
  file_path    text not null,           -- 配信パス（/slips/doc_...）
  kind         text not null,           -- 'pdf' | 'jpg' | 'png' | 'dxf' | 'other'
  uploaded_by  text,
  created_at   timestamptz not null default now()
);
create index if not exists idx_documents_project on documents (project_name);
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensureDocumentsSchema(): Promise<void> {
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
