import { NextRequest, NextResponse } from 'next/server';
import { requireEditRole } from '@/lib/auth';
import { saveFile, publicPath } from '@/lib/storage';

const MAX_SIZE = 15 * 1024 * 1024; // 15MB
// 拡張子から安全なContent-Typeを決める（HTML/スクリプト混入を防ぐ）
const CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
};

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'ファイルサイズが大きすぎます（上限15MB）' }, { status: 400 });
    }

    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
    if (!CONTENT_TYPE[ext]) {
      return NextResponse.json({ error: '対応形式: JPG, PNG, PDF, WEBP' }, { status: 400 });
    }

    const filename = `slip_${Date.now()}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    await saveFile(filename, buffer);

    // DBには相対パス(/slips/<filename>)を保存する。
    return NextResponse.json({ path: publicPath(filename), filename });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
