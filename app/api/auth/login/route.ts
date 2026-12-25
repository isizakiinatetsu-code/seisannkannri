import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE } from '@/lib/authCookie';
import { getUserByLoginId, createSession, touchLastLogin } from '@/lib/users';
import { verifyPassword } from '@/lib/password';
import { signToken } from '@/lib/session';
import { ensureAuthSchema } from '@/lib/authSchema';
import { SESSION_MAX_AGE_SEC } from '@/lib/authConfig';
import { jsonOf } from '@/lib/apiError';

export async function POST(req: NextRequest) {
  await ensureAuthSchema();
  const { loginId, password } = await jsonOf(req)
    .catch(() => ({ loginId: undefined, password: undefined }));

  if (typeof loginId !== 'string' || typeof password !== 'string') {
    return NextResponse.json({ error: 'ログインIDとパスワードを入力してください' }, { status: 400 });
  }

  const user = await getUserByLoginId(loginId.trim());
  // 存在しない・無効化済み・招待中(パスワード未設定) はまとめて同じ失敗応答にする。
  if (!user || user.disabled || !user.passwordHash) {
    return NextResponse.json({ error: 'ログインIDまたはパスワードが正しくありません' }, { status: 401 });
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    return NextResponse.json({ error: 'ログインIDまたはパスワードが正しくありません' }, { status: 401 });
  }

  const { id: sid } = await createSession(user.id, SESSION_MAX_AGE_SEC);
  await touchLastLogin(user.id);
  const token = await signToken(sid, SESSION_MAX_AGE_SEC);

  const res = NextResponse.json({ role: user.role, displayName: user.displayName });
  res.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    // 既定は true（HTTPS必須）。社内LANなどHTTPで運用する場合のみ .env で COOKIE_SECURE=false。
    secure: process.env.COOKIE_SECURE !== 'false',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
