import { NextRequest, NextResponse } from 'next/server';
import { requireEditRole } from '@/lib/auth';
import { updatePlating, removePlating } from '@/lib/platings';
import { coercePlatingInput, validatePlatingInput } from '@/lib/plating';
import { fail, jsonOf } from '@/lib/apiError';

// 1件の編集（編集権限）。
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await jsonOf(req);
    const err = validatePlatingInput(body);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const saved = await updatePlating(Number(id), coercePlatingInput(body));
    if (!saved) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(saved);
  } catch (e) {
    // Excel取り込み分と同じ内容（物件名・部材・業者・持込日・引取日）に編集したとき。
    if ((e as { code?: string }).code === '23505') {
      return NextResponse.json({ error: '同じ内容のめっき予定が既にあります' }, { status: 409 });
    }
    return fail(e);
  }
}

// 1件の削除（編集権限）。
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const ok = await removePlating(Number(id));
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e) {
    return fail(e);
  }
}
