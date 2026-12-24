import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE } from '@/lib/authCookie';
import { consumeInvite, getUserById, setPassword, createSession, touchLastLogin } from '@/lib/users';
import { hashPassword } from '@/lib/password';
import { signToken } from '@/lib/session';
import { ensureAuthSchema } from '@/lib/authSchema';
import { SESSION_MAX_AGE_SEC, MIN_PASSWORD_LEN } from '@/lib/authConfig';
import { jsonOf } from '@/lib/apiError';

export async function POST(req: NextRequest) {
  await ensureAuthSchema();
  const { token, newPassword } = await jsonOf(req)
    .catch(() => ({ token: undefined, newPassword: undefined }));

  if (typeof token !== 'string' || typeof newPassword !== 'string') {
    return NextResponse.json({ error: '入力が正しくありません' }, { status: 400 });
  }
  if (newPassword.length < MIN_PASSWORD_LEN) {
    return NextResponse.json(
      { error: `パスワードは${MIN_PASSWORD_LEN}文字以上で設定してください` },
      { status: 400 },
    );
  }

  const consumed = await consumeInvite(token);
  if (!consumed) {
    return NextResponse.json(
      { error: 'この招待リンクは無効か、期限切れか、既に使用済みです' },
      { status: 400 },
    );
  }

  const hash = await hashPassword(newPassword);
  await setPassword(consumed.userId, hash);

  const user = await getUserById(consumed.userId);
  if (!user || user.disabled) {
    return NextResponse.json({ error: 'アカウントが利用できません' }, { status: 400 });
  }

  // そのままログインさせる。受諾＝初回ログインなので最終ログイン日時も記録する
  // （これが無いと、使っている人でも管理画面で「招待中」のまま残る）。
  await touchLastLogin(user.id);
  const { id: sid } = await createSession(user.id, SESSION_MAX_AGE_SEC);
  const signed = await signToken(sid, SESSION_MAX_AGE_SEC);
  const res = NextResponse.json({ role: user.role, displayName: user.displayName });
  res.cookies.set(AUTH_COOKIE, signed, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE !== 'false',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
