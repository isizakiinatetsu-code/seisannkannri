import { NextRequest } from 'next/server';
import { addPages, forBook, readInk, removePage, saveInk, takePages, wrong, type InkIn } from '@/lib/notebooks';

// ノートのページ（本人だけ）。
// GET ?ids=1,2 … そのページの書き込み。 POST … ページを足す（before のページの前。無ければ最後）。
// PUT … 書き込みの自動保存。変わったページだけが届く。 DELETE ?id=1 … ページを消す。

type Ctx = { params: Promise<{ id: string }> };
const MAX_JSON = 8 * 1024 * 1024;
const idsOf = (raw: string | null) => (raw ?? '').split(',').filter((s) => /^\d{1,9}$/.test(s)).map(Number);

export const GET = (req: NextRequest, { params }: Ctx) => forBook(req, params, async (user, book) => {
  const pages = await readInk(user, book, idsOf(req.nextUrl.searchParams.get('ids')));
  return pages.length ? { pages } : null;
});

export const POST = (req: NextRequest, { params }: Ctx) => forBook(req, params, async (user, book) => {
  const form = await req.formData(), [before] = idsOf(form.get('before') as string | null);
  return takePages(form, user, async (pages) => {
    const ids = await addPages(user, book, before ?? null, pages);
    return ids && { ids };
  });
});

const isPage = (p: Partial<InkIn> | null) => !!p && Number.isSafeInteger(p.id) && Number.isSafeInteger(p.rev) && Array.isArray(p.strokes);

export const PUT = (req: NextRequest, { params }: Ctx) => forBook(req, params, async (user, book) => {
  const text = await req.text();
  if (text.length > MAX_JSON) return wrong('書き込みデータが大きすぎます', 413);
  let body: { editor?: unknown; pages?: unknown } = {};
  try { body = JSON.parse(text) ?? {}; } catch { /* 下で断る */ }
  const { editor, pages } = body;
  if (typeof editor !== 'string' || !editor || !Array.isArray(pages) || !pages.length || !pages.every(isPage)) return wrong('書き込みデータが不正です');
  const saved = await saveInk(user, book, editor.slice(0, 40), pages.map(({ id, rev, strokes }: InkIn) => ({ id, rev, strokes })));
  return saved && { saved };
});

export const DELETE = (req: NextRequest, { params }: Ctx) => forBook(req, params, async (user, book) => {
  const [id] = idsOf(req.nextUrl.searchParams.get('id'));
  return id && (await removePage(user, book, id)) ? { ok: true } : null;
});
