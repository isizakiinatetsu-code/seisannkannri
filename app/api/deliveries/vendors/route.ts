import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireUser } from '@/lib/auth';

// これまでに使った業者名の一覧（入力・検索の選択肢用）。
// 画面は表示中の前後1か月分の予定しか持っていないため、全期間から集める。
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const rows = await query<{ vendor: string }>(
      `select distinct vendor from deliveries where deleted = false and vendor <> ''`,
    );
    return NextResponse.json(rows.map(r => r.vendor), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
