import { NextRequest, NextResponse } from 'next/server';
import { runGsheetsSync } from '@/lib/gsheetsSync';
import { isCronAuthorized } from '@/lib/cronAuth';

// 自動同期(定期実行)用。常駐PCのcronから内部トークン付きで叩く。
// Authorization: Bearer <GSHEETS_SYNC_TOKEN> が一致したときだけ実行する。
// トークン未設定なら常に401（＝自動同期は無効）。ログインCookieは不要。
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get('authorization'), process.env.GSHEETS_SYNC_TOKEN)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  try {
    const r = await runGsheetsSync();
    if (!r.ok) return NextResponse.json({ error: r.reason }, { status: 500 });
    return NextResponse.json({ imported: r.imported, updated: r.updated, skipped: r.skipped, colored: r.colored });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}
