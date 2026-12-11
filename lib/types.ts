// アプリ共通のデータ型。以前は lib/supabase.ts にあったが、Supabase 依存をなくす移行で
// ここへ集約した。lib/supabase.ts はこの型を再エクスポートして既存の import 経路を保つ。

export interface Delivery {
  id: number;
  delivery_date: string;
  delivery_time: string | null;
  project_name: string;
  item: string;
  specification: string | null;
  vendor: string;
  unload_location: string;
  storage_location: string | null;
  quantity: number | null;
  unit: string | null;
  order_number: string | null;
  notes: string | null;
  status: '予定' | '納入済み';
  original_delivery_date?: string | null; // 当初の予定日（初回登録時の delivery_date）。以後の変更では保持する
  delivered_at: string | null;
  slip_image_path: string | null;
  created_by: string | null; // 追加者（部署）: 購買課 / 総務部
  unloaded_by: string | null; // 荷下ろし者
  is_partial: boolean | null; // 一部納入（分納の途中）
  deleted?: boolean | null; // 削除済み（ソフトデリート）
  sheet_no?: string | null; // スプレッドシートの「No」（同期の照合キー）
  created_at: string;
  updated_at: string;
}

export type DeliveryInput = Omit<Delivery, 'id' | 'created_at' | 'updated_at'>;

export interface DeliverySlip {
  id: number;
  delivery_id: number;
  slip_image_path: string;
  created_at: string;
}
