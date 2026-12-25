// 「資料」タブの保存テーブルを「無ければ作る」。物件(project_name)ごと、または
// 全物件共通(project_name = null)に PDF / DXF / JPG などの資料を紐づける。
// ファイル本体は storage(doc_ プレフィックス)に保存し、ここにはメタデータだけ持つ。
//
// 小分類フォルダ対応:
//   documents.subfolder … フォルダ内のパス（'' = 直下、'一般図' や '一般図/アンカー' のように / 区切りで入れ子）
//   document_folders     … 空のフォルダも保持するための一覧（物件＋パス）
import { run } from './db';

const DDL = `
create table if not exists documents (
  id          bigint generated always as identity primary key,
  project_name text,                    -- null = 全物件共通
  file_name    text not null,           -- 表示用の元ファイル名
  file_path    text not null,           -- 配信パス（/slips/doc_...）
  kind         text not null,           -- 'pdf' | 'jpg' | 'png' | 'dxf' | 'other'
  subfolder    text not null default '',-- フォルダ内のパス（'' = 直下）
  uploaded_by  text,
  created_at   timestamptz not null default now()
);
alter table documents add column if not exists subfolder text not null default '';
-- IFC・DXF を、開く前にすぐ開ける形へ準備しておくための列（lib/prepared.ts）。
-- model_status: null(=対象外/まだ) | 'pending'(準備中) | 'ready' | 'failed'
-- model_path: 準備したファイルの配信パス（IFC→/slips/doc_….glb、DXF→/slips/doc_….cad）。ほかの種類は常にnull。
alter table documents add column if not exists model_path text;
alter table documents add column if not exists model_status text;
alter table documents add column if not exists file_size bigint; -- 本体の大きさ（byte）。null = まだ調べていない
alter table documents add column if not exists owner_id bigint; -- 個人ファイルの持ち主（app_users.id）。null = みんなのファイル
create index if not exists idx_documents_project on documents (project_name);

create table if not exists document_folders (
  id           bigint generated always as identity primary key,
  project_name text,                    -- null = 全物件共通
  path         text not null,           -- フォルダのパス（'一般図' や '一般図/アンカー'）
  scope        text not null default 'docs', -- 'docs'（資料） | 'ifc'（IFC）。タブごとにフォルダを分ける
  created_by   text,
  created_at   timestamptz not null default now()
);
-- 既存DBにも安全に適用：scope 列を足し、ユニーク制約を (持ち主, 物件, パス, scope) に張り替える
alter table document_folders add column if not exists scope text not null default 'docs';
drop index if exists idx_docfolders_uniq;
alter table document_folders add column if not exists owner_id bigint; -- 個人ファイルの中のフォルダの持ち主。null = みんなのフォルダ
drop index if exists idx_docfolders_uniq_v2;
create unique index if not exists idx_docfolders_uniq_v3 on document_folders (coalesce(owner_id, 0), coalesce(project_name, ''), path, scope);

-- 資料への「自分用の書き込み」。ログインユーザーごと・資料1つにつき1レコード。
-- 本人だけが見える個人用のレイヤーで、共有資料の原本(documents / ファイル本体)には一切反映しない。
create table if not exists document_annotations (
  id          bigint generated always as identity primary key,
  document_id bigint not null references documents (id) on delete cascade,
  user_id     bigint not null,            -- 書き込んだ本人（app_users.id）
  strokes     jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (document_id, user_id)
);
create index if not exists idx_docannot_doc_user on document_annotations (document_id, user_id);

-- 「共有保存」した書き込み。ファイル1つに1枚で、みんなに見える（上の document_annotations は、本人だけの「個人保存」）
create table if not exists document_shared_annotations (
  id          bigint generated always as identity primary key,
  document_id bigint not null unique references documents (id) on delete cascade,
  strokes     jsonb not null default '[]'::jsonb,
  updated_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- DXF図面に残した「自分用の計測」。書き込みと同じく本人だけが見え、原本のDXFには反映しない。
-- 1件1行にして、PCとiPadなど同じIDの別端末から同時に使っても互いの計測を消さないようにする。
create table if not exists document_measures (
  id          bigint generated always as identity primary key,
  document_id bigint not null references documents (id) on delete cascade,
  user_id     bigint not null,            -- 計測した本人（app_users.id）
  data        jsonb not null,             -- lib/cadMeasure.ts の Measure（図面座標）
  created_at  timestamptz not null default now()
);
create index if not exists idx_docmeasures_doc_user on document_measures (document_id, user_id);
`;

/**
 * フォルダパスを安全な形に整える。
 * - / 区切り、各階層をトリム、空要素と '.' '..' を除去
 * - 1階層60文字まで、最大8階層
 * 返り値 '' は「フォルダ直下」。
 */
export function sanitizeSubfolder(raw: string | null | undefined): string {
  if (!raw) return '';
  const segs = String(raw)
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .map((s) => s.replace(/[\\/]/g, '').slice(0, 60))
    .filter((s) => s.length > 0)
    .slice(0, 8);
  return segs.join('/');
}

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
