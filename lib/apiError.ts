import { NextResponse, type NextRequest } from 'next/server';

// APIで失敗したときの返事をそろえる。くわしい理由はサーバーの記録（console.error）にだけ残し、画面には出さない。

/** 送られてきた内容が読めない・形がちがう */
export class BadInput extends Error {}

/** 送られてきたJSON。読めない・中身が { … } でないときは BadInput */
export async function jsonOf(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadInput();
  return body;
}

/** 送られてきたフォーム（ファイルなど）。途中で切れた・フォームでないときは BadInput */
export async function formOf(req: NextRequest): Promise<FormData> {
  try { return await req.formData(); } catch (e) { console.error(e); throw new BadInput(); }
}

/** DBに入れられない値だったときの番号（数でないID・ありえない日付・大きすぎる数・必要な項目が無い） */
const BAD_VALUE = new Set(['22P02', '22003', '22007', '22008', '23502']);

export function fail(e: unknown, message = 'サーバーでうまくいきませんでした。もう一度お試しください'): NextResponse {
  if (e instanceof BadInput || BAD_VALUE.has((e as { code?: string } | null)?.code ?? '')) {
    return NextResponse.json({ error: '送られた内容を読み取れませんでした' }, { status: 400 });
  }
  console.error(e);
  return NextResponse.json({ error: message }, { status: 500 });
}
