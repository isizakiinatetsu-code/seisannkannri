import { NextRequest, NextResponse } from 'next/server';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { listPlatings, createPlating } from '@/lib/platings';
import { coercePlatingInput, validatePlatingInput } from '@/lib/plating';
import { fail, jsonOf } from '@/lib/apiError';

// めっき予定の一覧（?from=YYYY-MM-DD&to=YYYY-MM-DD で期間指定）。ログイン必須。
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const { searchParams } = new URL(req.url);
    const data = await listPlatings(searchParams.get('from'), searchParams.get('to'));
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (e) {
    return fail(e);
  }
}

// 手入力で1件追加（編集権限）。
export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const body = await jsonOf(req);
    const err = validatePlatingInput(body);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const u = await getCurrentUser(req);
    const saved = await createPlating(coercePlatingInput(body), u?.displayName || u?.loginId || null);
    return NextResponse.json(saved, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
