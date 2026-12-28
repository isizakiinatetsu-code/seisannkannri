import { NextRequest, NextResponse } from 'next/server';
import { one, query, run, transaction } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { filesOf } from '@/lib/prepared';
import { getCurrentUser } from '@/lib/auth';
import { mayChange, needLogin, placeOf } from '@/lib/documentAccess';
import { ensureDocumentsSchema, sanitizeSubfolder } from '@/lib/documentsSchema';
import { ensureLedgerSchema } from '@/lib/ledgerSchema';
import { checkName } from '@/lib/fileNames';
import { fail, jsonOf } from '@/lib/apiError';

// 【ファイル】【IFC】の小分類フォルダ（空フォルダも保持できる）の一覧取得・作成。
// project_name が PERSONAL のときは自分の「個人ファイル」の中。本人だけに見え、閲覧だけの人も作成・変更・削除できる。
// GET : ログイン必須。みんなのフォルダと、自分の個人ファイルの中のフォルダを返す。
// POST: 編集権限必須。{ project_name(空=共通), parent(現在のパス), name(新フォルダ名) } を作成。

const noPlace = () => NextResponse.json({ error: 'IFCに個人ファイルはありません' }, { status: 400 });

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    await ensureDocumentsSchema();
    // scope（docs=ファイル / ifc=IFC）ごとにフォルダを分ける。未指定は docs。
    const scope = req.nextUrl.searchParams.get('scope') === 'ifc' ? 'ifc' : 'docs';
    const rows = await query(
      `select id, project_name, path, scope, created_at, owner_id is not null as mine from document_folders
        where scope = $1 and (owner_id is null or owner_id = $2) order by path asc`,
      [scope, user.id],
    );
    return NextResponse.json(rows);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const body = await jsonOf(req).catch(() => ({}));
    const scope = body.scope === 'ifc' ? 'ifc' : 'docs';

    // top=true: 大分類フォルダ（物件など）をファイルなしで作成する。
    //   このとき name が物件名そのものになり、path は '' （フォルダ自身＝直下）。
    const place = placeOf(body.top === true ? '' : body.project_name, user);
    const denied = mayChange(user, place.owner > 0) ?? (scope === 'ifc' && place.owner ? noPlace() : null);
    if (denied) return denied;
    let projectName = place.project;
    let path: string;
    if (body.top === true) {
      const checked = checkName(String(body.name ?? ''), 'project');
      if ('error' in checked) return NextResponse.json(checked, { status: 400 });
      projectName = checked.name;
      path = '';
    } else {
      const parent = sanitizeSubfolder(body.parent as string | null);
      const checked = checkName(String(body.name ?? ''), 'folder');
      if ('error' in checked) return NextResponse.json(checked, { status: 400 });
      if (parent.split('/').length >= 8) return NextResponse.json({ error: 'フォルダは8段までです' }, { status: 400 });
      path = parent ? `${parent}/${checked.name}` : checked.name;
    }

    await ensureDocumentsSchema();
    const createdBy = user.displayName || user.loginId;
    const row = await one(
      `insert into document_folders (project_name, path, scope, created_by, owner_id)
         values ($1, $2, $3, $4, $5)
       on conflict (coalesce(owner_id, 0), coalesce(project_name, ''), path, scope) do nothing
       returning id, project_name, path, scope, created_at`,
      [projectName, path, scope, createdBy, place.owner || null],
    );
    // 既に同名フォルダがある場合も成功扱い（on conflict で row は null）
    return NextResponse.json(row ?? { ok: true, existed: true });
  } catch (e) {
    return fail(e);
  }
}

// フォルダの名前を変える（編集権限必須）。{ project_name(空=共通), path(空=物件フォルダ自身), name(新しい名前), scope }
// 中のファイルとサブフォルダは、そのまま付いてくる。ファイルとIFCのフォルダは別々なので、scope のほうだけが変わる。
export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const body = await jsonOf(req).catch(() => ({}));
    const scope = body?.scope === 'ifc' ? 'ifc' : 'docs';
    const { project: at, owner } = placeOf(body?.project_name, user), project = at ?? '';
    const denied = mayChange(user, owner > 0) ?? (scope === 'ifc' && owner ? noPlace() : null);
    if (denied) return denied;
    const path = sanitizeSubfolder(String(body?.path ?? ''));
    if (!path && !project) return NextResponse.json({ error: 'このフォルダの名前は変えられません' }, { status: 400 });
    const checked = checkName(String(body?.name ?? ''), path ? 'folder' : 'project');
    if ('error' in checked) return NextResponse.json(checked, { status: 400 });
    const { name } = checked;
    const next = path ? [...path.split('/').slice(0, -1), name].join('/') : name;
    if (next === (path || project)) return NextResponse.json({ name });

    await ensureDocumentsSchema();
    if (scope === 'ifc') await ensureLedgerSchema();
    const kinds = `(kind = 'ifc') = ${scope === 'ifc'} and coalesce(owner_id, 0) = ${owner}`, whose = `coalesce(owner_id, 0) = ${owner}`; // owner はログイン中の人の番号か0
    const taken = await transaction(async (db) => {
      const any = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows.length > 0;
      if (!path) {
        if (await any(`select 1 from documents where project_name = $1 and ${kinds} union all select 1 from document_folders where project_name = $1 and scope = $2 and ${whose} limit 1`, [next, scope])) return true;
        await db.query(`update documents set project_name = $2 where project_name = $1 and ${kinds}`, [project, next]);
        await db.query(`update document_folders set project_name = $2 where project_name = $1 and scope = $3 and ${whose}`, [project, next, scope]);
        if (scope === 'ifc') { // 出来高の、台帳の物件との対応も引き継ぐ
          await db.query('delete from ledger_links where project_name = $1', [next]);
          await db.query('update ledger_links set project_name = $2 where project_name = $1', [project, next]);
        }
        return false;
      }
      const under = (col: string, p: string) => `(${col} = ${p} or starts_with(${col}, ${p} || '/'))`;
      if (await any(`select 1 from documents where coalesce(project_name, '') = $1 and ${kinds} and ${under('subfolder', '$2::text')}
          union all select 1 from document_folders where coalesce(project_name, '') = $1 and scope = $3 and ${whose} and ${under('path', '$2::text')} limit 1`, [project, next, scope])) return true;
      await db.query(`update documents set subfolder = $3 || substr(subfolder, char_length($2::text) + 1)
          where coalesce(project_name, '') = $1 and ${kinds} and ${under('subfolder', '$2::text')}`, [project, path, next]);
      await db.query(`update document_folders set path = $3 || substr(path, char_length($2::text) + 1)
          where coalesce(project_name, '') = $1 and scope = $4 and ${whose} and ${under('path', '$2::text')}`, [project, path, next, scope]);
      return false;
    });
    return taken ? NextResponse.json({ error: `「${name}」は既にあります。別の名前にしてください` }, { status: 409 }) : NextResponse.json({ name });
  } catch (e) {
    return fail(e, '名前を変えられませんでした');
  }
}

// フォルダ削除（編集権限必須）。{ project_name(空=共通), path } を指定。
// 配下（直下＋入れ子）のファイルとサブフォルダもまとめて削除する。
// path は document_folders に行が無い（ファイルから暗黙にできた）フォルダでも削除できる。
export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return needLogin();
    const body = await jsonOf(req).catch(() => ({}));
    const scope = body.scope === 'ifc' ? 'ifc' : 'docs';
    const { project: projectName, owner } = placeOf(body.project_name, user);
    const denied = mayChange(user, owner > 0) ?? (scope === 'ifc' && owner ? noPlace() : null);
    if (denied) return denied;
    const path = sanitizeSubfolder(body.path as string | null);
    // path 空＝物件フォルダ（大分類）ごと削除。物件名が無いと対象が決まらないので不可。
    const wholeProject = !path;
    if (wholeProject && !projectName) {
      return NextResponse.json({ error: 'フォルダ指定が不正です' }, { status: 400 });
    }

    await ensureDocumentsSchema();
    const prefix = `${path}/`;
    const under = (p: string | null) => wholeProject || (p ?? '') === path || (p ?? '').startsWith(prefix);

    // 配下のファイルを削除（ファイル本体も）。scope（ファイル/IFC）に属する種別だけを対象にする。
    // 【ファイル】の削除で IFC を消したり、その逆が起きないようにする。
    const kindCond = scope === 'ifc' ? "kind = 'ifc'" : "kind <> 'ifc'";
    const docs = await query<{ id: number; kind: string; file_path: string; model_path: string | null; subfolder: string | null }>(
      `select id, kind, file_path, model_path, subfolder from documents
        where coalesce(project_name, '') = coalesce($1, '') and ${kindCond} and coalesce(owner_id, 0) = $2`,
      [projectName, owner],
    );
    let removed = 0;
    for (const d of docs) {
      if (!under(d.subfolder)) continue;
      await run('delete from documents where id = $1', [d.id]);
      for (const name of filesOf(d)) await deleteFile(name);
      removed++;
    }

    // 配下のフォルダ行を削除（同じ scope のものだけ）
    const folders = await query<{ id: number; path: string }>(
      `select id, path from document_folders
        where coalesce(project_name, '') = coalesce($1, '') and scope = $2 and coalesce(owner_id, 0) = $3`,
      [projectName, scope, owner],
    );
    for (const f of folders) {
      if (wholeProject || f.path === path || f.path.startsWith(prefix)) {
        await run('delete from document_folders where id = $1', [f.id]);
      }
    }

    return NextResponse.json({ ok: true, removed });
  } catch (e) {
    return fail(e);
  }
}
