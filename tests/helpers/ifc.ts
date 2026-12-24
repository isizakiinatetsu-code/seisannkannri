import type { PartTable } from '../../lib/ifcParts.ts';

/** 読みやすい形から、GLBに入っている形（文字列表＋番号）を作る */
export function table(rows: [number, Record<string, string | number>][]): PartTable {
  const s: (string | number)[] = [];
  const at = (v: string | number) => { const i = s.indexOf(v); return i < 0 ? s.push(v) - 1 : i; };
  return { p: rows.map(([g, o]) => [g, ...Object.entries(o).flatMap(([k, v]) => [at(k), at(v)])]), s };
}
