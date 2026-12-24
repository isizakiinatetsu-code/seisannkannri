import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { requireEditRole } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { filesOf } from '@/lib/prepared';

// 「資料」を1件削除する。編集権限必須。レコードとファイル本体の両方を消す。
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
  try {
    await ensureDocumentsSchema();
    const row = await one<{ kind: string; file_path: string; model_path: string | null }>(
      'delete from documents where id = $1 returning kind, file_path, model_path',
      [id],
    );
    if (!row) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    // 本体と、準備しておいたファイルを削除（失敗しても致命的ではない）
    for (const name of filesOf(row)) await deleteFile(name);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
