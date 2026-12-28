import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { mayChange, needLogin } from '@/lib/documentAccess';
import { SLIP_INK, readSheets, writeSheet } from '@/lib/inkSheets';
import { ensureSlipAnnotationSchema } from '@/lib/slipAnnotationSchema';
import { fail, jsonOf } from '@/lib/apiError';

// 納入伝票（原本）への手書き書き込み。
// 共有：伝票1枚に1つで、みんなに見える。保存できるのは編集権限のある人だけ。 / 個人：本人だけに見える。閲覧だけの人も保存できる。

type Ctx = { params: Promise<{ id: string }> };
const noSlip = () => NextResponse.json({ error: '伝票が見つかりません' }, { status: 404 });
const findSlip = (id: string) => one<{ id: number; slip_image_path: string }>('select id, slip_image_path from delivery_slips where id = $1', [id]);

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const { id } = await params;
    if (!/^\d{1,18}$/.test(id)) return noSlip();
    await ensureSlipAnnotationSchema();
    const slip = await findSlip(id);
    if (!slip) return noSlip();
    return NextResponse.json({ slip, ...await readSheets(SLIP_INK, id, user) });
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const { id } = await params;
    if (!/^\d{1,18}$/.test(id)) return noSlip();
    const body = await jsonOf(req);
    const denied = body.to === 'shared' ? mayChange(user, false) : null;
    if (denied) return denied;
    await ensureSlipAnnotationSchema();
    if (!await findSlip(id)) return noSlip();
    return await writeSheet(SLIP_INK, id, user, body);
  } catch (e) {
    return fail(e);
  }
}
