import { NextRequest, NextResponse } from 'next/server';
import { query, run } from '@/lib/db';
import { google } from 'googleapis';
import { requireEditRole } from '@/lib/auth';
import { prepareAndCollectSheet, SheetCandidate, colorTabsData, markSheetRowDeletedByNo } from '@/lib/gsheetsWrite';
import { IMPL_START_DATE } from '@/lib/constants';

// 大きなシートでは Google API 呼び出しが多く時間がかかるため、実行時間上限を延ばす。
export const maxDuration = 60;

export async function GET() {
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

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    // 運用開始日(2026-07-01)以降のみインポート（それより前の過去データは取り込まない）
    const minDate = IMPL_START_DATE;

    // スプレッドシートを年タブ(2025/2026...)に整備・移行し、取り込み候補を集める。
    const prep = await prepareAndCollectSheet(minDate);
    const sheetSetup = prep.setup;
    const tabsData = prep.tabsData ?? [];
    if (!prep.ok) {
      return NextResponse.json({ error: `シート整備に失敗しました：${prep.reason ?? ''}（サービスアカウントに編集者権限があるか確認してください）`, sheetSetup }, { status: 500 });
    }
    const candidates = prep.candidates;

    // 各行は「1行＝1納入」。同内容でも別行なら別の納入。重複判定は「同じ内容の行を
    // 二度取り込まない」ためだけに使い、件数で調整する。
    const norm = (v: string | null) => v ?? '';
    const keyOf = (c: { delivery_date: string; project_name: string; item: string; specification: string | null; vendor: string; unload_location: string; delivery_time: string | null; }) =>
      JSON.stringify([c.delivery_date, c.project_name, c.item, norm(c.specification), c.vendor, c.unload_location, norm(c.delivery_time)]);
    const descOf = (c: SheetCandidate) => ({
      delivery_date: c.dateVal, delivery_time: c.timeVal, project_name: c.project, item: c.item,
      specification: c.specVal, vendor: c.vendorVal, unload_location: c.unloadVal, notes: c.notesVal,
    });

    const toInsert: Record<string, unknown>[] = [];
    let updated = 0;
    const withNo = candidates.filter(c => c.no);
    const withoutNo = candidates.filter(c => !c.no);
    const toUpdate: { id: number; fields: Record<string, unknown> }[] = [];

    // 既存行を1回だけ取得（No照合・採用・件数の全てに使う）。
    type ExRow = { id: number; sheet_no?: string | null; deleted?: boolean | null; status?: string;
      delivery_date: string; delivery_time: string | null; project_name: string; item: string;
      specification: string | null; vendor: string; unload_location: string; notes: string | null; };
    // 既存の予定を全件取得（raw pg は1000行上限が無い）。
    const existing = (await query(
      `select id, sheet_no, deleted, status, delivery_date, delivery_time, project_name,
              item, specification, vendor, unload_location, notes
       from deliveries where delivery_date >= $1 order by id asc`,
      [minDate],
    )) as unknown as ExRow[];

    const bySheetNo = new Map<string, ExRow>();
    const byContentFree = new Map<string, ExRow[]>();
    const dbCount = new Map<string, number>();
    for (const e of existing) {
      const k = keyOf(e);
      dbCount.set(k, (dbCount.get(k) ?? 0) + 1);
      if (e.sheet_no) bySheetNo.set(String(e.sheet_no), e);
      else { const a = byContentFree.get(k) ?? []; a.push(e); byContentFree.set(k, a); }
    }
    for (const arr of byContentFree.values()) arr.sort((a, b) => (a.deleted ? 1 : 0) - (b.deleted ? 1 : 0));

    const changedVs = (ex: ExRow, desc: ReturnType<typeof descOf>) =>
      ex.delivery_date !== desc.delivery_date ||
      (ex.delivery_time ?? null) !== (desc.delivery_time ?? null) ||
      ex.project_name !== desc.project_name || ex.item !== desc.item ||
      (ex.specification ?? null) !== (desc.specification ?? null) ||
      ex.vendor !== desc.vendor || ex.unload_location !== desc.unload_location ||
      (ex.notes ?? null) !== (desc.notes ?? null);

    // 2) 「No」を持つ行：Noで照合。無ければ“同じ内容の既存行”にNoを付けて採用。
    const insertedNos = new Set<string>();
    const adoptedIds = new Set<number>();
    const toRemarkDeleted: string[] = []; // アプリ削除済みなのにシート印が無い行（印を付け直す）
    for (const c of withNo) {
      const desc = descOf(c);
      const ex = bySheetNo.get(c.no);
      if (ex) {
        if (ex.deleted) {
          // アプリで削除済み。シートに削除印が無いのは印付けが失敗して残っただけなので、
          // 復活させず、シート側へ削除印を付け直す（アプリの削除を尊重する）。
          toRemarkDeleted.push(c.no);
          continue;
        }
        if (changedVs(ex, desc)) toUpdate.push({ id: ex.id, fields: desc });
        continue;
      }
      const pool = (byContentFree.get(keyOf({ ...desc })) ?? []).filter(r => !adoptedIds.has(r.id));
      if (pool.length > 0) {
        const adopt = pool[0];
        adoptedIds.add(adopt.id);
        // シートに（削除印なしで）存在する行なので、DB側が削除済みでも復活させて表示する。
        toUpdate.push({ id: adopt.id, fields: { ...desc, sheet_no: c.no, deleted: false } });
      } else if (!insertedNos.has(c.no)) {
        insertedNos.add(c.no);
        // 当初予定日は取り込み時の予定日。以後シートで日付が動いても、ここは保持され日程変更として検出できる。
        toInsert.push({ ...desc, status: '予定', sheet_no: c.no, original_delivery_date: desc.delivery_date });
      }
    }

    // 3) 「No」が無い行：同一内容の件数がDBに足りない分だけ追加。
    if (withoutNo.length > 0) {
      const groups = new Map<string, SheetCandidate[]>();
      for (const c of withoutNo) {
        const k = keyOf({ ...descOf(c) });
        const arr = groups.get(k); if (arr) arr.push(c); else groups.set(k, [c]);
      }
      for (const [k, list] of groups) {
        const have = dbCount.get(k) ?? 0;
        const need = list.length - have;
          for (let i = 0; i < need; i++) {
          const d = descOf(list[i]);
          toInsert.push({ ...d, status: '予定', original_delivery_date: d.delivery_date });
        }
      }
    }

    // 4) 更新を適用（編集の反映）。fields のキーはコード側で決まる既知列のみ。
    for (const u of toUpdate) {
      const vals: unknown[] = [];
      const sets = Object.keys(u.fields).map((c) => {
        vals.push(u.fields[c]);
        return `${c} = $${vals.length}`;
      });
      vals.push(u.id);
      await run(
        `update deliveries set ${sets.join(', ')}, updated_at = now() where id = $${vals.length}`,
        vals,
      );
      updated++;
    }

    // 5) 追加を適用。行ごとに列が違う（sheet_noの有無）ので固定列へ正規化し、
    //    パラメータ上限を避けるため500行ずつに分けて一括INSERTする。
    const INSERT_COLS = [
      'delivery_date', 'delivery_time', 'project_name', 'item', 'specification',
      'vendor', 'unload_location', 'notes', 'status', 'sheet_no', 'original_delivery_date',
    ];
    for (let i = 0; i < toInsert.length; i += 500) {
      const chunk = toInsert.slice(i, i + 500);
      const vals: unknown[] = [];
      const rowsSql = chunk.map((r) => {
        const ph = INSERT_COLS.map((c) => {
          vals.push(r[c] ?? null);
          return `$${vals.length}`;
        });
        return `(${ph.join(', ')})`;
      });
      await run(
        `insert into deliveries (${INSERT_COLS.join(', ')}) values ${rowsSql.join(', ')}`,
        vals,
      );
    }
    const imported = toInsert.length;
    const skipped = candidates.length - imported - updated;

    // アプリ削除済みなのにシートに削除印が無い行へ、印を付け直す（削除の取りこぼし防止）。
    for (const no of toRemarkDeleted) {
      try { await markSheetRowDeletedByNo(no); } catch { /* best-effort */ }
    }

    // 現在「納入済み」の予定をシート上で緑に着色する（過去分も含めて一括反映）。
    // No紐付けのズレに影響されないよう、内容（日付・物件・品目…）で判定する。
    // 未納入行は塗らない（シート上で手動で付けた色を消さないため）。納入解除時の白戻しは
    // アプリ操作時に個別反映する。
    let colored = 0;
    try {
      const deliveredKeys: string[] = [];
      for (const e of existing) {
        if (e.deleted) continue;
        if (e.status === '納入済み') deliveredKeys.push(keyOf(e));
      }
      const cr = await colorTabsData(tabsData, deliveredKeys, []);
      colored = cr.colored;
    } catch { /* 着色は best-effort */ }

    return NextResponse.json({ imported, updated, skipped, colored, sheetSetup });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `エラー: ${e}` }, { status: 500 });
  }
}
