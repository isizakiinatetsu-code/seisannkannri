import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireUser } from '@/lib/auth';

// 追加された予定を返す。
// - since 指定あり: その時刻より後に追加された分だけ（新着バナーの件数用・作成日時の新しい順）
// - since 指定なし: お知らせ一覧用。date_from〜date_to（当日含め4日間分）の納入予定を
//   納入日の早い順で返す。
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const params = new URL(req.url).searchParams;
    const since = params.get('since');
    const dateFrom = params.get('date_from');
    const dateTo = params.get('date_to');

    const cols =
      'id, delivery_date, project_name, item, created_by, created_at';

    let data;
    if (since) {
      // 新着バナー用：追加時刻の新しい順
      data = await query(
        `select ${cols} from deliveries
         where deleted = false and created_at > $1
         order by created_at desc
         limit 100`,
        [since],
      );
    } else {
      // お知らせ一覧用：指定期間の予定を納入日の早い順で
      const where: string[] = ['deleted = false'];
      const values: unknown[] = [];
      if (dateFrom) {
        values.push(dateFrom);
        where.push(`delivery_date >= $${values.length}`);
      }
      if (dateTo) {
        values.push(dateTo);
        where.push(`delivery_date <= $${values.length}`);
      }
      data = await query(
        `select ${cols} from deliveries
         where ${where.join(' and ')}
         order by delivery_date asc, delivery_time asc nulls last
         limit 200`,
        values,
      );
    }

    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
