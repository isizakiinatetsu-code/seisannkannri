// ユーザー・セッション・招待のデータ層（Postgres）。
// 認可の判定は lib/authz（純関数）に分離。ここはDBアクセスのみ。
import { randomBytes } from 'node:crypto';
import { query, one, run } from './db';
import type { AppRole, AppUser } from './authTypes';

export type { AppRole, AppUser } from './authTypes';

export type UserWithHash = AppUser & { passwordHash: string | null };

export class DuplicateError extends Error {
  field: 'login_id' | 'email' | 'unknown';
  constructor(field: 'login_id' | 'email' | 'unknown') {
    super(field === 'email' ? 'このメールアドレスは既に使われています' : 'このログインIDは既に使われています');
    this.name = 'DuplicateError';
    this.field = field;
  }
}

interface UserRow {
  id: string | number;
  login_id: string;
  email: string | null;
  display_name: string | null;
  department: string | null;
  role: AppRole;
  disabled: boolean;
  last_login_at: Date | string | null;
  password_hash?: string | null;
}

function mapUser(r: UserRow): AppUser {
  return {
    id: Number(r.id),
    loginId: r.login_id,
    email: r.email,
    displayName: r.display_name,
    department: r.department,
    role: r.role,
    disabled: r.disabled,
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
  };
}

function isUniqueViolation(e: unknown): { field: 'login_id' | 'email' | 'unknown' } | null {
  const err = e as { code?: string; constraint?: string; detail?: string };
  if (err?.code !== '23505') return null;
  const hay = `${err.constraint ?? ''} ${err.detail ?? ''}`;
  if (hay.includes('email')) return { field: 'email' };
  if (hay.includes('login_id')) return { field: 'login_id' };
  return { field: 'unknown' };
}

// ---- ユーザー ----

export interface CreateUserInput {
  loginId: string;
  email?: string | null;
  displayName?: string | null;
  department?: string | null;
  role: AppRole;
}

export async function createUser(input: CreateUserInput): Promise<AppUser> {
  try {
    const row = await one<UserRow>(
      `insert into app_users (login_id, email, display_name, department, role)
       values ($1, $2, $3, $4, $5) returning *`,
      [
        input.loginId,
        input.email ?? null,
        input.displayName ?? null,
        input.department ?? null,
        input.role,
      ],
    );
    return mapUser(row as UserRow);
  } catch (e) {
    const dup = isUniqueViolation(e);
    if (dup) throw new DuplicateError(dup.field);
    throw e;
  }
}

export async function getUserByLoginId(loginId: string): Promise<UserWithHash | null> {
  const row = await one<UserRow>(`select * from app_users where login_id = $1`, [loginId]);
  if (!row) return null;
  return { ...mapUser(row), passwordHash: row.password_hash ?? null };
}

export async function getUserById(id: number): Promise<AppUser | null> {
  const row = await one<UserRow>(`select * from app_users where id = $1`, [id]);
  return row ? mapUser(row) : null;
}

/** 管理画面一覧用。invitePending = パスワード未設定（＝まだ招待を受諾していない）。 */
export type AdminUser = AppUser & { invitePending: boolean };

export async function listUsers(): Promise<AdminUser[]> {
  const rows = await query<UserRow>(
    `select * from app_users
     order by case role when 'admin' then 0 when 'edit' then 1 else 2 end, login_id`,
  );
  return rows.map((r) => ({ ...mapUser(r), invitePending: !r.password_hash }));
}

export interface UpdateUserPatch {
  email?: string | null;
  displayName?: string | null;
  department?: string | null;
  role?: AppRole;
  disabled?: boolean;
}

export async function updateUser(id: number, patch: UpdateUserPatch): Promise<AppUser> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  let i = 1;
  const add = (col: string, val: unknown) => {
    sets.push(`${col} = $${i++}`);
    vals.push(val);
  };
  if (patch.email !== undefined) add('email', patch.email);
  if (patch.displayName !== undefined) add('display_name', patch.displayName);
  if (patch.department !== undefined) add('department', patch.department);
  if (patch.role !== undefined) add('role', patch.role);
  if (patch.disabled !== undefined) add('disabled', patch.disabled);
  sets.push(`updated_at = now()`);
  vals.push(id);
  try {
    const row = await one<UserRow>(
      `update app_users set ${sets.join(', ')} where id = $${i} returning *`,
      vals,
    );
    if (!row) throw new Error('user not found');
    return mapUser(row);
  } catch (e) {
    const dup = isUniqueViolation(e);
    if (dup) throw new DuplicateError(dup.field);
    throw e;
  }
}

export async function setPassword(id: number, passwordHash: string): Promise<void> {
  await run(`update app_users set password_hash = $1, updated_at = now() where id = $2`, [
    passwordHash,
    id,
  ]);
}

export async function deleteUser(id: number): Promise<void> {
  await run(`delete from app_users where id = $1`, [id]);
}

export async function countAdmins(): Promise<number> {
  const row = await one<{ c: string }>(
    `select count(*)::text as c from app_users where role = 'admin' and disabled = false`,
  );
  return row ? Number(row.c) : 0;
}

export async function touchLastLogin(id: number): Promise<void> {
  await run(`update app_users set last_login_at = now() where id = $1`, [id]);
}

// ---- セッション ----

export async function createSession(userId: number, maxAgeSec: number): Promise<{ id: string }> {
  const id = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + maxAgeSec * 1000).toISOString();
  await run(`insert into user_sessions (id, user_id, expires_at) values ($1, $2, $3)`, [
    id,
    userId,
    expires,
  ]);
  return { id };
}

export async function getSessionUser(sessionId: string): Promise<AppUser | null> {
  const row = await one<UserRow>(
    `select u.* from user_sessions s
       join app_users u on u.id = s.user_id
      where s.id = $1 and s.expires_at > now() and u.disabled = false`,
    [sessionId],
  );
  return row ? mapUser(row) : null;
}

export async function deleteSession(sessionId: string): Promise<void> {
  await run(`delete from user_sessions where id = $1`, [sessionId]);
}

export async function deleteUserSessions(userId: number): Promise<void> {
  await run(`delete from user_sessions where user_id = $1`, [userId]);
}

// ---- 招待 ----

export async function createInvite(userId: number, ttlSec: number): Promise<{ token: string }> {
  const token = randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + ttlSec * 1000).toISOString();
  await run(
    `insert into user_invites (token, user_id, expires_at) values ($1, $2, $3)`,
    [token, userId, expires],
  );
  return { token };
}

export async function consumeInvite(token: string): Promise<{ userId: number } | null> {
  const row = await one<{ user_id: string | number }>(
    `update user_invites set used_at = now()
      where token = $1 and used_at is null and expires_at > now()
      returning user_id`,
    [token],
  );
  return row ? { userId: Number(row.user_id) } : null;
}

// 招待トークンから、消費せずにログインID・表示名を引く（設定画面での表示用）。
export async function peekInvite(
  token: string,
): Promise<{ userId: number; loginId: string; displayName: string | null } | null> {
  const row = await one<{ user_id: string | number; login_id: string; display_name: string | null }>(
    `select i.user_id, u.login_id, u.display_name
       from user_invites i
       join app_users u on u.id = i.user_id
      where i.token = $1 and i.used_at is null and i.expires_at > now()`,
    [token],
  );
  return row
    ? { userId: Number(row.user_id), loginId: row.login_id, displayName: row.display_name }
    : null;
}
