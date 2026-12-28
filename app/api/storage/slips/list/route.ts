import { NextRequest, NextResponse } from 'next/server';
import { requireEditRole } from '@/lib/auth';
import { isPrivate, listFileStats, publicPath } from '@/lib/storage';

// ローカル保存した伝票画像の一覧（名前・サイズ・配信URL）を返す。一括再圧縮ツール用。
// ノートのファイルは本人だけの物なので、名前も出さない。
export async function GET(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const stats = await listFileStats();
    const files = stats
      .filter((f) => !isPrivate(f.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({ name: f.name, size: f.size, url: publicPath(f.name) }));
    const totalBytes = files.reduce((s, f) => s + (f.size ?? 0), 0);
    return NextResponse.json({ count: files.length, totalBytes, files });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
