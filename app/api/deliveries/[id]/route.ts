import { NextRequest, NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { requireEditRole, requireUser } from '@/lib/auth';
import { pushDeliveryToSheetByNo, markSheetRowDeletedByNo, setSheetRowDeliveredByNo } from '@/lib/gsheetsWrite';
import { normalizeName, normalizeUnloadLocation } from '@/lib/textNormalize';

// PATCH で更新を許可する列（SQLの列名に使うためホワイトリストで固定）。
// id/created_at/updated_at/deleted/sheet_no/original_delivery_date は専用処理のみで変更する。
const EDITABLE_COLS = new Set([
  'delivery_date', 'delivery_time', 'project_name', 'item', 'specification',
  'vendor', 'unload_location', 'storage_location', 'quantity', 'unit',
  'order_number', 'notes', 'status', 'delivered_at', 'slip_image_path',
  'created_by', 'unloaded_by', 'is_partial',
]);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const denied = await requireUser(req);
    if (denied) return denied;
    const { id } = await params;
    const data = await one('select * from deliveries where id = $1', [id]);
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(data);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();

    // 楽観ロック用：クライアントが読み込んだ時点の updated_at。
    // これと現在の値が食い違えば「別の人が先に更新した」と判断する。
    const expectedUpdatedAt: string | undefined = body.expected_updated_at;

    const fields: Record<string, unknown> = {};
    for (const k of Object.keys(body)) {
      if (!EDITABLE_COLS.has(k)) continue; // 編集可能な列だけ受け付ける
      fields[k] = body[k];
    }
    // 物件名・業者名は半角/全角・空白差を吸収して保存（表記ゆれで別物件に割れないように）
    if (typeof fields.project_name === 'string') fields.project_name = normalizeName(fields.project_name);
    if (typeof fields.vendor === 'string') fields.vendor = normalizeName(fields.vendor);
    if (typeof fields.unload_location === 'string') fields.unload_location = normalizeUnloadLocation(fields.unload_location);

    if (Object.keys(fields).length === 0) {
      const existing = await one('select * from deliveries where id = $1', [id]);
      if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json(existing);
    }

    // SET 句を組み立てる（列名はホワイトリスト済み、値は $n でバインド）。
    const values: unknown[] = [];
    const sets = Object.keys(fields).map((c) => {
      values.push(fields[c]);
      return `${c} = $${values.length}`;
    });
    sets.push('updated_at = now()'); // 更新のたびに変える（楽観ロックの基準）
    // WHERE：削除済みは更新しない（他の人が消した後に古い画面から復活させない）
    values.push(id);
    let where = `id = $${values.length} and deleted is not true`;
    if (expectedUpdatedAt) {
      // クライアントが持つ updated_at はミリ秒精度（JSのDate由来）。DBは now() のマイクロ秒精度で
      // 保存されるため、そのまま等値比較すると末尾の精度差で常に食い違い、誰も編集していなくても
      // 「競合」と誤判定されてしまう（＝納入済み/編集が保存できない）。ミリ秒に丸めて比較する。
      values.push(expectedUpdatedAt);
      where += ` and date_trunc('milliseconds', updated_at) = $${values.length}::timestamptz`;
    }
    const data = await one(
      `update deliveries set ${sets.join(', ')} where ${where} returning *`,
      values,
    );

    if (!data) {
      // 更新対象が0件。存在しないのか、競合（updated_atが変わった）のか判別する。
      const current = await one('select * from deliveries where id = $1', [id]);
      if (!current || (current as { deleted?: boolean }).deleted) {
        return NextResponse.json({ error: 'この予定は削除されています' }, { status: 404 });
      }
      // レコードは存在するのに更新できなかった = 別の人が先に更新している
      return NextResponse.json(
        { conflict: true, current, error: '他の人が先にこの予定を更新しました' },
        { status: 409 }
      );
    }

    // 内容(日程・物件など)が変わり、かつシートのNoに紐付いている行なら、
    // スプレッドシートにも書き戻す（同期しても古い内容で重複しないように）。best-effort。
    const CONTENT_KEYS = ['delivery_date', 'delivery_time', 'project_name', 'item', 'specification', 'vendor', 'unload_location', 'notes'];
    const row = data as Record<string, unknown>;
    if (CONTENT_KEYS.some(k => k in fields) && row.sheet_no) {
      const w = await pushDeliveryToSheetByNo(String(row.sheet_no), {
        delivery_date: String(row.delivery_date),
        delivery_time: (row.delivery_time as string) ?? null,
        project_name: String(row.project_name),
        item: String(row.item),
        specification: (row.specification as string) ?? null,
        vendor: String(row.vendor),
        unload_location: String(row.unload_location),
        notes: (row.notes as string) ?? null,
      });
      if (!w.ok) console.warn('sheet write-back failed:', w.reason);
    }

    // ステータスが変わったら、スプレッドシートの該当行を着色する（納入済み=緑 / 予定=白）。best-effort。
    if ('status' in fields && row.sheet_no) {
      const c = await setSheetRowDeliveredByNo(String(row.sheet_no), row.status === '納入済み');
      if (!c.ok) console.warn('sheet color failed:', c.reason);
    }

    return NextResponse.json(data);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireEditRole(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    // ソフトデリート：物理削除するとGoogleシートに行が残っている場合に同期で
    // 復活してしまうため、deleted=true にして隠す（同期時は件数に数えて再登録を防ぐ）。
    const data = await one(
      'update deliveries set deleted = true, updated_at = now() where id = $1 returning *',
      [id],
    );
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // シートのNoに紐付く行なら、シート側にも「削除」の印をつける（best-effort）
    const sheetNo = (data as Record<string, unknown>).sheet_no;
    if (sheetNo) {
      const w = await markSheetRowDeletedByNo(String(sheetNo));
      if (!w.ok) console.warn('sheet delete-mark failed:', w.reason);
    }

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
}
