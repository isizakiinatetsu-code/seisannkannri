import type { Stroke } from './ink.ts';
import { bake } from './inkErase.ts';

// 書き込みの読み込みと保存（ファイル・伝票・チェックシートで共通）。

/** サーバーに保存されている書き込み */
export interface SavedInk { strokes: Stroke[]; updated_at: string; updated_by?: string | null }
/** 書き込みの2枚。shared: みんなに見える「共有」 / own: 自分だけに見える「個人」 */
export type Sheet = 'shared' | 'own';
export type Sheets = Record<Sheet, SavedInk | null>;
export const SHEET_LABEL: Record<Sheet, string> = { shared: '共有', own: '個人' };

/** サーバーが受け付けなかった。now は、ほかの人が先に保存していたときの、今の内容 */
class Refused extends Error {
  now?: SavedInk | null;
  constructor(message: string, now?: SavedInk | null) { super(message); this.now = now; }
}

/** body があれば保存、なければ読み込み。うまくいかないときは、サーバーの案内文で失敗させる */
export async function askServer<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? { cache: 'no-store' } : {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => null);
  if (!res.ok || !d) throw new Refused(d?.error ?? (body === undefined ? '読み込みに失敗しました' : '保存に失敗しました'), res.status === 409 ? d?.now : undefined);
  return d as T;
}

export const strokesOf = (saved: SavedInk | null | undefined): Stroke[] => (Array.isArray(saved?.strokes) ? saved.strokes : []);

/** 最初に開くほう。共有があれば共有、無ければ個人 */
export const firstSheet = (s: Sheets, mayShare: boolean): Sheet => (strokesOf(s.shared).length ? 'shared' : strokesOf(s.own).length ? 'own' : mayShare ? 'shared' : 'own');

/** もとが同じ2つの書き込みを1つにする。theirs に、base から mine までに増えた分を足し、消した分を消す（同じ物は二重にしない） */
export function mergeInk(base: readonly Stroke[], mine: readonly Stroke[], theirs: readonly Stroke[]): Stroke[] {
  const ids = (list: readonly Stroke[]) => new Set(list.map((s) => JSON.stringify(s)));
  const before = ids(base), now = ids(mine), there = ids(theirs);
  return [
    ...theirs.filter((s) => { const id = JSON.stringify(s); return now.has(id) || !before.has(id); }),
    ...mine.filter((s) => { const id = JSON.stringify(s); return !before.has(id) && !there.has(id); }),
  ];
}

/**
 * いま見えている書き込み(mine)を、to のほうへ保存する。from は開いていたほう。
 * もう片方へ保存するときは、そこに前からある書き込みを残して足す。
 * 開いている間にほかの人（ほかの端末）が保存していたら、その分も残して合わせる。
 */
export async function saveSheet(url: string, sheets: Sheets, from: Sheet, to: Sheet, mine: Stroke[]): Promise<SavedInk> {
  let there = sheets[to];
  const same = from === to, base = same ? strokesOf(there) : [], own = same ? mine : bake(mine);
  let strokes = same ? mine : mergeInk([], own, bake(strokesOf(there)));
  for (let tries = 0; ; tries++) {
    try {
      const { saved } = await askServer<{ saved: Omit<SavedInk, 'strokes'> }>(url, { to, strokes, since: there?.updated_at ?? null });
      return { ...saved, strokes };
    } catch (e) {
      if (!(e instanceof Refused) || e.now === undefined || tries >= 4) throw e;
      there = e.now;
      strokes = mergeInk(base, own, strokesOf(there));
    }
  }
}
