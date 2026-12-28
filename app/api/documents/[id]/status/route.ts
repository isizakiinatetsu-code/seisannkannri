import { NextRequest, NextResponse } from 'next/server';
import { findDoc, needLogin, noFile } from '@/lib/documentAccess';
import { getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { ensurePrepared, preparingProgress } from '@/lib/prepareQueue';
import type { PreparedRow } from '@/lib/prepared';
import { fail } from '@/lib/apiError';

// IFC・DXFを、すぐ開ける形に準備できているか。
// GET : 開くときと「準備中」の間に問い合わせる。中断されていた準備はここで再開し、順番の先頭に回す。
// POST: 失敗した準備をもう一度行う。
async function handle(req: NextRequest, params: Promise<{ id: string }>, retry: boolean) {
  const user = await getCurrentUser(req);
  if (!user) return needLogin();
  const docId = Number((await params).id);
  if (!Number.isSafeInteger(docId) || docId <= 0) return noFile();
  try {
    await ensureDocumentsSchema();
    const row = await findDoc<PreparedRow & { id: number }>(docId, user, 'id, kind, file_path, model_status, model_path');
    if (!row) return noFile();
    await ensurePrepared(row, { retry, first: true });
    return NextResponse.json({
      model_status: row.model_status,
      model_path: row.model_path,
      ...preparingProgress(docId),
    });
  } catch (e) {
    return fail(e);
  }
}

type Ctx = { params: Promise<{ id: string }> };
export const GET = (req: NextRequest, { params }: Ctx) => handle(req, params, false);
export const POST = (req: NextRequest, { params }: Ctx) => handle(req, params, true);
