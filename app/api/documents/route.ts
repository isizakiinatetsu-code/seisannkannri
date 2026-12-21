import { NextRequest, NextResponse } from 'next/server';
import { one, query } from '@/lib/db';
import { saveFile, publicPath, deleteFile } from '@/lib/storage';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema, sanitizeSubfolder } from '@/lib/documentsSchema';
import { enqueueIfcConversion } from '@/lib/ifcConvertQueue';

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
    const rows = await query(
      `select id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
              model_path, model_status
         from documents
        order by created_at desc`,
    );
    return NextResponse.json(rows);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  let savedName: string | null = null;
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'ファイルがありません' }, { status: 400 });

    // 物件名（空文字・未指定なら共通＝null）
    const rawProject = (formData.get('project_name') as string | null)?.trim() || '';
    const projectName = rawProject.length > 0 ? rawProject : null;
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

    // IFC は事前にGLBへ変換する（iPad含め軽く開ける）。登録時は 'pending'、変換完了で 'ready'。
    const modelStatus = kind === 'ifc' ? 'pending' : null;

    let data;
    try {
      data = await one<{ id: number }>(
        `insert into documents (project_name, file_name, file_path, kind, subfolder, uploaded_by, model_status)
           values ($1, $2, $3, $4, $5, $6, $7)
         returning id, project_name, file_name, file_path, kind, subfolder, uploaded_by, created_at,
                   model_path, model_status`,
        [projectName, file.name.slice(0, 200), publicPath(filename), kind, subfolder, uploadedBy, modelStatus],
      );
    } catch (insertError) {
      await deleteFile(filename);
      savedName = null;
      throw insertError;
    }

    // IFC は裏でGLB変換を起動（別プロセス・直列）。応答はすぐ返す。
    if (kind === 'ifc' && data?.id) {
      const glbName = filename.replace(/\.ifc$/i, '.glb');
      enqueueIfcConversion(data.id, filename, glbName);
    }

    return NextResponse.json(data);
  } catch (e) {
    if (savedName) await deleteFile(savedName);
    console.error(e);
    return NextResponse.json({ error: `アップロードに失敗しました: ${e}` }, { status: 500 });
  }
}
