import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { ensureCheckSheetSchema } from '@/lib/checkSheetSchema';
import { formTypeForItem, isCheckFormType } from '@/lib/checkSheet';

// 1予定の材料入荷チェックシート（手書きストローク）を取得・保存する。
// GET: ログイン必須。保存済みシート＋品目から推奨する様式を返す。
// PUT: 編集権限必須。様式とストローク(JSON)を upsert する（1予定1シート）。

const MAX_JSON = 6 * 1024 * 1024; // ストロークJSONの上限（約6MB）

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });
  try {
    await ensureCheckSheetSchema();
    const delivery = await one<{ item: string | null }>(
      'select item from deliveries where id = $1',
      [id],
    );
    if (!delivery) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });
    const sheet = await one(
      'select id, delivery_id, form_type, strokes, updated_by, updated_at from check_sheets where delivery_id = $1',
      [id],
    );
    return NextResponse.json({
      sheet,
      suggestedFormType: formTypeForItem(delivery.item),
      item: delivery.item,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });
  try {
    const body = (await req.json()) as { form_type?: unknown; strokes?: unknown };
    if (!isCheckFormType(body.form_type)) {
      return NextResponse.json({ error: '様式が不正です' }, { status: 400 });
    }
    if (!Array.isArray(body.strokes)) {
      return NextResponse.json({ error: '手書きデータが不正です' }, { status: 400 });
    }
    const strokesJson = JSON.stringify(body.strokes);
    if (strokesJson.length > MAX_JSON) {
      return NextResponse.json({ error: '手書きデータが大きすぎます' }, { status: 400 });
    }

    await ensureCheckSheetSchema();
    const exists = await one('select id from deliveries where id = $1', [id]);
    if (!exists) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });

    const user = await getCurrentUser(req);
    const updatedBy = user?.displayName || user?.loginId || null;

    const saved = await one(
      `insert into check_sheets (delivery_id, form_type, strokes, updated_by, updated_at)
         values ($1, $2, $3::jsonb, $4, now())
       on conflict (delivery_id) do update
         set form_type = excluded.form_type,
             strokes = excluded.strokes,
             updated_by = excluded.updated_by,
             updated_at = now()
       returning id, delivery_id, form_type, strokes, updated_by, updated_at`,
      [Number(id), body.form_type, strokesJson, updatedBy],
    );
    return NextResponse.json({ sheet: saved });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
