import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { getCurrentUser } from '@/lib/auth';
import { findDoc, mayChange, needLogin, noFile } from '@/lib/documentAccess';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { filesOf } from '@/lib/prepared';
import { checkName } from '@/lib/fileNames';
import { fail, jsonOf } from '@/lib/apiError';

// 名前を変える。編集権限必須（自分の個人ファイルは、閲覧だけの人もできる）。{ name }。変わるのは表示用の名前だけで、ファイル本体・書き込み・計測はそのまま。
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(req);
  if (!user) return needLogin();
  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) return noFile();
  try {
    await ensureDocumentsSchema();
    const row = await findDoc<{ file_name: string }>(id, user, 'file_name');
    if (!row) return noFile();
    const denied = mayChange(user, row.mine);
    if (denied) return denied;
    const body = await jsonOf(req).catch(() => ({}));
    const checked = checkName(String(body?.name ?? ''), 'file', row.file_name);
    if ('error' in checked) return NextResponse.json(checked, { status: 400 });
    // 同じ場所に同じ名前があれば変えない（ファイルとIFCは別の一覧なので、分けて見る）
    const done = await one(
      `update documents d set file_name = $2 where d.id = $1 and not exists (
         select 1 from documents o where o.id <> d.id and o.file_name = $2 and o.subfolder = d.subfolder
            and coalesce(o.owner_id, 0) = coalesce(d.owner_id, 0) and coalesce(o.project_name, '') = coalesce(d.project_name, '') and (o.kind = 'ifc') = (d.kind = 'ifc'))
       returning d.id`,
      [id, checked.name],
    );
    return done ? NextResponse.json(checked) : NextResponse.json({ error: `「${checked.name}」は既にあります。別の名前にしてください` }, { status: 409 });
  } catch (e) {
    return fail(e, '名前を変えられませんでした');
  }
}

// 1件削除する。編集権限必須（自分の個人ファイルは、閲覧だけの人もできる）。レコードとファイル本体の両方を消す。
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(req);
  if (!user) return needLogin();
  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) return noFile();
  try {
    await ensureDocumentsSchema();
    const found = await findDoc(id, user);
    if (!found) return noFile();
    const denied = mayChange(user, found.mine);
    if (denied) return denied;
    const row = await one<{ kind: string; file_path: string; model_path: string | null }>(
      'delete from documents where id = $1 returning kind, file_path, model_path',
      [id],
    );
    if (!row) return noFile();
    // 本体と、準備しておいたファイルを削除（失敗しても致命的ではない）
    for (const name of filesOf(row)) await deleteFile(name);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
