import { NextRequest, NextResponse } from 'next/server';
import { DeliveryInput } from '@/lib/types';
import { query, one } from '@/lib/db';
import { buildDeliveriesQuery, buildDuplicateQuery } from '@/lib/deliveriesQuery';
import { requireEditRole, requireUser } from '@/lib/auth';
import { appendDeliveryToSheet } from '@/lib/gsheetsWrite';
import { IMPL_START_DATE } from '@/lib/constants';
import { normalizeName, normalizeUnloadLocation } from '@/lib/textNormalize';

export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const { searchParams } = new URL(req.url);
    // フィルタ条件を1本のSQLへ。raw pg は1000行上限が無いので全件返る。
    const { sql, values } = buildDeliveriesQuery({
      q: searchParams.get('q'),
      // 物件名・業者名は正規化して照合（半角/全角・空白差を無視）
      project_name: normalizeName(searchParams.get('project_name')) || null,
      item: searchParams.get('item'),
      vendor: normalizeName(searchParams.get('vendor')) || null,
      unload_location: normalizeUnloadLocation(searchParams.get('unload_location')) || null,
      status: searchParams.get('status'),
      hasSlip: searchParams.get('has_slip'),
      date_from: searchParams.get('date_from'),
      date_to: searchParams.get('date_to'),
      month: searchParams.get('month'), // YYYY-MM
      excludeDeleted: true,
      implStartDate: IMPL_START_DATE,
    });
    const data = await query(sql, values);
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const body: DeliveryInput & { force?: boolean } = await req.json();

    // 前後の空白は重複判定・保存の両方でズレの原因になるため揃える。
    const trim = (v: string | null | undefined) => (typeof v === 'string' ? v.trim() : v);
    // 物件名・業者名は半角/全角・空白差で別物件に割れないよう正規化して保存する。
    const projectName = normalizeName(body.project_name);
    const itemName = trim(body.item) as string;
    const vendorName = normalizeName(body.vendor);
    const spec = trim(body.specification);
    const specEmpty = spec == null || spec === '';

    // 二重登録の警告：同じ「日付＋物件名＋品目＋業者名＋内容・規格」が既にあれば、
    // force指定が無い限り409を返して呼び出し側で確認させる（総務と購買が同じものを
    // それぞれ入力してしまう事故を防ぐ）。削除済みは数えない。
    if (!body.force) {
      const dq = buildDuplicateQuery({
        delivery_date: body.delivery_date,
        project_name: projectName,
        item: itemName,
        vendor: vendorName,
        specification: spec,
        unload_location: normalizeUnloadLocation(body.unload_location),
      });
      const dup = await one<{ id: number; status: string }>(dq.sql, dq.values);
      if (dup) {
        return NextResponse.json({ duplicate: true, existingStatus: dup.status }, { status: 409 });
      }
    }

    // 当初の予定日(original_delivery_date)は作成時は現在の予定日と同じ($1を再利用)。
    const inserted = await one(
      `insert into deliveries (
         delivery_date, original_delivery_date, delivery_time, project_name, item,
         specification, vendor, unload_location, storage_location, quantity, unit,
         order_number, notes, status, delivered_at, slip_image_path, created_by,
         unloaded_by, is_partial
       ) values (
         $1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
       ) returning *`,
      [
        body.delivery_date,
        body.delivery_time ?? null,
        projectName,
        itemName,
        specEmpty ? null : spec,
        vendorName,
        normalizeUnloadLocation(body.unload_location),
        body.storage_location ?? null,
        body.quantity ?? null,
        body.unit ?? null,
        body.order_number ?? null,
        body.notes ?? null,
        body.status ?? '予定',
        body.delivered_at ?? null,
        body.slip_image_path ?? null,
        trim(body.created_by) ?? null,
        trim(body.unloaded_by) ?? null,
        body.is_partial ?? false,
      ],
    );

    // アプリで新規追加した予定をスプレッドシートにも新しい行として反映する（best-effort）。
    // 成功したらそのNoを sheet_no として保存し、以後の日程変更・削除も自動で同期されるようにする。
    const row = inserted as Record<string, unknown>;
    const w = await appendDeliveryToSheet({
      delivery_date: String(row.delivery_date),
      delivery_time: (row.delivery_time as string) ?? null,
      project_name: String(row.project_name),
      item: String(row.item),
      specification: (row.specification as string) ?? null,
      vendor: String(row.vendor),
      unload_location: String(row.unload_location),
      notes: (row.notes as string) ?? null,
    });
    if (w.ok && w.sheetNo) {
      const updated = await one(
        `update deliveries set sheet_no = $1 where id = $2 returning *`,
        [w.sheetNo, row.id],
      );
      if (updated) return NextResponse.json(updated, { status: 201 });
    } else if (!w.ok) {
      console.warn('sheet append failed:', w.reason);
    }

    return NextResponse.json(inserted, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
