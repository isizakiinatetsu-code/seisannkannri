import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { ensureSlipAnnotationSchema } from '@/lib/slipAnnotationSchema';

// 納入伝票（原本）への手書き書き込みを取得・保存する。伝票1枚につき1レコード。
// GET: ログイン必須。伝票の情報（画像パス等）＋保存済みの手書きを返す。
// PUT: 編集権限必須。ストローク(JSON)を upsert する。

const MAX_JSON = 8 * 1024 * 1024; // ストロークJSONの上限（約8MB）

interface SlipRow {
  id: number;
  delivery_id: number;
  slip_image_path: string;
  project_name: string;
  delivery_date: string;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '伝票が見つかりません' }, { status: 404 });
  try {
    await ensureSlipAnnotationSchema();
    const slip = await one<SlipRow>(
      `select s.id, s.delivery_id, s.slip_image_path, d.project_name, d.delivery_date
         from delivery_slips s join deliveries d on d.id = s.delivery_id
        where s.id = $1`,
      [id],
    );
    if (!slip) return NextResponse.json({ error: '伝票が見つかりません' }, { status: 404 });
    const annotation = await one(
      'select id, slip_id, strokes, updated_by, updated_at from slip_annotations where slip_id = $1',
      [id],
    );
    return NextResponse.json({ slip, annotation });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '伝票が見つかりません' }, { status: 404 });
  try {
    const body = (await req.json()) as { strokes?: unknown };
    if (!Array.isArray(body.strokes)) {
      return NextResponse.json({ error: '手書きデータが不正です' }, { status: 400 });
    }
    const strokesJson = JSON.stringify(body.strokes);
    if (strokesJson.length > MAX_JSON) {
      return NextResponse.json({ error: '手書きデータが大きすぎます' }, { status: 400 });
    }

    await ensureSlipAnnotationSchema();
    const exists = await one('select id from delivery_slips where id = $1', [id]);
    if (!exists) return NextResponse.json({ error: '伝票が見つかりません' }, { status: 404 });

    const user = await getCurrentUser(req);
    const updatedBy = user?.displayName || user?.loginId || null;

    const saved = await one(
      `insert into slip_annotations (slip_id, strokes, updated_by, updated_at)
         values ($1, $2::jsonb, $3, now())
       on conflict (slip_id) do update
         set strokes = excluded.strokes,
             updated_by = excluded.updated_by,
             updated_at = now()
       returning id, slip_id, strokes, updated_by, updated_at`,
      [Number(id), strokesJson, updatedBy],
    );
    return NextResponse.json({ annotation: saved });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
