import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getUserByLoginId, setPassword } from '@/lib/users';
import { hashPassword, verifyPassword } from '@/lib/password';
import { MIN_PASSWORD_LEN } from '@/lib/authConfig';
import { jsonOf } from '@/lib/apiError';

export async function POST(req: NextRequest) {
  const me = await getCurrentUser(req);
  if (!me) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });

  const { currentPassword, newPassword } = await jsonOf(req)
    .catch(() => ({ currentPassword: undefined, newPassword: undefined }));

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return NextResponse.json({ error: '入力が正しくありません' }, { status: 400 });
  }
  if (newPassword.length < MIN_PASSWORD_LEN) {
    return NextResponse.json(
      { error: `パスワードは${MIN_PASSWORD_LEN}文字以上で設定してください` },
      { status: 400 },
    );
  }

  const withHash = await getUserByLoginId(me.loginId);
  if (!withHash || !withHash.passwordHash) {
    return NextResponse.json({ error: 'アカウントが利用できません' }, { status: 400 });
  }
  const ok = await verifyPassword(currentPassword, withHash.passwordHash);
  if (!ok) {
    return NextResponse.json({ error: '現在のパスワードが正しくありません' }, { status: 400 });
  }

  await setPassword(me.id, await hashPassword(newPassword));
  return NextResponse.json({ ok: true });
}
