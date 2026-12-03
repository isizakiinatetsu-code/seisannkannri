import { jstYmd } from '@/lib/selectAll';
import { NextResponse } from 'next/server';
import { getSupabase, Delivery } from '@/lib/supabase';
import { isMissingColumnError } from '@/lib/dbErrors';

// 全予定をCSVで書き出す（バックアップ・引き継ぎ用）。
// ExcelでそのままひらけるようUTF-8 BOM付き。
//
// 注意点（過去に件数が合わなかった原因への対策）:
//  - 取得は既定で最大1000件で打ち切られるため、削除済みが大量に溜まっていると
//    新しい行がこぼれ落ちる。→ ページングで全件取得する。
//  - 論理削除済み（deleted=true）は画面に出ないので、CSVでも除外して件数を一致させる。
export async function GET(req: Request) {
  try {
    // 物件名・納入日の範囲で絞り込める（未指定の条件は無視＝全件）。
    const { searchParams } = new URL(req.url);
    const projectName = searchParams.get('project_name')?.trim() || '';
    const dateFrom = searchParams.get('date_from')?.trim() || '';
    const dateTo = searchParams.get('date_to')?.trim() || '';
    // format=xlsx のときは Excel ブック、それ以外は従来どおり CSV を返す。
    const format = (searchParams.get('format')?.trim() || 'csv').toLowerCase();

    const supabase = getSupabase();
    const PAGE = 1000;

    // 削除済みを除外して全件をページングで取得。deleted 列が無い環境では条件を外す。
    async function fetchAll(excludeDeleted: boolean): Promise<{ rows: Delivery[]; error: { code?: string; message?: string } | null }> {
      const rows: Delivery[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = supabase
          .from('deliveries')
          .select('*')
          .order('delivery_date', { ascending: true })
          .order('delivery_time', { ascending: true, nullsFirst: false })
          .order('id', { ascending: true }) // ページ跨ぎで並びを安定させる
          .range(from, from + PAGE - 1);
        if (excludeDeleted) q = q.eq('deleted', false);
        if (projectName) q = q.eq('project_name', projectName);
        if (dateFrom) q = q.gte('delivery_date', dateFrom);
        if (dateTo) q = q.lte('delivery_date', dateTo);
        const { data, error } = await q as { data: Delivery[] | null; error: { code?: string; message?: string } | null };
        if (error) return { rows, error };
        const batch = data ?? [];
        rows.push(...batch);
        if (batch.length < PAGE) break;
      }
      return { rows, error: null };
    }

    let { rows, error } = await fetchAll(true);
    if (error && isMissingColumnError(error)) ({ rows, error } = await fetchAll(false));
    if (error) throw error;

    // 納入予定日を「〇月〇日(〇)」で表す。new Date(文字列)はUTC扱いで曜日が
    // 1日ずれることがあるため、年月日の成分から組み立てる。
    const WDAYS = ['日', '月', '火', '水', '木', '金', '土'];
    const formatDeliveryDate = (dateStr: unknown) => {
      if (!dateStr) return '';
      const [y, m, day] = String(dateStr).split('-').map(Number);
      if (!y || !m || !day) return String(dateStr); // 想定外の形式はそのまま
      const d = new Date(y, m - 1, day);
      return `${m}月${day}日(${WDAYS[d.getDay()]})`;
    };

    const headers = ['納入予定日', '納入予定時刻', '物件名', '品目', '内容・規格', '業者名', '降し場所', '数量', '備考', 'ステータス', '一部納入', '納入確認時刻', '追加者', '荷下ろし者'];
    // 1行ぶんの値（CSV・Excel 共通）。日付は「〇月〇日(〇)」の文字列で統一する。
    const toRow = (d: Delivery): unknown[] => [
      formatDeliveryDate(d.delivery_date), d.delivery_time, d.project_name, d.item, d.specification,
      d.vendor, d.unload_location, d.quantity,
      d.notes, d.status, d.is_partial ? '一部納入' : '', d.delivered_at, d.created_by, d.unloaded_by,
    ];

    const stamp = jstYmd().replace(/-/g, ''); // 日本時間の日付（サーバーはUTCのことがある）

    if (format === 'xlsx') {
      const { Workbook } = await import('exceljs');
      const wb = new Workbook();
      wb.creator = 'INATETSU納入管理';
      wb.created = new Date();
      const ws = wb.addWorksheet('納入予定', {
        views: [{ state: 'frozen', ySplit: 1 }], // 見出し行を固定してスクロールしても残す
      });
      // 列の見出しと幅（文字がはみ出さない程度に）。
      const widths = [14, 10, 20, 16, 24, 16, 14, 8, 28, 10, 8, 18, 12, 12];
      ws.columns = headers.map((h, i) => ({ header: h, width: widths[i] ?? 12 }));
      for (const d of rows) ws.addRow(toRow(d));
      // 見出し行を強調（太字・薄い背景・下罫線・中央寄せ）。
      const head = ws.getRow(1);
      head.font = { bold: true };
      head.alignment = { vertical: 'middle', horizontal: 'center' };
      head.eachCell((c) => {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };
        c.border = { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
      });
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };

      const buf = await wb.xlsx.writeBuffer(); // ArrayBuffer

      return new NextResponse(buf as ArrayBuffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="nouhin_${stamp}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // --- CSV（既定）。ExcelでそのままひらけるようUTF-8 BOM付き。 ---
    // 改行(CR/LF)・カンマ・引用符を含む値は必ずクォートする（Excelで行がずれるのを防ぐ）。
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(',')];
    for (const d of rows) lines.push(toRow(d).map(esc).join(','));
    const csv = '﻿' + lines.join('\r\n');

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="nouhin_${stamp}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
