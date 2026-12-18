import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { requireEditRole } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';

// 「資料」を1件削除する。編集権限必須。レコードとファイル本体の両方を消す。
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
  try {
    await ensureDocumentsSchema();
    const row = await one<{ file_path: string }>(
      'delete from documents where id = $1 returning file_path',
      [id],
    );
    if (!row) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    // /slips/doc_xxx → doc_xxx を取り出してファイル削除（失敗しても致命的ではない）
    const name = row.file_path.split('/').pop();
    if (name) await deleteFile(name);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
