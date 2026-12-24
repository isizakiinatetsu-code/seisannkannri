import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { isJpeg, noteFile } from '@/lib/notebooks';
import { publicPath, saveFile } from '@/lib/storage';

// 書き込みに貼る写真を置く。自分用の書き込みは誰でもできるので、ログインしていれば使える。
// ?own=1 はノートに貼る写真。本人だけが見られる名前で置く。
// 画面側（lib/inkPhoto.ts）で小さいJPEGにしてから送ってくる。それ以外は受け取らない。

const MAX_SIZE = 6 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser(req);
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
  try {
    const file = (await req.formData()).get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: '写真がありません' }, { status: 400 });
    if (file.size > MAX_SIZE) return NextResponse.json({ error: '写真が大きすぎます' }, { status: 400 });
    const data = Buffer.from(await file.arrayBuffer());
    if (!isJpeg(data)) return NextResponse.json({ error: '写真（JPEG）ではありません' }, { status: 400 });
    const name = req.nextUrl.searchParams.has('own') ? noteFile(user.id, 'jpg') : `ink_${Date.now()}_${randomUUID().slice(0, 8)}.jpg`;
    await saveFile(name, data);
    return NextResponse.json({ src: publicPath(name) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: '写真を保存できませんでした' }, { status: 500 });
  }
}
