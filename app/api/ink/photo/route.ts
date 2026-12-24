import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { publicPath, saveFile } from '@/lib/storage';

// 書き込みに貼る写真を置く。自分用の書き込みは誰でもできるので、ログインしていれば使える。
// 画面側（lib/inkPhoto.ts）で小さいJPEGにしてから送ってくる。それ以外は受け取らない。

const MAX_SIZE = 6 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const denied = await requireUser(req);
  if (denied) return denied;
  try {
    const file = (await req.formData()).get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: '写真がありません' }, { status: 400 });
    if (file.size > MAX_SIZE) return NextResponse.json({ error: '写真が大きすぎます' }, { status: 400 });
    const data = Buffer.from(await file.arrayBuffer());
    if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return NextResponse.json({ error: '写真（JPEG）ではありません' }, { status: 400 });
    const name = `ink_${Date.now()}_${randomUUID().slice(0, 8)}.jpg`;
    await saveFile(name, data);
    return NextResponse.json({ src: publicPath(name) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: '写真を保存できませんでした' }, { status: 500 });
  }
}
