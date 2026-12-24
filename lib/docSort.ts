// 資料・IFCの一覧の並び替え。パソコンのフォルダと同じ感覚で選べるようにする。

export type SortKey = 'new' | 'old' | 'name' | 'name-desc' | 'kind' | 'kind-desc' | 'size' | 'size-desc';

export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'new', label: '新しい順' },
  { key: 'old', label: '古い順' },
  { key: 'name', label: '名前順' },
  { key: 'name-desc', label: '名前の逆順' },
  { key: 'kind', label: '種類順' },
  { key: 'kind-desc', label: '種類の逆順' },
  { key: 'size', label: '小さい順' },
  { key: 'size-desc', label: '大きい順' },
];

/** 一覧の見出しを押したときの並び順。同じ見出しをもう一度押すと逆になる。日時とサイズは、新しい・大きいほうから */
export const COLUMN_SORTS = { name: ['name', 'name-desc'], at: ['new', 'old'], kind: ['kind', 'kind-desc'], size: ['size-desc', 'size'] } as const satisfies Record<string, readonly SortKey[]>;
export const nextSort = (column: keyof typeof COLUMN_SORTS, now: SortKey): SortKey => COLUMN_SORTS[column][now === COLUMN_SORTS[column][0] ? 1 : 0];

/** 端末に覚えた値を確かめる関数を作る（知らない値なら既定の並び順） */
export const sortKeyOr = (fallback: SortKey) => (saved: unknown): SortKey =>
  SORTS.find((s) => s.key === saved)?.key ?? fallback;

// 「図2」→「図10」のように数字は大きさで比べ、全角・半角や大文字・小文字の違いは同じとみなす
const byName = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
const compareName = (a: string, b: string) => byName.compare(a.normalize('NFKC'), b.normalize('NFKC'));

export function sortItems<T>(items: readonly T[], key: SortKey, of: (item: T) => { name: string; at: string | null; kind?: string; size?: number | null }): T[] {
  const rows = items.map((item) => ({ item, ...of(item) }));
  const compareTime = (a: string | null, b: string | null) => {
    if (a === b) return 0;
    if (!a || !b) return a ? -1 : 1; // 日時のないものは、どちらの順でも最後
    return (a < b ? -1 : 1) * (key === 'new' ? -1 : 1);
  };
  rows.sort((a, b) => {
    if (key === 'name-desc') return compareName(b.name, a.name);
    const down = key.endsWith('-desc') ? -1 : 1;
    const first = key.startsWith('kind') ? (a.kind ?? '').localeCompare(b.kind ?? '') * down
      : key.startsWith('size') ? ((a.size ?? 0) - (b.size ?? 0)) * down
      : key === 'name' ? 0 : compareTime(a.at, b.at);
    return first || compareName(a.name, b.name);
  });
  return rows.map((r) => r.item);
}

/** いちばん新しい日時（どれも無ければ null）。日時は同じ書き方（ISO形式）なので文字のまま比べられる */
export function latest(times: readonly (string | null | undefined)[]): string | null {
  return times.reduce<string | null>((max, t) => (t && (!max || t > max) ? t : max), null);
}
