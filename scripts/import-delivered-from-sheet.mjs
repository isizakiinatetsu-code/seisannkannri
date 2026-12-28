// Googleスプレッドシートの「納入済み（緑セル）」を正として、常駐PCのDBの
// 納入ステータスを「予定 → 納入済み」へ一方向で反映する（引継ぎで取りこぼした完納の補正）。
//
// 安全方針:
//   - 一方向のみ（予定 → 納入済み）。すでに納入済みの行や、シートで緑でない行は触らない。
//   - 照合は No（sheet_no）。アプリ・移行の双方が No を持つため確実。
//   - 既定は「下見（dry-run）」で、件数だけ表示して更新しない。実際に反映するには APPLY=1。
//
// 実行（常駐PCで、dbコンテナ起動中）:
//   下見:   docker compose -f docker-compose.lan.yml --profile import-delivered run --rm import-delivered
//   反映:   docker compose -f docker-compose.lan.yml --profile import-delivered run --rm -e APPLY=1 import-delivered
//
// 必要な環境変数（.env から渡す・composeが設定）:
//   GOOGLE_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_KEY … シート読み取り
//   DATABASE_URL                                      … 反映先DB（composeが自動設定）

import { google } from 'googleapis';
import pg from 'pg';

// アプリが納入済み行に付ける背景色（薄い緑）。lib/gsheetsWrite.ts の COLOR_DONE と同じ。
const COLOR_DONE = { red: 0.72, green: 0.88, blue: 0.72 };
const NO_HEADERS = ['No', 'No.', 'ＮＯ', 'Ｎｏ', 'ＮＯ．', '管理番号', 'ID', 'id'];

function isGreen(bg) {
  if (!bg) return false;
  const r = bg.red ?? 0, g = bg.green ?? 0, b = bg.blue ?? 0;
  const tol = 0.08;
  return Math.abs(r - COLOR_DONE.red) < tol &&
         Math.abs(g - COLOR_DONE.green) < tol &&
         Math.abs(b - COLOR_DONE.blue) < tol;
}

async function main() {
  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  const keyJson = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const DATABASE_URL = process.env.DATABASE_URL;
  const APPLY = process.env.APPLY === '1';
  if (!spreadsheetId || !keyJson) throw new Error('GOOGLE_SPREADSHEET_ID / GOOGLE_SERVICE_ACCOUNT_KEY が必要です');
  if (!DATABASE_URL) throw new Error('DATABASE_URL が必要です');

  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(keyJson),
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets = google.sheets({ version: 'v4', auth });

  // グリッドデータ（セルの値＋背景色）を取得する。
  const res = await sheets.spreadsheets.get({
    spreadsheetId,
    includeGridData: true,
    fields: 'sheets(properties(title),data(rowData(values(formattedValue,userEnteredFormat.backgroundColor,effectiveFormat.backgroundColor))))',
  });

  // 緑（納入済み）の行の No を集める。
  const deliveredNos = new Set();
  let greenRows = 0;
  for (const sh of res.data.sheets ?? []) {
    const title = sh.properties?.title ?? '';
    const grid = sh.data?.[0];
    const rows = grid?.rowData ?? [];
    if (rows.length === 0) continue;

    // No列の位置を決める（年タブ=0列目。旧シートはヘッダー名で探す）。
    const header = (rows[0]?.values ?? []).map(v => (v?.formattedValue ?? '').trim());
    let noIdx = 0;
    if (!/^\d{4}$/.test(title.trim())) {
      noIdx = NO_HEADERS.map(h => header.indexOf(h)).find(i => i >= 0) ?? 0;
      if (noIdx < 0) noIdx = 0;
    }

    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i]?.values ?? [];
      // 行の背景色は No セル（または先頭セル）で判定する。
      const cell = cells[noIdx] ?? cells[0];
      const bg = cell?.userEnteredFormat?.backgroundColor ?? cell?.effectiveFormat?.backgroundColor;
      if (!isGreen(bg)) continue;
      const no = (cells[noIdx]?.formattedValue ?? '').trim();
      if (!no) continue;
      deliveredNos.add(String(no));
      greenRows++;
    }
  }
  console.log(`シートの緑（納入済み）行: ${greenRows} 行 / ユニークNo: ${deliveredNos.size} 件`);

  // DBへ反映（予定 → 納入済み の一方向のみ）。
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();
  try {
    const nos = Array.from(deliveredNos);
    if (nos.length === 0) { console.log('対象なし。終了します。'); return; }

    // 対象（シートで緑かつ DB で現在「予定」）を数える。
    const target = await client.query(
      `select count(*)::int as n from deliveries
        where sheet_no = any($1) and status <> '納入済み' and coalesce(deleted,false) = false`,
      [nos],
    );
    const willUpdate = target.rows[0].n;
    // シートに緑Noはあるが DB に該当が無い（照合できない）件数。
    const matched = await client.query(
      `select count(distinct sheet_no)::int as n from deliveries where sheet_no = any($1)`,
      [nos],
    );
    const unmatchedNos = nos.length - matched.rows[0].n;

    console.log(`DB照合: 緑Noのうち DB に存在 ${matched.rows[0].n} 件 / 未照合 ${unmatchedNos} 件`);
    console.log(`反映対象（予定→納入済みにする行）: ${willUpdate} 件`);

    if (!APPLY) {
      console.log('※ これは下見(dry-run)です。実際に反映するには APPLY=1 を付けて再実行してください。');
      return;
    }

    const upd = await client.query(
      `update deliveries
          set status = '納入済み',
              delivered_at = coalesce(delivered_at, now()),
              updated_at = now()
        where sheet_no = any($1) and status <> '納入済み' and coalesce(deleted,false) = false`,
      [nos],
    );
    console.log(`反映しました: ${upd.rowCount} 件を「納入済み」に更新。`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
