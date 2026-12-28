import { NextRequest } from 'next/server';
import { titleOr } from '@/lib/note';
import { forBook, orderPages, patchBook, readBook, removeBook, wrong } from '@/lib/notebooks';

// 1冊のノート（本人だけ）。
// GET: 名前とページの並び。書き込みは入れない（版の番号だけ）。画面は、版が変わったページの分だけを /pages で読む。
// PATCH: 名前(title)・表紙(cover)・ページの並び順(order) のどれか。 DELETE: ノートごと消す。

type Ctx = { params: Promise<{ id: string }> };
const COVER = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,200000}$/;

export const GET = (req: NextRequest, { params }: Ctx) => forBook(req, params, readBook);

export const PATCH = (req: NextRequest, { params }: Ctx) => forBook(req, params, async (user, book) => {
  const body = await req.json().catch(() => null) as { title?: unknown; cover?: unknown; order?: unknown } | null;
  if (Array.isArray(body?.order)) {
    if (!body.order.every(Number.isSafeInteger)) return wrong('並び順が正しくありません');
    return (await orderPages(user, book, body.order)) ? { ok: true } : null;
  }
  const title = titleOr(body?.title), cover = typeof body?.cover === 'string' && COVER.test(body.cover) ? body.cover : null;
  if (!title && !cover) return wrong('変える内容がありません');
  return (await patchBook(user, book, title, cover)) ? { ok: true } : null;
});

export const DELETE = (req: NextRequest, { params }: Ctx) =>
  forBook(req, params, async (user, book) => ((await removeBook(user, book)) ? { ok: true } : null));
