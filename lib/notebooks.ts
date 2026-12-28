import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from './auth';
import { query, run } from './db';
import type { Stroke } from './ink';
import { pagesOr, type NewPage, type NotebookRow, type PageRow } from './note';
import { ensureNotebookSchema } from './notebookSchema';
import { deleteFile, saveFile } from './storage';

// ノートの読み書き（サーバー側）。どの問い合わせも、必ず持ち主のID（user_id）で絞る。
// 複数の表を直すところは、途中で止まって片方だけ残ることがないように、1つのSQLで済ませる。

export const wrong = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** ログインしている本人のIDで run を動かす。null が返ったら「見つからない」 */
export async function forOwner(req: NextRequest, act: (user: number) => Promise<object | null>): Promise<NextResponse> {
  const user = await getCurrentUser(req);
  if (!user) return wrong('ログインが必要です', 401);
  try {
    await ensureNotebookSchema();
    const res = await act(user.id);
    return res instanceof NextResponse ? res : res ? NextResponse.json(res) : wrong('ノートが見つかりません', 404);
  } catch (e) {
    console.error(e);
    return wrong('サーバーでうまくいきませんでした。もう一度お試しください。', 500);
  }
}
/** 1冊のノートの入口。番号でなければ「見つからない」 */
export async function forBook(req: NextRequest, params: Promise<{ id: string }>, act: (user: number, book: number) => Promise<object | null>): Promise<NextResponse> {
  const { id } = await params;
  return forOwner(req, async (user) => (/^\d{1,9}$/.test(id) ? act(user, Number(id)) : null));
}

// ---- ノート ----
export const listBooks = (user: number) => query<NotebookRow>(
  `select b.id::int, b.title, b.cover, b.created_at, b.updated_at, count(p.id)::int as pages
     from notebooks b left join notebook_pages p on p.notebook_id = b.id
    where b.user_id = $1
    group by b.id
    order by b.updated_at desc, b.id desc`,
  [user],
);

type PageIn = Pick<PageRow, 'kind' | 'file' | 'file_page' | 'w' | 'h' | 'color'> & { source_document_id: number | null };
const numbered = (pages: PageIn[]) => JSON.stringify(pages.map((p, n) => ({ n, ...p })));
const PAGES_IN = 'n(n int, kind text, file text, file_page int, source_document_id bigint, w float8, h float8, color text)';

export async function addBook(user: number, title: string, pages: PageIn[]): Promise<number> {
  const [made] = await query<{ id: number }>(
    `with b as (insert into notebooks (user_id, title) values ($1, $2) returning id),
          p as (insert into notebook_pages (notebook_id, pos, kind, file, file_page, source_document_id, w, h, color)
                select b.id, n.n, n.kind, n.file, n.file_page, n.source_document_id, n.w, n.h, n.color from b, jsonb_to_recordset($3::jsonb) as ${PAGES_IN})
     select id::int from b`,
    [user, title, numbered(pages)],
  );
  return made.id;
}

/** 名前と、ページの並び（書き込みは入っていない）。無ければ null */
export async function readBook(user: number, book: number): Promise<{ title: string; pages: PageRow[] } | null> {
  const rows = await query<PageRow & { title: string }>(
    `select b.title, p.id::int, p.kind, p.file, p.file_page, p.source_document_id::int, p.w, p.h, p.color, p.rev
       from notebooks b join notebook_pages p on p.notebook_id = b.id
      where b.id = $1 and b.user_id = $2
      order by p.pos, p.id`,
    [book, user],
  );
  return rows.length ? { title: rows[0].title, pages: rows.map(({ id, kind, file, file_page, source_document_id, w, h, color, rev }) => ({ id, kind, file, file_page, source_document_id, w, h, color, rev })) } : null;
}

/** 名前か表紙を替える（中身は変わらないので、更新日時はそのまま） */
export const patchBook = (user: number, book: number, title: string | null, cover: string | null) => run(
  'update notebooks set title = coalesce($3, title), cover = coalesce($4, cover) where id = $1 and user_id = $2',
  [book, user, title, cover],
);

const PHOTOS = `array(select s ->> 'src' from json_array_elements(p.strokes) s where s ->> 't' = 'i')`; // 貼ってある写真
type Used = { file: string | null; photos: string[] | null };

export async function removeBook(user: number, book: number): Promise<boolean> {
  const used = await query<Used>(
    `with p as (select p.file, ${PHOTOS} as photos from notebook_pages p join notebooks b on b.id = p.notebook_id where b.id = $1 and b.user_id = $2),
          d as (delete from notebooks where id = $1 and user_id = $2 returning id)
     select p.file, p.photos from d left join p on true`,
    [book, user],
  );
  await tidy(user, used);
  return used.length > 0;
}

// ---- ページ ----
const TOUCH = 'b as (update notebooks set updated_at = now() where id = $1 and user_id = $2 returning id)';

/** before のページの前に足す。無ければ最後に足す */
export async function addPages(user: number, book: number, before: number | null, pages: PageIn[]): Promise<number[] | null> {
  const rows = await query<{ id: number }>(
    `with ${TOUCH},
          at as (select coalesce((select p.pos from notebook_pages p where p.notebook_id = b.id and p.id = $3),
                                 (select max(p.pos) + 1 from notebook_pages p where p.notebook_id = b.id), 0) as pos from b),
          later as (update notebook_pages p set pos = p.pos + $4 from b, at where p.notebook_id = b.id and p.pos >= at.pos)
     insert into notebook_pages (notebook_id, pos, kind, file, file_page, source_document_id, w, h, color)
     select b.id, at.pos + n.n, n.kind, n.file, n.file_page, n.source_document_id, n.w, n.h, n.color from b, at, jsonb_to_recordset($5::jsonb) as ${PAGES_IN}
     returning id::int`,
    [book, user, before, pages.length, numbered(pages)],
  );
  return rows.length ? rows.map((r) => r.id).sort((a, b) => a - b) : null;
}

export async function orderPages(user: number, book: number, ids: number[]): Promise<boolean> {
  const rows = await query(
    `with ${TOUCH},
          o as (update notebook_pages p set pos = o.n from b, unnest($3::bigint[]) with ordinality as o(id, n) where p.notebook_id = b.id and p.id = o.id)
     select id from b`,
    [book, user, ids],
  );
  return rows.length > 0;
}

/** ページを消す。最後の1ページは消さない */
export async function removePage(user: number, book: number, page: number): Promise<boolean> {
  const used = await query<Used>(
    `with ${TOUCH},
          d as (delete from notebook_pages p using b
                 where p.notebook_id = b.id and p.id = $3 and exists (select 1 from notebook_pages q where q.notebook_id = b.id and q.id <> $3)
                 returning p.file, ${PHOTOS} as photos)
     select d.file, d.photos from b left join d on true`,
    [book, user, page],
  );
  await tidy(user, used);
  return used.length > 0;
}

// ---- 書き込み ----
export const readInk = (user: number, book: number, ids: number[]) => query<{ id: number; rev: number; strokes: Stroke[] }>(
  `select p.id::int, p.rev, p.strokes
     from notebook_pages p join notebooks b on b.id = p.notebook_id
    where b.id = $1 and b.user_id = $2 and p.id = any($3::bigint[])`,
  [book, user, ids],
);

export interface InkIn { id: number; rev: number; strokes: unknown[] }
/**
 * 書き込みを保存し、保存できたページの新しい版を返す。画面が知っている版より進んでいるページは保存しない。
 * 最後に保存したのが同じ画面なら、返事が届かずに送り直してきただけなので、版が違っても受け取る。
 */
export async function saveInk(user: number, book: number, editor: string, pages: InkIn[]): Promise<{ id: number; rev: number }[] | null> {
  const rows = await query<{ id: number | null; rev: number }>(
    `with ${TOUCH},
          p as (update notebook_pages p set strokes = n.strokes, rev = p.rev + 1, editor = $3, updated_at = now()
                  from b, json_to_recordset($4::json) as n(id bigint, rev int, strokes json)
                 where p.notebook_id = b.id and p.id = n.id and (p.rev = n.rev or p.editor = $3)
                 returning p.id, p.rev)
     select p.id::int, p.rev from b left join p on true`,
    [book, user, editor, JSON.stringify(pages)],
  );
  return rows.length ? rows.flatMap(({ id, rev }) => (id === null ? [] : [{ id, rev }])) : null;
}

// ---- ファイル ----
const MB = 1024 * 1024;
export const noteFile = (user: number, ext: 'pdf' | 'jpg') => `note_${user}_${Date.now()}_${randomUUID().slice(0, 8)}.${ext}`;
export const isJpeg = (data: Buffer) => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

/**
 * 画面から届いたページの指定(pages)とファイル(file…)を受け取り、ファイルを置いてから put で記録する。
 * 種類は中身で見分ける。記録できなかったら、置いたファイルは消す。
 */
export async function takePages<T>(form: FormData, user: number, put: (pages: PageIn[]) => Promise<T>): Promise<T | NextResponse> {
  const data: { ext: 'pdf' | 'jpg'; data: Buffer }[] = [];
  for (const file of form.getAll('file')) {
    if (!(file instanceof File)) return wrong('ファイルを受け取れませんでした');
    if (file.size > 30 * MB) return wrong(`「${file.name}」は大きすぎます（1つ30MBまで）`);
    const body = Buffer.from(await file.arrayBuffer());
    const ext = isJpeg(body) ? 'jpg' : body.subarray(0, 1024).includes('%PDF-') ? 'pdf' : null;
    if (!ext) return wrong(`「${file.name}」は取り込めません（取り込めるのはPDFと写真です）`);
    data.push({ ext, data: body });
  }
  let specs: NewPage[] | null = null;
  try { specs = pagesOr(JSON.parse(String(form.get('pages'))), data.map((d) => d.ext)); } catch { /* 下で断る */ }
  if (!specs) return wrong('ページの指定が正しくありません');

  const names = data.map((d) => noteFile(user, d.ext));
  try {
    for (const [i, name] of names.entries()) await saveFile(name, data[i].data);
    return await put(specs.map((p) => ({ kind: p.kind, file: p.file === undefined ? null : names[p.file], file_page: p.page ?? null, source_document_id: p.source ?? null, w: p.w, h: p.h, color: p.color ?? 'white' })));
  } catch (e) {
    for (const name of names) await deleteFile(name);
    throw e;
  }
}

/** 消したページが使っていたPDF・写真のうち、ほかのページで使っていない物を消す */
async function tidy(user: number, used: Used[]): Promise<void> {
  const own = `note_${user}_`;
  const names = new Set(used.flatMap((u) => [u.file, ...(u.photos ?? []).map((src) => src?.replace('/slips/', ''))]).filter((n) => n?.startsWith(own)));
  if (!names.size) return;
  const still = await query<Used>(
    `select distinct p.file, case when p.strokes::text like '%/slips/note_%' then ${PHOTOS} end as photos
       from notebook_pages p join notebooks b on b.id = p.notebook_id
      where b.user_id = $1`,
    [user],
  );
  for (const u of still) for (const n of [u.file, ...(u.photos ?? []).map((src) => src?.replace('/slips/', ''))]) names.delete(n);
  for (const name of names) await deleteFile(name!);
}
