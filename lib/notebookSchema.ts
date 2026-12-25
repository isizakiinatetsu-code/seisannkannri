// 「ノート」タブの保存テーブルを「無ければ作る」。1プロセス1回だけ実行する（documentsSchema と同じ方式）。
// 本人だけが見える。書き込みはページごとに持ち、並べ替えても中身の行は動かさない（pos だけが変わる）。
import { run } from './db';

const DDL = `
create table if not exists notebooks (
  id          bigint generated always as identity primary key,
  user_id     bigint not null,            -- 持ち主（app_users.id）
  title       text not null,
  cover       text,                       -- 1ページ目の小さな絵（data:image/jpeg;base64,…）
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_notebooks_user on notebooks (user_id, updated_at desc);

create table if not exists notebook_pages (
  id          bigint generated always as identity primary key,
  notebook_id bigint not null references notebooks (id) on delete cascade,
  pos         int not null,               -- 並び順
  kind        text not null,              -- 'grid' | 'ruled' | 'plain' | 'pdf' | 'photo' | 'dxf'
  file        text,                       -- 取り込んだファイル（note_<持ち主のID>_…）。dxf は下絵の画像(jpg)
  file_page   int,                        -- PDFの何ページ目か
  source_document_id bigint,              -- dxf の取り込み元の資料（documents.id）。DXFで書き出すときの元図・寸法に使う
  w           double precision not null,  -- 大きさ(mm)
  h           double precision not null,
  color       text not null default 'white', -- 用紙の色（white | yellow）
  strokes     json not null default '[]', -- 書き込み（lib/ink.ts の Stroke。ページの左上が原点）
  rev         int not null default 0,     -- 書き込みを保存するたびに1つ進む
  editor      text,                       -- 最後に保存した画面（返事が届かずに送り直してきたとき、同じ画面と分かるように）
  updated_at  timestamptz not null default now()
);
create index if not exists idx_notebook_pages_book on notebook_pages (notebook_id, pos);
-- 既にあるノートのテーブルにも色の列を足す（無ければ）。既存ページは白になる。
alter table notebook_pages add column if not exists color text not null default 'white';
-- 既にあるテーブルにも、DXFの取り込み元の列を足す（無ければ）。
alter table notebook_pages add column if not exists source_document_id bigint;
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成。複数回呼んでも実処理は1回だけ。 */
export function ensureNotebookSchema(): Promise<void> {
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
