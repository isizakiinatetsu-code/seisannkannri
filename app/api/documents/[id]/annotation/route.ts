import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireUser, getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema } from '@/lib/documentsSchema';

// 資料（documents）への「自分用の書き込み」を取得・保存する。
// ログインユーザーごと・資料1つにつき1レコード（本人だけが見える個人用レイヤー）。
// 共有資料の原本（ファイル本体）には一切反映しない。
// GET: ログイン必須。自分の書き込み（ストロークJSON）を返す。無ければ null。
// PUT: ログイン必須（閲覧者でも自分用には書ける）。自分の書き込みを upsert する。

const MAX_JSON = 8 * 1024 * 1024; // ストロークJSONの上限（約8MB）

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
  try {
    await ensureDocumentsSchema();
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
    const doc = await one('select id from documents where id = $1', [id]);
    if (!doc) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
    const annotation = await one(
      'select strokes, updated_at from document_annotations where document_id = $1 and user_id = $2',
      [Number(id), user.id],
    );
    return NextResponse.json({ annotation });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireUser(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });
  try {
    const body = (await req.json()) as { strokes?: unknown };
    if (!Array.isArray(body.strokes)) {
      return NextResponse.json({ error: '書き込みデータが不正です' }, { status: 400 });
    }
    const strokesJson = JSON.stringify(body.strokes);
    if (strokesJson.length > MAX_JSON) {
      return NextResponse.json({ error: '書き込みデータが大きすぎます' }, { status: 400 });
    }

    await ensureDocumentsSchema();
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
    const doc = await one('select id from documents where id = $1', [id]);
    if (!doc) return NextResponse.json({ error: '資料が見つかりません' }, { status: 404 });

    const saved = await one(
      `insert into document_annotations (document_id, user_id, strokes, updated_at)
         values ($1, $2, $3::jsonb, now())
       on conflict (document_id, user_id) do update
         set strokes = excluded.strokes,
             updated_at = now()
       returning strokes, updated_at`,
      [Number(id), user.id, strokesJson],
    );
    return NextResponse.json({ annotation: saved });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
