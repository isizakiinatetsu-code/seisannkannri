// 「予定入力」シートのグリッド（parseSheetGrid の結果）を、保存できる PlatingInput[] に変換する。
// 見出し行を名前で探し、入力列（A〜K相当）だけを拾う。L以降の自動計算列は見出しに無いので自然に無視される。
import { excelSerialToYmd, type Cell } from './platingXlsx.ts';
import { isYmd, validatePlatingInput, type PlatingInput } from './plating.ts';

// 見出し照合用に、空白・中点・丸括弧を取り除いて比べる。
const norm = (s: string) => s.replace(/[\s　・･()（）]/g, '');

// 入力列 → 保存項目の対応（見出しの表記ゆれを alias で吸収。normした完全一致）。
const HEADER_FIELDS: { field: keyof PlatingInput; aliases: string[] }[] = [
  { field: 'project_name', aliases: ['物件名'] },
  { field: 'content', aliases: ['部材内容', '部材', '内容'] },
  { field: 'galvanizer', aliases: ['めっき業者', 'メッキ業者', '業者'] },
  { field: 'dropoff_date', aliases: ['持込日', '持ち込み日'] },
  { field: 'dropoff_cert', aliases: ['持込確度', '持ち込み確度'] },
  { field: 'pickup_date', aliases: ['引取日', '引き取り日'] },
  { field: 'pickup_cert', aliases: ['引取確度', '引き取り確度'] },
  { field: 'pickup_to', aliases: ['引取先', '引き取り先', '引取り先'] },
  { field: 'vehicle', aliases: ['車両台数', '車両', '台数'] },
  { field: 'note', aliases: ['備考'] },
];

// セルを日付文字列 'YYYY-MM-DD' か null に。数値はExcelシリアル、文字列は 2026/5/1 等も受ける。
function toYmd(cell: Cell, date1904: boolean): string | null {
  if (cell == null || cell === '') return null;
  if (typeof cell === 'number') return excelSerialToYmd(cell, date1904);
  const s = String(cell).trim();
  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isYmd(s) ? s : null;
}

const text = (c: Cell) => (c == null ? '' : String(c)).trim();

export interface ImportResult {
  rows: PlatingInput[]; // 取り込める行
  skipped: number;      // 物件名はあるが日付がどちらも無い等でスキップした行数
}

/** グリッド → PlatingInput[]。opts.date1904 はブック全体の日付方式（既定1900）。 */
export function rowsToPlatings(grid: Cell[][], opts: { date1904?: boolean } = {}): ImportResult {
  const date1904 = !!opts.date1904;
  // 見出し行：物件名 と 持込日 を両方含む行。
  let h = -1;
  for (let i = 0; i < grid.length; i++) {
    const keys = grid[i].map((c) => (typeof c === 'string' ? norm(c) : ''));
    if (keys.includes('物件名') && keys.includes('持込日')) { h = i; break; }
  }
  if (h < 0) return { rows: [], skipped: 0 };

  // 列マップ（左の列を優先）。
  const colOf = {} as Partial<Record<keyof PlatingInput, number>>;
  grid[h].forEach((c, idx) => {
    if (typeof c !== 'string') return;
    const key = norm(c);
    for (const { field, aliases } of HEADER_FIELDS) {
      if (colOf[field] == null && aliases.includes(key)) { colOf[field] = idx; break; }
    }
  });
  const cellAt = (row: Cell[], field: keyof PlatingInput): Cell => {
    const idx = colOf[field];
    return idx == null ? null : (row[idx] ?? null);
  };

  const rows: PlatingInput[] = [];
  let skipped = 0;
  for (let i = h + 1; i < grid.length; i++) {
    const row = grid[i];
    const project = text(cellAt(row, 'project_name'));
    if (!project) break; // 物件名が空＝表の終わり
    const input: PlatingInput = {
      project_name: project,
      content: text(cellAt(row, 'content')),
      galvanizer: text(cellAt(row, 'galvanizer')),
      dropoff_date: toYmd(cellAt(row, 'dropoff_date'), date1904),
      dropoff_cert: text(cellAt(row, 'dropoff_cert')),
      pickup_date: toYmd(cellAt(row, 'pickup_date'), date1904),
      pickup_cert: text(cellAt(row, 'pickup_cert')),
      pickup_to: text(cellAt(row, 'pickup_to')),
      vehicle: text(cellAt(row, 'vehicle')),
      note: text(cellAt(row, 'note')),
    };
    if (validatePlatingInput(input)) { skipped++; continue; } // 日付が両方無い等は取り込まない
    rows.push(input);
  }
  return { rows, skipped };
}
