// 認証まわりのテーブルを「無ければ作る」。既存DB（データ投入済み）にも安全に適用でき、
// 1プロセス1回だけ実行する。admin が1人も居なければ .env から初期管理者を作る。
import { run, one } from './db';
import { hashPassword } from './password';

const DDL = `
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
create table if not exists user_invites (
  token      text primary key,
  user_id    bigint not null references app_users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_user_invites_user_id on user_invites (user_id);
create table if not exists user_sessions (
  id         text primary key,
  user_id    bigint not null references app_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists idx_user_sessions_user_id on user_sessions (user_id);
`;

let ensured: Promise<void> | null = null;

/** テーブルの冪等作成＋初期管理者。複数回呼んでも実際の処理は1回だけ。 */
export function ensureAuthSchema(): Promise<void> {
  if (!ensured) {
    ensured = doEnsure().catch((e) => {
      // 失敗したら次回再試行できるようリセットする
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

async function doEnsure(): Promise<void> {
  await run(DDL);
  await bootstrapAdmin();
}

/** admin が居なければ ADMIN_INIT_ID / ADMIN_INIT_PASSWORD から1件作成する。 */
async function bootstrapAdmin(): Promise<void> {
  const loginId = process.env.ADMIN_INIT_ID;
  const password = process.env.ADMIN_INIT_PASSWORD;
  if (!loginId || !password) return;

  const admin = await one<{ c: string }>(
    `select count(*)::text as c from app_users where role = 'admin'`,
  );
  if (admin && Number(admin.c) > 0) return;

  const dup = await one(`select 1 from app_users where login_id = $1`, [loginId]);
  if (dup) return;

  const hash = await hashPassword(password);
  await run(
    `insert into app_users (login_id, display_name, role, password_hash)
     values ($1, $2, 'admin', $3)`,
    [loginId, '管理者', hash],
  );
}
