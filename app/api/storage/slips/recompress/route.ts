import { NextRequest, NextResponse } from 'next/server';
import { requireEditRole } from '@/lib/auth';
import { isPrivate, saveFile, safeName } from '@/lib/storage';

// 1ファイルを軽い画像で上書きする（再圧縮）。ローカルFSなので同じ名前に書き直すだけ。
// パス（ファイル名）は変えないので、アプリ側の伝票表示・DB参照はそのまま。
export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const form = await req.formData();
    const path = form.get('path');
    const file = form.get('file') as File | null;
    if (typeof path !== 'string' || !path || !file) {
      return NextResponse.json({ error: 'path と file が必要です' }, { status: 400 });
    }
    // 再圧縮できるのは画像だけ（発注書などのPDFをJPEGで上書きして壊さない）
    if (!/\.(jpe?g|png|webp)$/i.test(path)) {
      return NextResponse.json({ error: '画像以外は再圧縮できません' }, { status: 400 });
    }
    // 想定外のファイル名（区切り・上位移動）と、本人だけの物（ノート）は拒否
    const name = safeName(path);
    if (!name || isPrivate(name)) {
      return NextResponse.json({ error: '不正なパスです' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    await saveFile(name, buffer); // 同名で上書き
    return NextResponse.json({ ok: true, newSize: buffer.length });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
