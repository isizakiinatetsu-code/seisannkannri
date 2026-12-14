-- 納入管理システム: 自己ホスト Postgres 初期化スキーマ
-- postgres コンテナの初回起動時に /docker-entrypoint-initdb.d から自動実行される。
-- （supabase/schema.sql と内容は同一。全列を CREATE に含めてある。）

create table if not exists deliveries (
  id bigint generated always as identity primary key,
  delivery_date date not null,
  delivery_time text,
  project_name text not null,
  item text not null,
  specification text,
  vendor text not null,
  unload_location text not null,
  storage_location text,
  quantity numeric,
  unit text,
  order_number text,
  notes text,
  status text not null default '予定' check (status in ('予定', '納入済み')),
  delivered_at timestamptz,
  slip_image_path text,
  created_by text,                 -- 追加者（部署）: 購買課 / 総務部
  unloaded_by text,                -- 荷下ろし者（担当者名）
  is_partial boolean not null default false,  -- 一部納入（分納の途中）フラグ
  deleted boolean not null default false,     -- ソフトデリート（Sheet同期で復活させないため物理削除しない）
  sheet_no text,                   -- スプレッドシートの「No」（同期の照合に使う）
  original_delivery_date date,     -- 当初予定日（日程変更の判定基準）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 既存テーブルへの後付け（新規作成時は上の CREATE に含まれる。移行先が既存でも揃える）
alter table deliveries add column if not exists created_by text;
alter table deliveries add column if not exists unloaded_by text;
alter table deliveries add column if not exists is_partial boolean not null default false;
alter table deliveries add column if not exists deleted boolean not null default false;
alter table deliveries add column if not exists sheet_no text;
alter table deliveries add column if not exists original_delivery_date date;

create index if not exists idx_deliveries_sheet_no on deliveries (sheet_no);
create index if not exists idx_deliveries_delivery_date on deliveries (delivery_date);
create index if not exists idx_deliveries_status on deliveries (status);

-- 荷下ろし（連絡）担当者：その日ごとの連絡先を1人保存する
create table if not exists daily_contacts (
  contact_date date primary key,
  contact text,
  updated_at timestamptz not null default now()
);

-- 検索の部分一致(ILIKE '%...%')を高速化するトライグラム索引。
create extension if not exists pg_trgm;
create index if not exists idx_deliveries_project_trgm on deliveries using gin (project_name gin_trgm_ops);
create index if not exists idx_deliveries_vendor_trgm on deliveries using gin (vendor gin_trgm_ops);
create index if not exists idx_deliveries_unload_trgm on deliveries using gin (unload_location gin_trgm_ops);
create index if not exists idx_deliveries_item_trgm on deliveries using gin (item gin_trgm_ops);

create table if not exists delivery_slips (
  id bigint generated always as identity primary key,
  delivery_id bigint not null references deliveries (id) on delete cascade,
  slip_image_path text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_delivery_slips_delivery_id on delivery_slips (delivery_id);

-- updated_at を自動更新するトリガ（楽観ロックの基準に使う）
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_deliveries_updated_at on deliveries;
create trigger trg_deliveries_updated_at
  before update on deliveries
  for each row
  execute function set_updated_at();

-- ===== ユーザーアカウント（各自ログイン）=====
-- 利用者。email は任意（工場勤務者など無い人は NULL。UNIQUE だが NULL は複数可）。
-- password_hash が NULL の間は「招待中（未設定）」。
create table if not exists app_users (
  id            bigint generated always as identity primary key,
  login_id      text not null unique,
  email         text unique,
  display_name  text,
  department    text,
  password_hash text,
  role          text not null check (role in ('admin','edit','view')),
  disabled      boolean not null default false,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- 招待トークン（設定用リンク/QRに載せる一度きりの値）
create table if not exists user_invites (
  token      text primary key,
  user_id    bigint not null references app_users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_user_invites_user_id on user_invites (user_id);

-- ログインセッション（サーバー側で保持。ユーザー削除で cascade＝即ログアウト）
create table if not exists user_sessions (
  id         text primary key,
  user_id    bigint not null references app_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists idx_user_sessions_user_id on user_sessions (user_id);

drop trigger if exists trg_app_users_updated_at on app_users;
create trigger trg_app_users_updated_at
  before update on app_users
  for each row
  execute function set_updated_at();
