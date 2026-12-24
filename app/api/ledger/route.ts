import { NextRequest, NextResponse } from 'next/server';
import { one, query, run } from '@/lib/db';
import { getCurrentUser, requireEditRole, requireUser } from '@/lib/auth';
import { ensureLedgerSchema } from '@/lib/ledgerSchema';
import { LedgerError, parseLedger, type Ledger, type LedgerRow } from '@/lib/ledger';

// 出来高: 製作台帳（Excel）の取り込みと、物件ごとの読み出し。
// GET ?project=物件フォルダ : ログイン必須。対応する台帳の行を返す。対応がまだ無ければ、選ぶために全物件の行を返す。
// POST（Excel）            : 編集権限必須。台帳に載っている物件を、台帳の内容に置き換える。
// PUT { project, name }    : 編集権限必須。物件フォルダと、台帳の物件名の対応を決める。

const MAX_SIZE = 30 * 1024 * 1024;

const failed = (e: unknown) => {
  if (e instanceof LedgerError) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error(e);
  return NextResponse.json({ error: '製作台帳の処理に失敗しました' }, { status: 500 });
};

export async function GET(req: NextRequest) {
  const denied = await requireUser(req);
  if (denied) return denied;
  try {
    await ensureLedgerSchema();
    const project = req.nextUrl.searchParams.get('project') ?? '';
    const names = (await query<{ name: string }>('select name from ledger_projects order by name')).map((r) => r.name);
    const current = await one<{ name: string; rows: LedgerRow[]; file_name: string; updated_by: string | null; updated_at: string }>(
      `select p.name, p.rows, p.file_name, p.updated_by, p.updated_at
         from ledger_links l join ledger_projects p on p.name = l.ledger_name where l.project_name = $1`,
      [project],
    );
    if (current || !names.length) return NextResponse.json({ names, current });
    const all: Ledger = Object.fromEntries((await query<{ name: string; rows: LedgerRow[] }>('select name, rows from ledger_projects')).map((r) => [r.name, r.rows]));
    return NextResponse.json({ names, current: null, all });
  } catch (e) { return failed(e); }
}

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const file = (await req.formData()).get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'ファイルがありません' }, { status: 400 });
    if (file.size > MAX_SIZE) return NextResponse.json({ error: 'ファイルが大きすぎます（最大30MB）' }, { status: 400 });
    const ledger = parseLedger(new Uint8Array(await file.arrayBuffer()));
    await ensureLedgerSchema();
    const user = await getCurrentUser(req);
    // 1回の命令で書くので、途中で失敗しても一部だけ新しくなることはない。載っていない物件は前のまま残す
    await run(
      `insert into ledger_projects (name, rows, file_name, updated_by, updated_at)
         select key, value, $2, $3, now() from jsonb_each($1::jsonb)
       on conflict (name) do update
         set rows = excluded.rows, file_name = excluded.file_name, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      [JSON.stringify(ledger), file.name.slice(0, 200), user?.displayName || user?.loginId || null],
    );
    return NextResponse.json({ names: Object.keys(ledger) });
  } catch (e) { return failed(e); }
}

export async function PUT(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const { project, name } = await req.json().catch(() => ({}));
    if (typeof project !== 'string' || typeof name !== 'string') return NextResponse.json({ error: '指定が不正です' }, { status: 400 });
    await ensureLedgerSchema();
    const n = await run(
      `insert into ledger_links (project_name, ledger_name) select $1, name from ledger_projects where name = $2
       on conflict (project_name) do update set ledger_name = excluded.ledger_name`,
      [project, name],
    );
    return n ? NextResponse.json({ ok: true }) : NextResponse.json({ error: '台帳にその物件がありません' }, { status: 404 });
  } catch (e) { return failed(e); }
}
