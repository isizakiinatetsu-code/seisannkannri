import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { fileVersion, mayOpen, readFile } from '@/lib/storage';

// 伝票の写真・資料の配信（/slips/<filename>）。ログインしている人にだけ返す。
// ノートに取り込んだPDF・写真と個人ファイルは、持ち主にだけ返す（ほかの人には、無いファイルと同じ答えにする）。
// proxy は Cookie の署名しか見ないので、ログアウト済み・無効にした人はここ（DB参照）で断る。
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const user = await getCurrentUser(req);
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });

  const { name } = await params;
  const version = mayOpen(name, user.id) ? await fileVersion(name) : null; // 規則に合わない名前・無いファイルも null
  if (!version) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // 端末に写しを残してよいが、使う前に毎回ここへ確認させる（no-cache）。
  // 変わっていなければ 304 だけを返すので、2回目からは写真を送り直さない。
  const headers = { ETag: `"${version}"`, 'Cache-Control': 'private, no-cache' };
  if (req.headers.get('if-none-match')?.includes(headers.ETag)) {
    return new NextResponse(null, { status: 304, headers });
  }

  const file = await readFile(name);
  if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: { ...headers, 'Content-Type': file.contentType, ...(file.gzip && { 'Content-Encoding': 'gzip' }) },
  });
}
