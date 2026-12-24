import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { requireEditRole } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { filesOf } from '@/lib/prepared';
import { checkName } from '@/lib/fileNames';

// 名前を変える。編集権限必須。{ name }。変わるのは表示用の名前だけで、ファイル本体・書き込み・計測はそのまま。
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
  try {
    await ensureDocumentsSchema();
    const row = await one<{ file_name: string }>('select file_name from documents where id = $1', [id]);
    if (!row) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    const checked = checkName(String(body?.name ?? ''), 'file', row.file_name);
    if ('error' in checked) return NextResponse.json(checked, { status: 400 });
    // 同じ場所に同じ名前があれば変えない（資料とIFCは別の一覧なので、分けて見る）
    const done = await one(
      `update documents d set file_name = $2 where d.id = $1 and not exists (
         select 1 from documents o where o.id <> d.id and o.file_name = $2 and o.subfolder = d.subfolder
            and coalesce(o.project_name, '') = coalesce(d.project_name, '') and (o.kind = 'ifc') = (d.kind = 'ifc'))
       returning d.id`,
      [id, checked.name],
    );
    return done ? NextResponse.json(checked) : NextResponse.json({ error: `「${checked.name}」は既にあります。別の名前にしてください` }, { status: 409 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: '名前を変えられませんでした' }, { status: 500 });
  }
}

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
