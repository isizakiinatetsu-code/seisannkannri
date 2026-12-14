import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE } from '@/lib/authCookie';
import { verifyToken } from '@/lib/session';
import { deleteSession } from '@/lib/users';

export async function POST(req: NextRequest) {
  const sid = await verifyToken(req.cookies.get(AUTH_COOKIE)?.value);
  if (sid) await deleteSession(sid).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.cookies.set(AUTH_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
