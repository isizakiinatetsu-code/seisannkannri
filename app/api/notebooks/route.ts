import { NextRequest } from 'next/server';
import { titleOr } from '@/lib/note';
import { addBook, forOwner, listBooks, takePages, wrong } from '@/lib/notebooks';

// 「ノート」タブ：自分のノートの一覧と、新しいノート。ログインしていれば誰でも自分のノートを持てる。見えるのは本人だけ。
// POST: title（名前）・pages（ページの指定のJSON）・file（取り込むPDF・写真。何個でも）

export const GET = (req: NextRequest) => forOwner(req, (user) => listBooks(user));

export const POST = (req: NextRequest) => forOwner(req, async (user) => {
  const form = await req.formData(), title = titleOr(form.get('title'));
  if (!title) return wrong('ノートの名前を入れてください');
  return takePages(form, user, async (pages) => ({ id: await addBook(user, title, pages) }));
});
