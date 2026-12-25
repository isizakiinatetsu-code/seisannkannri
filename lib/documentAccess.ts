import type { QueryResultRow } from 'pg';
import { NextResponse } from 'next/server';
import { canEdit } from './authz';
import type { AppUser } from './authTypes';
import { one } from './db';
import { PERSONAL } from './fileNames';

// 【ファイル】の「個人ファイル」は、持ち主(owner_id)にだけ見せる。
// ファイルやフォルダを扱う入口は、必ずここを通して、ほかの人の個人ファイルを「無いもの」として扱う。

/** ファイル1件。ほかの人の個人ファイルは、無いファイルと同じ null にする。cols は取り出す列（固定の文字だけを渡す） */
export const findDoc = <T extends QueryResultRow>(id: string | number, user: AppUser, cols = 'id') =>
  one<T & { mine: boolean }>(`select ${cols}, owner_id is not null as mine from documents where id = $1 and (owner_id is null or owner_id = $2)`, [id, user.id]);

export interface Place { project: string | null; /** 持ち主。0 = みんなのファイル */ owner: number }
/** 画面から届いた物件名を、置き場所に直す（空 = 全物件共通、PERSONAL = 自分の個人ファイル） */
export function placeOf(raw: unknown, user: AppUser): Place {
  const name = String(raw ?? '').trim();
  return name === PERSONAL ? { project: null, owner: user.id } : { project: name || null, owner: 0 };
}

/** 追加・名前の変更・削除をしてよいか。自分の個人ファイルは、閲覧だけの人でもよい */
export function mayChange(user: AppUser, mine: boolean): NextResponse | null {
  if (mine || canEdit(user.role)) return null;
  return NextResponse.json({ error: '編集権限がありません（購買課・総務のみ操作できます）' }, { status: 403 });
}

export const needLogin = () => NextResponse.json({ error: 'ログインが必要です' }, { status: 401 });
export const noFile = () => NextResponse.json({ error: 'ファイルが見つかりません' }, { status: 404 });
