import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireUser } from '@/lib/auth';

// 納入伝票ギャラリー用の一覧API。
// delivery_slips（予定ごとの添付）を deliveries と結合して、
// 伝票を物件・納入日の情報つきで返す。
//
// 注意:
// - 発注書(PDF)・納入伝票・荷下ろし確認写真は同じ delivery_slips 表に入っており、
//   ファイル名の頭（/order_ か /recv_ か /slip_）でしか区別できない。ここでは
//   DeliveryModal と同じ判定で「発注書」と「荷下ろし確認写真」を除外し、納入伝票だけを返す。
// - 並びは「納入日の新しい順」。同じ日の中では添付が新しい順。

// URL末尾が /order_... なら発注書、/recv_... なら荷下ろし確認写真。DeliveryModal と同じ判定。
const isOrderFile = (url: string) => /\/order_[^/]*$/.test(url);
const isReceiptPhoto = (url: string) => /\/recv_[^/]*$/.test(url);

interface SlipJoinRow {
  id: number;
  delivery_id: number;
  slip_image_path: string;
  created_at: string;
  delivery_date: string;
  delivery_time: string | null;
  project_name: string;
  item: string;
  specification: string | null;
  vendor: string;
  unload_location: string | null;
  notes: string | null;
  status: string;
  deleted: boolean | null;
}

export async function GET(req: NextRequest) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    // kind=receipt のときは「荷下ろし確認写真(recv_)」だけを返す。
    // 指定なし（従来）は発注書・荷下ろし写真を除いた「納入伝票」だけを返す。
    const kind = new URL(req.url).searchParams.get('kind');
    const wantReceipt = kind === 'receipt';

    const rows = (await query(
      `select s.id, s.delivery_id, s.slip_image_path, s.created_at,
              d.delivery_date, d.delivery_time, d.project_name, d.item, d.specification,
              d.vendor, d.unload_location, d.notes, d.status, d.deleted
       from delivery_slips s
       join deliveries d on d.id = s.delivery_id
       order by s.id asc`,
    )) as unknown as SlipJoinRow[];

    const slips = rows
      // kind=receipt: 荷下ろし確認写真だけ。指定なし: 発注書・荷下ろし写真を除いた納入伝票だけ。
      .filter((s) =>
        wantReceipt
          ? isReceiptPhoto(s.slip_image_path)
          : !isOrderFile(s.slip_image_path) && !isReceiptPhoto(s.slip_image_path),
      )
      // 紐づく予定が削除済みのものは出さない
      .filter((s) => s.deleted !== true)
      .map((s) => ({
        id: s.id,
        delivery_id: s.delivery_id,
        slip_image_path: s.slip_image_path,
        created_at: s.created_at,
        delivery_date: s.delivery_date,
        delivery_time: s.delivery_time,
        project_name: s.project_name,
        item: s.item,
        specification: s.specification,
        vendor: s.vendor,
        unload_location: s.unload_location,
        notes: s.notes,
        status: s.status,
      }));

    // 納入日の新しい順。同じ日は添付が新しい順（created_at 降順）。
    slips.sort(
      (a, b) =>
        b.delivery_date.localeCompare(a.delivery_date) ||
        b.created_at.localeCompare(a.created_at) ||
        b.id - a.id,
    );

    return NextResponse.json(slips, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
