import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { ensurePrepared, preparingProgress } from '@/lib/prepareQueue';
import type { PreparedRow } from '@/lib/prepared';

// IFC・DXFを、すぐ開ける形に準備できているか。
// GET : 開くときと「準備中」の間に問い合わせる。中断されていた準備はここで再開し、順番の先頭に回す。
// POST: 失敗した準備をもう一度行う。
async function handle(req: NextRequest, params: Promise<{ id: string }>, retry: boolean) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const docId = Number((await params).id);
  if (!Number.isInteger(docId) || docId <= 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  try {
    await ensureDocumentsSchema();
    const row = await one<PreparedRow & { id: number }>(
      'select id, kind, file_path, model_status, model_path from documents where id = $1',
      [docId],
    );
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await ensurePrepared(row, { retry, first: true });
    return NextResponse.json({
      model_status: row.model_status,
      model_path: row.model_path,
      ...preparingProgress(docId),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: NextRequest, { params }: Ctx) => handle(req, params, false);
export const POST = (req: NextRequest, { params }: Ctx) => handle(req, params, true);
