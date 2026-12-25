import { NextRequest, NextResponse } from 'next/server';
import { one, query, run } from '@/lib/db';
import { saveFile, publicPath, deleteFile, fileSize } from '@/lib/storage';
import { getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema, sanitizeSubfolder } from '@/lib/documentsSchema';
import { mayChange, needLogin, placeOf } from '@/lib/documentAccess';
import { ensurePrepared } from '@/lib/prepareQueue';
import { checkName, cutName } from '@/lib/fileNames';
import type { PreparedRow } from '@/lib/prepared';
import { fail, formOf } from '@/lib/apiError';

// 【ファイル】【IFC】: 物件別/共通/個人のファイル(PDF/DXF/JPG等)の一覧取得・アップロード。
// GET : ログイン必須。みんなのファイルと、自分の個人ファイルを返す（クライアントで物件ごとに束ねる）。
// POST: 編集権限必須（自分の個人ファイルへは、閲覧だけの人も追加できる）。ファイル＋物件名(空＝共通)を保存する。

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
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    await ensureDocumentsSchema();
    const rows = await query<PreparedRow & { id: number; file_size: number | null }>(
      `select id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
              model_path, model_status, file_size::float8 as file_size, owner_id is not null as mine
         from documents
        where owner_id is null or owner_id = $1
        order by created_at desc`,
      [user.id],
    );
    // まだ準備していない・中断した・旧版のIFCとDXFがあれば、裏で準備する（一括のコマンドは不要）。
    for (const row of rows) await ensurePrepared(row);
    // 大きさを覚える前に追加されたファイルは、初めて一覧に出すときに調べて覚える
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
  let savedName: string | null = null;
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const formData = await formOf(req);
    const file = formData.get('file') as File | null;
    if (!(file instanceof File)) return NextResponse.json({ error: 'ファイルがありません' }, { status: 400 });

    // 置き場所（物件名が空・未指定なら共通＝null）
    const place = placeOf(formData.get('project_name'), user), mine = place.owner > 0;
    const denied = mayChange(user, mine);
    if (denied) return denied;
    const checked = place.project ? checkName(place.project, 'project') : null;
    if (checked && 'error' in checked) return NextResponse.json(checked, { status: 400 });
    const projectName = checked?.name ?? null;
    // 小分類フォルダ（'' = フォルダ直下）
    const subfolder = sanitizeSubfolder(formData.get('subfolder') as string | null);

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const kind = EXT_KIND[ext];
    if (!kind) {
      return NextResponse.json({ error: '対応形式: PDF, DXF, JPG, PNG, IFC' }, { status: 400 });
    }
    if (mine && kind === 'ifc') return NextResponse.json({ error: '個人ファイルに入れられるのは PDF, DXF, JPG, PNG です' }, { status: 400 });
    const maxSize = kind === 'ifc' ? MAX_SIZE_IFC : MAX_SIZE;
    if (file.size > maxSize) {
      const mb = Math.round(maxSize / 1024 / 1024);
      return NextResponse.json({ error: `ファイルが大きすぎます（最大${mb}MB）` }, { status: 400 });
    }

    const filename = `${mine ? `mine_${user.id}` : 'doc'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    await saveFile(filename, buffer);
    savedName = filename;

    await ensureDocumentsSchema();
    const uploadedBy = user.displayName || user.loginId;

    let data;
    try {
      data = await one<PreparedRow & { id: number }>(
        `insert into documents (project_name, file_name, file_path, kind, subfolder, uploaded_by, file_size, owner_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
                   model_path, model_status, file_size::float8 as file_size, owner_id is not null as mine`,
        [projectName, cutName(file.name), publicPath(filename), kind, subfolder, uploadedBy, file.size, mine ? user.id : null],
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
