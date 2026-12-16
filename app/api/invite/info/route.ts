import { NextRequest, NextResponse } from 'next/server';
import { peekInvite } from '@/lib/users';
import { ensureAuthSchema } from '@/lib/authSchema';

// 招待トークンから、ログインID・表示名を返す（パスワード設定画面での表示用）。
// トークンを持つ本人だけがアクセスする想定なので認証は不要。消費はしない。
export async function GET(req: NextRequest) {
  await ensureAuthSchema();
  const token = new URL(req.url).searchParams.get('token')?.trim() ?? '';
  if (!token) {
    return NextResponse.json({ error: 'トークンがありません' }, { status: 400 });
  }
  const info = await peekInvite(token);
  if (!info) {
    return NextResponse.json(
      { error: 'この招待リンクは無効か、期限切れか、既に使用済みです' },
      { status: 404 },
    );
  }
  return NextResponse.json({ loginId: info.loginId, displayName: info.displayName });
}
