// めっき予定の純ロジック（DB非依存。テストから安全に import できる）。
// めっきは業者へ「持込」→ めっき後に「引取」。1件が持込日・引取日の2つの日付を持つ。

export type PlatingStatus = '予定' | 'めっき中' | '完了';

/** 入力・保存する項目（添付Excel「予定入力」シートの入力列に対応）。 */
export interface PlatingInput {
  project_name: string;   // 物件名
  content: string;        // 部材・内容
  galvanizer: string;     // めっき業者
  dropoff_date: string | null; // 持込日 'YYYY-MM-DD'（未定なら null）
  dropoff_cert: string;   // 持込確度（空／確定／仮）
  pickup_date: string | null;  // 引取日（未定なら null）
  pickup_cert: string;    // 引取確度
  pickup_to: string;      // 引取先
  vehicle: string;        // 車両・台数
  note: string;           // 備考
}

/** サーバーにある1件。 */
export interface Plating extends PlatingInput {
  id: number;
  source: 'excel' | 'manual'; // 由来（Excel取り込み／手入力）
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

// 確度の選べる値（手入力フォーム用）。Excel も空／確定／仮 の3種だった。
export const CERTS = ['', '確定', '仮'] as const;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const isYmd = (s: unknown): s is string => typeof s === 'string' && YMD.test(s);

/** 日付から状態を決める（保存はしない）。today・各日付は 'YYYY-MM-DD'。 */
export function platingStatus(p: { dropoff_date: string | null; pickup_date: string | null }, today: string): PlatingStatus {
  if (p.pickup_date && p.pickup_date < today) return '完了';     // 引取日が過ぎた
  if (p.dropoff_date && p.dropoff_date <= today) return 'めっき中'; // 持込済みで引取前
  return '予定';
}

/** Excel再取り込みの突き合わせキー。物件名・部材・業者・持込日・引取日が同じなら同じロット。 */
export function dedupKey(p: { project_name: string; content: string; galvanizer: string; dropoff_date: string | null; pickup_date: string | null }): string {
  const t = (s: string) => (s ?? '').trim();
  return [t(p.project_name), t(p.content), t(p.galvanizer), p.dropoff_date ?? '', p.pickup_date ?? ''].join('\u0001');
}

/** 手入力・取り込みの最低限チェック。問題があれば日本語メッセージ、無ければ null。 */
export function validatePlatingInput(p: Partial<PlatingInput>): string | null {
  if (!p.project_name || !p.project_name.trim()) return '物件名を入れてください';
  for (const [k, label] of [['dropoff_date', '持込日'], ['pickup_date', '引取日']] as const) {
    const v = p[k];
    if (v != null && v !== '' && !isYmd(v)) return `${label}の日付がおかしいです（YYYY-MM-DD）`;
  }
  if (!p.dropoff_date && !p.pickup_date) return '持込日か引取日のどちらかは入れてください';
  return null;
}

/** 受け取った生データを PlatingInput に整える（文字は trim、日付は YYYY-MM-DD 以外なら null）。 */
export function coercePlatingInput(raw: Record<string, unknown>): PlatingInput {
  const s = (v: unknown) => (v == null ? '' : String(v)).trim();
  const d = (v: unknown) => { const x = s(v); return isYmd(x) ? x : null; };
  return {
    project_name: s(raw.project_name),
    content: s(raw.content),
    galvanizer: s(raw.galvanizer),
    dropoff_date: d(raw.dropoff_date),
    dropoff_cert: s(raw.dropoff_cert),
    pickup_date: d(raw.pickup_date),
    pickup_cert: s(raw.pickup_cert),
    pickup_to: s(raw.pickup_to),
    vehicle: s(raw.vehicle),
    note: s(raw.note),
  };
}

export interface PlatingChip { plating: Plating; kind: '持込' | '引取'; status: PlatingStatus }

/** その日に出すチップ（持込日＝持込、引取日＝引取）。today は状態（色）用。 */
export function chipsForDate(platings: Plating[], dateStr: string, today: string): PlatingChip[] {
  const chips: PlatingChip[] = [];
  for (const p of platings) {
    const status = platingStatus(p, today);
    if (p.dropoff_date === dateStr) chips.push({ plating: p, kind: '持込', status });
    if (p.pickup_date === dateStr) chips.push({ plating: p, kind: '引取', status });
  }
  // 完了は後ろ、次に物件名の順。
  const rank = (s: PlatingStatus) => (s === '完了' ? 1 : 0);
  chips.sort((a, b) => rank(a.status) - rank(b.status) || a.plating.project_name.localeCompare(b.plating.project_name, 'ja'));
  return chips;
}
