import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { fail } from '@/lib/apiError';

// これまでに使った物件名の一覧（入力・検索・書き出しの選択肢用）。納入日の新しい物件が先。
// 画面は表示中の前後1か月分の予定しか持っていないため、全期間から集める。
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const rows = await query<{ project_name: string }>(
      `select project_name from deliveries where deleted = false and project_name <> ''
        group by project_name order by max(delivery_date) desc, project_name`,
    );
    return NextResponse.json(rows.map(r => r.project_name), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return fail(e);
  }
}
