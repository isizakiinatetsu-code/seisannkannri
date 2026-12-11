import { createClient, SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY が設定されていません');
    }
    client = createClient(url, key, {
      auth: { persistSession: false },
    });
  }
  return client;
}

// 型は lib/types.ts に集約した。既存の import 経路（@/lib/supabase）を保つため再エクスポートする。
export type { Delivery, DeliveryInput, DeliverySlip } from './types';
