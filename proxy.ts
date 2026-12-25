import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE } from '@/lib/authCookie';
import { verifyToken } from '@/lib/session';

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith('/login') ||
    pathname.startsWith('/setup') ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/invite') ||
    pathname.startsWith('/api/cron') ||
    pathname.startsWith('/api/cert') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon')
  ) {
    return NextResponse.next();
  }

  // 署名付きCookie（セッションID）を検証。ここはEdgeなのでDBは引かない（偽造・期限切れのみ排除）。
  // 削除済みユーザーの実排除は Node 側 getCurrentUser が担う（DBでセッションが消えるため弾かれる）。
  const sid = await verifyToken(req.cookies.get(AUTH_COOKIE)?.value);
  if (!sid) {
    if (pathname.startsWith('/api')) {
      return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
    }
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // 静的アセット（ロゴ・アイコン・manifest・テンプレート等）は認証対象外にする。
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|robots.txt|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|xlsx|webmanifest)$).*)',
    // 伝票の写真・資料は、拡張子が画像でもログインが必要
    '/slips/:path*',
  ],
};
