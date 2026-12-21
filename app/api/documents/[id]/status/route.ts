import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';

// IFCの事前変換(GLB)の状況を返す。ビューアが「変換中…」の間ポーリングし、ready になったらGLBを読む。
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  const docId = Number(id);
  if (!Number.isInteger(docId) || docId <= 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  try {
    await ensureDocumentsSchema();
    const row = await one<{ model_status: string | null; model_path: string | null }>(
      'select model_status, model_path from documents where id = $1',
      [docId],
    );
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ model_status: row.model_status, model_path: row.model_path });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
