import { jstYmd } from '@/lib/dates';
import { NextRequest, NextResponse } from 'next/server';
import { Delivery } from '@/lib/types';
import { query } from '@/lib/db';
import { requireUser } from '@/lib/auth';

// 全予定をCSVで書き出す（バックアップ・引き継ぎ用）。
// ExcelでそのままひらけるようUTF-8 BOM付き。
// 論理削除済み（deleted=true）は画面に出ないので、CSVでも除外して件数を一致させる。
export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    // 物件名・納入日の範囲で絞り込める（未指定の条件は無視＝全件）。
    const { searchParams } = new URL(req.url);
    const projectName = searchParams.get('project_name')?.trim() || '';
    const dateFrom = searchParams.get('date_from')?.trim() || '';
    const dateTo = searchParams.get('date_to')?.trim() || '';

    const where: string[] = ['deleted = false'];
    const values: unknown[] = [];
    if (projectName) {
      values.push(projectName);
      where.push(`project_name = $${values.length}`);
    }
    if (dateFrom) {
      values.push(dateFrom);
      where.push(`delivery_date >= $${values.length}`);
    }
    if (dateTo) {
      values.push(dateTo);
      where.push(`delivery_date <= $${values.length}`);
    }

    const rows = (await query(
      `select * from deliveries
       where ${where.join(' and ')}
       order by delivery_date asc, delivery_time asc nulls last, id asc`,
      values,
    )) as unknown as Delivery[];

    const headers = ['納入予定日', '納入予定時刻', '物件名', '品目', '内容・規格', '業者名', '降し場所', '保管場所', '数量', '単位', '発注番号', '備考', 'ステータス', '一部納入', '納入確認時刻', '追加者', '荷下ろし者'];
    // 改行(CR/LF)・カンマ・引用符を含む値は必ずクォートする（Excelで行がずれるのを防ぐ）。
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(',')];
    for (const d of rows) {
      lines.push([
        d.delivery_date, d.delivery_time, d.project_name, d.item, d.specification,
        d.vendor, d.unload_location, d.storage_location, d.quantity, d.unit, d.order_number,
        d.notes, d.status, d.is_partial ? '一部納入' : '', d.delivered_at, d.created_by, d.unloaded_by,
      ].map(esc).join(','));
    }
    const csv = '﻿' + lines.join('\r\n');

    const stamp = jstYmd().replace(/-/g, ''); // 日本時間の日付（サーバーはUTCのことがある）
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
