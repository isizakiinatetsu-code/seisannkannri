import { NextRequest, NextResponse } from 'next/server';
import { one, query, run } from '@/lib/db';
import { deleteFile } from '@/lib/storage';
import { filesOf } from '@/lib/ifcModel';
import { requireUser, requireEditRole, getCurrentUser } from '@/lib/auth';
import { ensureDocumentsSchema, sanitizeSubfolder } from '@/lib/documentsSchema';

// 資料の小分類フォルダ（空フォルダも保持できる）の一覧取得・作成。
// GET : ログイン必須。全フォルダを返す。
// POST: 編集権限必須。{ project_name(空=共通), parent(現在のパス), name(新フォルダ名) } を作成。

export async function GET(req: NextRequest) {
  const denied = await requireUser(req);
  if (denied) return denied;
  try {
    await ensureDocumentsSchema();
    // scope（docs=資料 / ifc=IFC）ごとにフォルダを分ける。未指定は docs。
    const scope = req.nextUrl.searchParams.get('scope') === 'ifc' ? 'ifc' : 'docs';
    const rows = await query(
      `select id, project_name, path, scope, created_at from document_folders
        where scope = $1 order by path asc`,
      [scope],
    );
    return NextResponse.json(rows);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const scope = body.scope === 'ifc' ? 'ifc' : 'docs';

    // top=true: 大分類フォルダ（物件など）をファイルなしで作成する。
    //   このとき name が物件名そのものになり、path は '' （フォルダ自身＝直下）。
    let projectName: string | null;
    let path: string;
    if (body.top === true) {
      const folderName = (body.name as string | null)?.trim().slice(0, 100) || '';
      if (!folderName) return NextResponse.json({ error: 'フォルダ名を入力してください' }, { status: 400 });
      projectName = folderName;
      path = '';
    } else {
      const rawProject = (body.project_name as string | null)?.trim() || '';
      projectName = rawProject.length > 0 ? rawProject : null;
      const parent = sanitizeSubfolder(body.parent as string | null);
      const name = sanitizeSubfolder(body.name as string | null); // 1階層ぶんの名前も整える
      if (!name) return NextResponse.json({ error: 'フォルダ名を入力してください' }, { status: 400 });
      path = sanitizeSubfolder(parent ? `${parent}/${name}` : name);
      if (!path) return NextResponse.json({ error: 'フォルダ名が不正です' }, { status: 400 });
    }

    await ensureDocumentsSchema();
    const user = await getCurrentUser(req);
    const createdBy = user?.displayName || user?.loginId || null;
    const row = await one(
      `insert into document_folders (project_name, path, scope, created_by)
         values ($1, $2, $3, $4)
       on conflict (coalesce(project_name, ''), path, scope) do nothing
       returning id, project_name, path, scope, created_at`,
      [projectName, path, scope, createdBy],
    );
    // 既に同名フォルダがある場合も成功扱い（on conflict で row は null）
    return NextResponse.json(row ?? { ok: true, existed: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

// フォルダ削除（編集権限必須）。{ project_name(空=共通), path } を指定。
// 配下（直下＋入れ子）の資料ファイルとサブフォルダもまとめて削除する。
// path は document_folders に行が無い（資料から暗黙にできた）フォルダでも削除できる。
export async function DELETE(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const scope = body.scope === 'ifc' ? 'ifc' : 'docs';
    const rawProject = (body.project_name as string | null)?.trim() || '';
    const projectName = rawProject.length > 0 ? rawProject : null;
    const path = sanitizeSubfolder(body.path as string | null);
    // path 空＝物件フォルダ（大分類）ごと削除。物件名が無いと対象が決まらないので不可。
    const wholeProject = !path;
    if (wholeProject && !projectName) {
      return NextResponse.json({ error: 'フォルダ指定が不正です' }, { status: 400 });
    }

    await ensureDocumentsSchema();
    const prefix = `${path}/`;
    const under = (p: string | null) => wholeProject || (p ?? '') === path || (p ?? '').startsWith(prefix);

    // 配下のファイルを削除（ファイル本体も）。scope（資料/IFC）に属する種別だけを対象にする。
    // 資料タブの削除で IFC を消したり、その逆が起きないようにする。
    const kindCond = scope === 'ifc' ? "kind = 'ifc'" : "kind <> 'ifc'";
    const docs = await query<{ id: number; kind: string; file_path: string; model_path: string | null; subfolder: string | null }>(
      `select id, kind, file_path, model_path, subfolder from documents
        where coalesce(project_name, '') = coalesce($1, '') and ${kindCond}`,
      [projectName],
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
        where coalesce(project_name, '') = coalesce($1, '') and scope = $2`,
      [projectName, scope],
    );
    for (const f of folders) {
      if (wholeProject || f.path === path || f.path.startsWith(prefix)) {
        await run('delete from document_folders where id = $1', [f.id]);
      }
    }

    return NextResponse.json({ ok: true, removed });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
