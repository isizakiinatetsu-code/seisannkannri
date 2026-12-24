import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { one, query } from '@/lib/db';
import { saveFile, publicPath, deleteFile } from '@/lib/storage';
import { requireEditRole, requireUser } from '@/lib/auth';
import { uploadToDrive } from '@/lib/googleDrive';
import { fail, formOf } from '@/lib/apiError';

const MAX_SIZE = 15 * 1024 * 1024; // 15MB
// 拡張子から安全なContent-Typeを決める（クライアント申告のtypeは信用しない）
const CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  try {
    const data = await query(
      'select * from delivery_slips where delivery_id = $1 order by created_at asc',
      [id],
    );
    return NextResponse.json(data);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  let savedName: string | null = null;
  try {
    const formData = await formOf(req);
    const file = formData.get('file') as File | null;
    if (!(file instanceof File)) return NextResponse.json({ error: 'ファイルがありません' }, { status: 400 });
    // 存在しない予定に添付しようとすると、ファイルだけが残ってしまうので先に確かめる
    if (!/^\d+$/.test(id)) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });
    const exists = await one('select id from deliveries where id = $1', [id]);
    if (!exists) return NextResponse.json({ error: '予定が見つかりません' }, { status: 404 });

    // ファイル名の頭で3種類を区別する:
    //  order_ = 発注書（PDF） / recv_ = 荷下ろし確認写真 / slip_ = 納入伝票（既定）
    const kind = formData.get('kind');
    const isOrder = kind === 'order';
    const isReceipt = kind === 'receipt';

    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'ファイルが大きすぎます（最大15MB）' }, { status: 400 });
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
    if (!CONTENT_TYPE[ext]) {
      return NextResponse.json({ error: '対応形式: JPG, PNG, PDF, WEBP' }, { status: 400 });
    }
    if (isOrder && ext !== 'pdf') {
      return NextResponse.json({ error: '発注書はPDFを選んでください' }, { status: 400 });
    }
    if (isReceipt && ext === 'pdf') {
      return NextResponse.json({ error: '荷下ろし確認写真は画像（JPG/PNG/WEBP）を選んでください' }, { status: 400 });
    }

    const prefix = isOrder ? 'order' : isReceipt ? 'recv' : 'slip';
    const filename = `${prefix}_${id}_${Date.now()}_${randomUUID().slice(0, 8)}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    await saveFile(filename, buffer);
    savedName = filename;

    let data;
    try {
      data = await one(
        'insert into delivery_slips (delivery_id, slip_image_path) values ($1, $2) returning *',
        [Number(id), publicPath(filename)],
      );
    } catch (insertError) {
      await deleteFile(filename); // 記録できなかったファイルは残さない
      savedName = null;
      throw insertError;
    }

    // ベストエフォートで Google Drive の【納入管理】フォルダにも保存する。失敗しても伝票保存は成功扱い。
    try {
      const delivery = await one(
        'select project_name, item, delivery_date from deliveries where id = $1',
        [id],
      );
      const row = (delivery ?? {}) as Record<string, unknown>;
      const datePart = (row.delivery_date as string) ?? new Date().toISOString().slice(0, 10);
      const projectPart = String(row.project_name ?? '物件未設定').replace(/[\\/:*?"<>|]/g, '_');
      const itemPart = String(row.item ?? '').replace(/[\\/:*?"<>|]/g, '_');
      const kindLabel = isOrder ? '発注書' : isReceipt ? '荷下ろし確認写真' : '伝票';
      const driveName = `${datePart}_${projectPart}_${itemPart}_${kindLabel}${id}_${Date.now()}.${ext}`;
      await uploadToDrive(buffer, driveName, CONTENT_TYPE[ext]);
    } catch (driveErr) {
      console.error('Drive 連携でエラー（無視して続行）', driveErr);
    }

    return NextResponse.json(data);
  } catch (e) {
    if (savedName) await deleteFile(savedName);
    return fail(e, 'アップロードに失敗しました');
  }
}
