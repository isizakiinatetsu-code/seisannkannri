import { NextRequest, NextResponse } from 'next/server';
import { one, query, run } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';
import { parseMeasure } from '@/lib/cadMeasure';

// DXF図面に残した「自分用の計測」。本人だけが見え、共有の図面（ファイル本体）には反映しない。
// GET   : 自分の計測の一覧（古い順）
// POST  : 1件追加 { mode, points, circle? }
// DELETE: 1件削除 ?measure=<計測のid>
// いずれもログインのみ必須（閲覧者でも自分用には残せる。書き込みと同じ扱い）。

const MAX_PER_DOC = 500; // 1人・1図面あたりの上限

type Ctx = { params: Promise<{ id: string }> };

async function handle(req: NextRequest, { params }: Ctx, fn: (docId: string, userId: number) => Promise<NextResponse>) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
    const { id } = await params;
    if (!/^\d{1,18}$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    await ensureDocumentsSchema();
    const doc = await one('select id from documents where id = $1', [id]);
    if (!doc) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    return await fn(id, user.id);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export const GET = (req: NextRequest, ctx: Ctx) => handle(req, ctx, async (docId, userId) => {
  const measures = await query(
    'select id, data from document_measures where document_id = $1 and user_id = $2 order by id',
    [docId, userId],
  );
  return NextResponse.json({ measures });
});

export const POST = (req: NextRequest, ctx: Ctx) => handle(req, ctx, async (docId, userId) => {
  const measure = parseMeasure(await req.json().catch(() => null));
  if (!measure) return NextResponse.json({ error: '計測データが不正です' }, { status: 400 });
  const saved = await one(
    `insert into document_measures (document_id, user_id, data)
     select $1::bigint, $2::bigint, $3::jsonb
      where (select count(*) from document_measures where document_id = $1::bigint and user_id = $2::bigint) < $4::int
     returning id, data`,
    [docId, userId, JSON.stringify(measure), MAX_PER_DOC],
  );
  if (!saved) {
    return NextResponse.json({ error: `1つの図面に残せるのは${MAX_PER_DOC}件までです。不要な計測を消してください` }, { status: 400 });
  }
  return NextResponse.json({ measure: saved });
});

export const DELETE = (req: NextRequest, ctx: Ctx) => handle(req, ctx, async (docId, userId) => {
  const measureId = req.nextUrl.searchParams.get('measure') ?? '';
  if (!/^\d{1,18}$/.test(measureId)) return NextResponse.json({ error: '計測が見つかりません' }, { status: 404 });
  // 既に消えていても成功扱い（別の端末で先に消した場合など）
  await run('delete from document_measures where id = $1 and document_id = $2 and user_id = $3', [measureId, docId, userId]);
  return NextResponse.json({ ok: true });
});
