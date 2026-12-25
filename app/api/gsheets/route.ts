import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { requireEditRole, requireUser } from '@/lib/auth';
import { runGsheetsSync } from '@/lib/gsheetsSync';

// 大きなシートでは Google API 呼び出しが多く時間がかかるため、実行時間上限を延ばす。
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = await requireUser(req);
  if (denied) return denied;
  try {
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
    const keyJson = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
    if (!spreadsheetId || !keyJson) return NextResponse.json({ error: '環境変数未設定' }, { status: 500 });
    const credentials = JSON.parse(keyJson);
    const auth = new google.auth.GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
    const sheets = google.sheets({ version: 'v4', auth });
    const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties(title)' });
    const tabs = (meta.data.sheets ?? []).map(s => s.properties?.title ?? '');
    return NextResponse.json({ tabs });
  } catch (e) {
    return NextResponse.json({ error: `${e}` }, { status: 500 });
  }
}

// 画面の「取込」ボタン用。編集権限でログイン中のときだけ取り込みを実行する。
// 取り込みロジック本体は lib/gsheetsSync.ts（自動同期 /api/cron/gsheets と共用）。
export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const r = await runGsheetsSync();
    if (!r.ok) return NextResponse.json({ error: r.reason, sheetSetup: r.sheetSetup }, { status: 500 });
    return NextResponse.json({ imported: r.imported, updated: r.updated, skipped: r.skipped, colored: r.colored, sheetSetup: r.sheetSetup });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `エラー: ${e}` }, { status: 500 });
  }
}
