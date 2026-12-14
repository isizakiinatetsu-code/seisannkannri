import { NextRequest, NextResponse } from 'next/server';
import { one, run } from '@/lib/db';
import { requireEditRole, requireUser } from '@/lib/auth';

// その日の荷下ろし連絡先を取得
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const date = new URL(req.url).searchParams.get('date');
    if (!date) return NextResponse.json({ date: null, contact: null });
    const row = await one('select contact from daily_contacts where contact_date = $1', [date]);
    return NextResponse.json(
      { date, contact: (row as { contact?: string } | null)?.contact ?? null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}

// その日の荷下ろし連絡先を設定（編集権限が必要）
export async function PUT(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const date: string = body.date;
    const contact: string | null = (typeof body.contact === 'string' ? body.contact.trim() : '') || null;
    if (!date) return NextResponse.json({ error: '日付がありません' }, { status: 400 });
    await run(
      `insert into daily_contacts (contact_date, contact, updated_at)
       values ($1, $2, now())
       on conflict (contact_date) do update set contact = excluded.contact, updated_at = now()`,
      [date, contact],
    );
    return NextResponse.json({ date, contact });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
