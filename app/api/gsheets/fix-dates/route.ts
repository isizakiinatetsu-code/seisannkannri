import { NextRequest, NextResponse } from 'next/server';
import { query, run } from '@/lib/db';
import { requireEditRole } from '@/lib/auth';

// 日付形式が "2026/6/16" のような不正なレコードを削除し、件数を返す
export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    // delivery_date に "/" が含まれるレコードを取得
    const bad = (await query(
      `select id, delivery_date, project_name, item from deliveries where delivery_date::text like '%/%'`,
    )) as unknown as { id: number }[];

    if (bad.length === 0) {
      return NextResponse.json({ deleted: 0, message: '不正な日付形式のレコードはありませんでした' });
    }

    const ids = bad.map((r) => r.id);
    await run('delete from deliveries where id = any($1)', [ids]);

    return NextResponse.json({ deleted: ids.length, samples: bad.slice(0, 5) });
  } catch (e) {
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
