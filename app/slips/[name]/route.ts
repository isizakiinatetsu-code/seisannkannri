import { NextRequest, NextResponse } from 'next/server';
import { readFile, safeName } from '@/lib/storage';

// ローカル保存した伝票画像の配信（/slips/<filename>）。
// Supabase Storage の公開URLの置き換え。認証不要（従来も公開URL）。
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  if (!safeName(name)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const file = await readFile(name);
  if (!file) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      'Content-Type': file.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
