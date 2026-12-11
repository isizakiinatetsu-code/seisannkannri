import { NextRequest, NextResponse } from 'next/server';
import { one, run } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { requireEditRole } from '@/lib/auth';

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  const { id } = await params;
  try {
    const slip = await one('select slip_image_path from delivery_slips where id = $1', [id]);
    if (!slip) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // 先にDB行を消す。URL末尾のファイル名からローカル画像も削除する。
    await run('delete from delivery_slips where id = $1', [id]);

    const url = (slip as { slip_image_path: string }).slip_image_path;
    const filename = url.split('/').pop();
    if (filename) await deleteFile(filename);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
