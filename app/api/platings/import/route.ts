import { NextRequest, NextResponse } from 'next/server';
import { unzipSync } from 'fflate';
import { requireEditRole, getCurrentUser } from '@/lib/auth';
import { readSheetGrid } from '@/lib/platingXlsx';
import { rowsToPlatings } from '@/lib/platingImport';
import { importPlatings } from '@/lib/platings';
import { fail, formOf } from '@/lib/apiError';

// Excel（xlsx）を受け取り「予定入力」シートを取り込む（編集権限）。
// 同じ内容は更新、無ければ追加（手入力の行には触らない）。
export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const form = await formOf(req);
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Excelファイルを選んでください' }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes);
    } catch {
      return NextResponse.json({ error: 'xlsx（Excel）ファイルとして読めませんでした' }, { status: 400 });
    }
    const sheet = readSheetGrid(files, '予定入力');
    if (!sheet) {
      return NextResponse.json({ error: '「予定入力」シートが見つかりませんでした' }, { status: 400 });
    }
    const { rows, skipped } = rowsToPlatings(sheet.grid, { date1904: sheet.date1904 });
    if (rows.length === 0) {
      return NextResponse.json({ error: '取り込める予定がありませんでした（物件名と日付をご確認ください）', skipped }, { status: 400 });
    }
    const u = await getCurrentUser(req);
    const { added, updated } = await importPlatings(rows, u?.displayName || u?.loginId || null);
    return NextResponse.json({ added, updated, skipped, total: rows.length });
  } catch (e) {
    return fail(e);
  }
}
