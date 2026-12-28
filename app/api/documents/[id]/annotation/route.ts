import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { findDoc, mayChange, needLogin, noFile } from '@/lib/documentAccess';
import { DOC_INK, readSheets, writeSheet } from '@/lib/inkSheets';
import { fail, jsonOf } from '@/lib/apiError';

// 【ファイル】のPDF・写真への書き込み。元のファイルは変わらない。
// 共有：みんなに見える。保存できるのは編集権限のある人だけ。 / 個人：本人だけに見える。閲覧だけの人も保存できる。
// 個人ファイルの書き込みは、いつも個人。

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const { id } = await params;
    if (!/^\d{1,18}$/.test(id)) return noFile();
    await ensureDocumentsSchema();
    if (!await findDoc(id, user)) return noFile();
    return NextResponse.json(await readSheets(DOC_INK, id, user));
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const { id } = await params;
    if (!/^\d{1,18}$/.test(id)) return noFile();
    const body = await jsonOf(req);
    await ensureDocumentsSchema();
    const doc = await findDoc(id, user);
    if (!doc) return noFile();
    if (body.to === 'shared') {
      if (doc.mine) return NextResponse.json({ error: '個人ファイルの書き込みは、共有保存できません' }, { status: 400 });
      const denied = mayChange(user, false);
      if (denied) return denied;
    }
    return await writeSheet(DOC_INK, id, user, body);
  } catch (e) {
    return fail(e);
  }
}
