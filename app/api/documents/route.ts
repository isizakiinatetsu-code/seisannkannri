import { NextRequest, NextResponse } from 'next/server';
import { one, query, run } from '@/lib/db';
import { saveFile, publicPath, deleteFile, fileSize } from '@/lib/storage';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema, sanitizeSubfolder } from '@/lib/documentsSchema';
import { ensurePrepared } from '@/lib/prepareQueue';
import { checkName, cutName } from '@/lib/fileNames';
import type { PreparedRow } from '@/lib/prepared';
import { fail, formOf } from '@/lib/apiError';

// 「資料」タブ: 物件別/共通の資料(PDF/DXF/JPG等)の一覧取得・アップロード。
// GET : ログイン必須。全資料を返す（クライアントで物件ごとに束ねる）。
// POST: 編集権限必須。ファイル＋物件名(空＝共通)を保存する。

const MAX_SIZE = 30 * 1024 * 1024; // 30MB（DXF/PDF/画像）
const MAX_SIZE_IFC = 300 * 1024 * 1024; // 300MB（IFC 3Dモデルは非常に大きい）
// 許可する拡張子と種別。
const EXT_KIND: Record<string, string> = {
  pdf: 'pdf',
  jpg: 'jpg',
  jpeg: 'jpg',
  png: 'png',
  webp: 'png',
  dxf: 'dxf',
  ifc: 'ifc',
};

export async function GET(req: NextRequest) {
  const denied = await requireUser(req);
  if (denied) return denied;
  try {
    await ensureDocumentsSchema();
    const rows = await query<PreparedRow & { id: number; file_size: number | null }>(
      `select id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
              model_path, model_status, file_size::float8 as file_size
         from documents
        order by created_at desc`,
    );
    // まだ準備していない・中断した・旧版のIFCとDXFがあれば、裏で準備する（一括のコマンドは不要）。
    for (const row of rows) await ensurePrepared(row);
    // 大きさを覚える前に追加された資料は、初めて一覧に出すときに調べて覚える
    await Promise.all(rows.filter((r) => r.file_size === null).map(async (row) => {
      row.file_size = await fileSize(row.file_path.split('/').pop() ?? '');
      if (row.file_size !== null) await run('update documents set file_size = $2 where id = $1', [row.id, row.file_size]);
    }));
    return NextResponse.json(rows);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  let savedName: string | null = null;
  try {
    const formData = await formOf(req);
    const file = formData.get('file') as File | null;
    if (!(file instanceof File)) return NextResponse.json({ error: 'ファイルがありません' }, { status: 400 });

    // 物件名（空文字・未指定なら共通＝null）
    const rawProject = (formData.get('project_name') as string | null)?.trim() || '';
    const checked = rawProject ? checkName(rawProject, 'project') : null;
    if (checked && 'error' in checked) return NextResponse.json(checked, { status: 400 });
    const projectName = checked?.name ?? null;
    // 小分類フォルダ（'' = フォルダ直下）
    const subfolder = sanitizeSubfolder(formData.get('subfolder') as string | null);

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const kind = EXT_KIND[ext];
    if (!kind) {
      return NextResponse.json({ error: '対応形式: PDF, DXF, JPG, PNG, IFC' }, { status: 400 });
    }
    const maxSize = kind === 'ifc' ? MAX_SIZE_IFC : MAX_SIZE;
    if (file.size > maxSize) {
      const mb = Math.round(maxSize / 1024 / 1024);
      return NextResponse.json({ error: `ファイルが大きすぎます（最大${mb}MB）` }, { status: 400 });
    }

    const filename = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    await saveFile(filename, buffer);
    savedName = filename;

    await ensureDocumentsSchema();
    const user = await getCurrentUser(req);
    const uploadedBy = user?.displayName || user?.loginId || null;

    let data;
    try {
      data = await one<PreparedRow & { id: number }>(
        `insert into documents (project_name, file_name, file_path, kind, subfolder, uploaded_by, file_size)
           values ($1, $2, $3, $4, $5, $6, $7)
         returning id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
                   model_path, model_status, file_size::float8 as file_size`,
        [projectName, cutName(file.name), publicPath(filename), kind, subfolder, uploadedBy, file.size],
      );
    } catch (insertError) {
      await deleteFile(filename);
      savedName = null;
      throw insertError;
    }

    // IFC・DXF は、すぐ開ける形への準備を裏で始める（別プロセス）。応答はすぐ返す。
    if (data) await ensurePrepared(data);

    return NextResponse.json(data);
  } catch (e) {
    if (savedName) await deleteFile(savedName);
    return fail(e, 'アップロードに失敗しました');
  }
}
