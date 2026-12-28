import { NextResponse } from 'next/server';
import type { AppUser } from './authTypes';
import { one } from './db';

// 書き込みの「共有」（みんなに見える1枚）と「個人」（1人に1枚・本人だけに見える）の読み書き。ファイルと伝票で共通。

interface Tables { key: string; shared: string; own: string }
export const DOC_INK: Tables = { key: 'document_id', shared: 'document_shared_annotations', own: 'document_annotations' };
export const SLIP_INK: Tables = { key: 'slip_id', shared: 'slip_annotations', own: 'slip_own_annotations' };

const MAX_JSON = 8 * 1024 * 1024; // 書き込み1枚の上限（約8MB）

const readShared = (t: Tables, id: string) => one(`select strokes, updated_by, updated_at from ${t.shared} where ${t.key} = $1`, [id]);
const readOwn = (t: Tables, id: string, user: AppUser) => one(`select strokes, updated_at from ${t.own} where ${t.key} = $1 and user_id = $2`, [id, user.id]);

export async function readSheets(t: Tables, id: string, user: AppUser) {
  const [shared, own] = await Promise.all([readShared(t, id), readOwn(t, id, user)]);
  return { shared, own };
}

/**
 * { to: 'shared' | 'own', strokes, since } を保存する。since は、画面が最後に見た保存日時（無ければ null）。
 * その後にほかの人（ほかの端末）が保存していたら、上書きせずに 409 と今の内容を返す。画面側で合わせてから送り直す。
 */
export async function writeSheet(t: Tables, id: string, user: AppUser, body: { to?: unknown; strokes?: unknown; since?: unknown }): Promise<NextResponse> {
  const { to, strokes, since } = body;
  // 保存先の無い依頼は、この仕組みの前の画面から。どちらに入れるか分からないので受け取らない
  if (to !== 'shared' && to !== 'own') return NextResponse.json({ error: '画面が古くなっています。画面を開き直してから保存してください' }, { status: 400 });
  if (!Array.isArray(strokes)) return NextResponse.json({ error: '書き込みデータが不正です' }, { status: 400 });
  const json = JSON.stringify(strokes);
  if (json.length > MAX_JSON) return NextResponse.json({ error: '書き込みデータが大きすぎます' }, { status: 400 });
  const shared = to === 'shared';
  const [table, who, unique] = shared ? [t.shared, 'updated_by', t.key] : [t.own, 'user_id', `${t.key}, user_id`];
  const saved = await one(
    `insert into ${table} as a (${t.key}, ${who}, strokes, updated_at)
       values ($1, $2, $3::jsonb, date_trunc('milliseconds', clock_timestamp()))
     on conflict (${unique}) do update
       set strokes = excluded.strokes, ${who} = excluded.${who}, updated_at = excluded.updated_at
       where date_trunc('milliseconds', a.updated_at) = $4::timestamptz
     returning updated_at, ${shared ? 'updated_by' : 'null as updated_by'}`,
    [id, shared ? user.displayName || user.loginId : user.id, json, typeof since === 'string' ? since : null],
  );
  if (saved) return NextResponse.json({ saved });
  return NextResponse.json({ error: 'ほかの人が先に保存しました', now: shared ? await readShared(t, id) : await readOwn(t, id, user) }, { status: 409 });
}
