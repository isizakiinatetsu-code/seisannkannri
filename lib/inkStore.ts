import type { Stroke } from './ink.ts';

// 書き込みの読み込みと保存（資料・伝票・チェックシートで共通）。

/** サーバーに保存されている書き込み */
export interface SavedInk { strokes: Stroke[]; updated_at: string }

/** body があれば保存、なければ読み込み。うまくいかないときは、サーバーの案内文で失敗させる */
export async function askServer<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? { cache: 'no-store' } : {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => null);
  if (!res.ok || !d) throw new Error(d?.error ?? (body === undefined ? '読み込みに失敗しました' : '保存に失敗しました'));
  return d as T;
}

export const strokesOf = (saved: SavedInk | null | undefined): Stroke[] => (Array.isArray(saved?.strokes) ? saved.strokes : []);
