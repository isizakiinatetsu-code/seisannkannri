// deliveries 一覧(GET)のフィルタ条件を、パラメータ化された1本のSQLに変換する。
// raw pg には PostgREST のような1000行上限が無いので、ページングせず全件返る。

// フリー検索で横断する文字列列。
const FREE_COLS = [
  'project_name',
  'item',
  'specification',
  'vendor',
  'unload_location',
  'notes',
  'order_number',
  'storage_location',
];

export interface DeliveriesQueryParams {
  q?: string | null;
  project_name?: string | null;
  item?: string | null;
  vendor?: string | null;
  unload_location?: string | null;
  status?: string | null;
  // 納入伝票の有無で絞る。'yes'=伝票あり / 'no'=伝票なし / null=絞らない。
  // 発注書(order_)・荷下ろし写真(recv_)は伝票に数えず、納入伝票(slip_)だけで判定する。
  hasSlip?: 'yes' | 'no' | string | null;
  date_from?: string | null;
  date_to?: string | null;
  month?: string | null; // YYYY-MM
  excludeDeleted?: boolean;
  implStartDate: string; // 運用開始日（これより前は常に出さない）
}

// ILIKE パターンの特殊文字をエスケープ（\ % _ を無効化し、ユーザー入力をリテラル扱いにする）。
function escapeLike(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

// YYYY-MM の翌月1日を返す。
function nextMonthFirst(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m >= 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export function buildDeliveriesQuery(p: DeliveriesQueryParams): {
  sql: string;
  values: unknown[];
} {
  const where: string[] = [];
  const values: unknown[] = [];
  // 値を1つ積んで $n プレースホルダを返す。
  const bind = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };
  const ilike = (col: string, raw: string) =>
    `${col} ILIKE ${bind(`%${escapeLike(raw)}%`)} ESCAPE '\\'`;

  const q = p.q ? p.q.trim() : '';
  if (q) {
    // 同じパターンを各列に適用（プレースホルダは列ごとに積む）。
    where.push(`(${FREE_COLS.map((c) => ilike(c, q)).join(' OR ')})`);
  }
  if (p.project_name) where.push(ilike('project_name', p.project_name));
  if (p.item) where.push(ilike('item', p.item));
  if (p.vendor) where.push(ilike('vendor', p.vendor));
  if (p.unload_location) where.push(ilike('unload_location', p.unload_location));
  if (p.status) where.push(`status = ${bind(p.status)}`);

  // 納入伝票の有無。納入伝票は delivery_slips のうちファイル名が slip_ で始まるものだけ
  // （order_=発注書 / recv_=荷下ろし写真 は除く）。伝票ギャラリーと同じ判定にそろえる。
  if (p.hasSlip === 'yes' || p.hasSlip === 'no') {
    const neg = p.hasSlip === 'no' ? 'not ' : '';
    where.push(
      `${neg}exists (select 1 from delivery_slips s ` +
        `where s.delivery_id = deliveries.id and s.slip_image_path ~ '/slip_[^/]*$')`,
    );
  }

  // 運用開始日より前には遡らない。date_from が開始日より後なら、そちらを下限にする。
  const floor =
    p.date_from && p.date_from > p.implStartDate ? p.date_from : p.implStartDate;
  where.push(`delivery_date >= ${bind(floor)}`);
  if (p.date_to) where.push(`delivery_date <= ${bind(p.date_to)}`);
  if (p.month) {
    where.push(`delivery_date >= ${bind(`${p.month}-01`)}`);
    where.push(`delivery_date < ${bind(nextMonthFirst(p.month))}`);
  }
  if (p.excludeDeleted) where.push('deleted = false');

  const sql =
    `select * from deliveries where ${where.join(' and ')}` +
    ' order by delivery_date asc, delivery_time asc nulls last, id asc';
  return { sql, values };
}

// 二重登録の判定SQL。キー=納入予定日＋物件名＋品目＋業者名＋内容・規格＋降し場所。
// （降し場所が違えば別便＝重複扱いしない。重複チェック画面と同じ考え方にそろえる）
// 削除済み(deleted=true)は数えない（削除した予定と同じ内容の再登録を誤警告しない）。
export function buildDuplicateQuery(p: {
  delivery_date: string;
  project_name: string;
  item: string;
  vendor: string;
  specification: string | null | undefined;
  unload_location: string | null | undefined;
}): { sql: string; values: unknown[] } {
  const values: unknown[] = [];
  const bind = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };
  const specEmpty = p.specification == null || p.specification === '';
  const where = [
    `delivery_date = ${bind(p.delivery_date)}`,
    `project_name = ${bind(p.project_name)}`,
    `item = ${bind(p.item)}`,
    `vendor = ${bind(p.vendor)}`,
    specEmpty ? 'specification is null' : `specification = ${bind(p.specification)}`,
    `unload_location = ${bind(p.unload_location ?? '')}`,
    'deleted is not true',
  ];
  const sql = `select id, status from deliveries where ${where.join(' and ')} limit 1`;
  return { sql, values };
}
