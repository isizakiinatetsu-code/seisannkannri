import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from './session';
import { getSessionUser } from './users';
import { ensureAuthSchema } from './authSchema';
import { canEdit, canManageUsers } from './authz';
import type { AppRole, AppUser } from './authTypes';

export { AUTH_COOKIE } from './authCookie';
export type Role = AppRole;
export type { AppUser };

// Cookie の署名付きセッションIDを検証し、DBから現在のユーザーを返す。
// セッションが消えている/ユーザーが無効化・削除されていれば null（＝即ログアウト）。
export async function getCurrentUser(req: NextRequest): Promise<AppUser | null> {
  await ensureAuthSchema();
  const sid = await verifyToken(req.cookies.get('inatetsu_session')?.value);
  if (!sid) return null;
  return getSessionUser(sid);
}

export async function getRoleFromRequest(req: NextRequest): Promise<Role | null> {
  const u = await getCurrentUser(req);
  return u ? u.role : null;
}

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
}
function forbidden(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 });
}

// 互換API: 既存の書き込みルートは `const denied = await requireEditRole(req); if (denied) return denied;`
export async function requireEditRole(req: NextRequest): Promise<NextResponse | null> {
  const u = await getCurrentUser(req);
  if (!u) return unauthorized();
  if (!canEdit(u.role)) return forbidden('編集権限がありません（購買課・総務のみ操作できます）');
  return null;
}

// 参照系ルート用: ログイン中（＝有効なセッションが DB にある）ことだけを要求する。
// proxy は Cookie 署名しか見ないため、削除/無効化されたユーザーの残存Cookieを
// ここ（Node 側の DB 参照）で弾く。これが無いと GET は最大90日間読めてしまう。
export async function requireUser(req: NextRequest): Promise<NextResponse | null> {
  const u = await getCurrentUser(req);
  if (!u) return unauthorized();
  return null;
}

export async function requireAdmin(req: NextRequest): Promise<NextResponse | null> {
  const u = await getCurrentUser(req);
  if (!u) return unauthorized();
  if (!canManageUsers(u.role)) return forbidden('管理者権限がありません');
  return null;
}
