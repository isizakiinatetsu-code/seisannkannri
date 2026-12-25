// 材料入荷チェックシートの様式定義と、品目→様式の判定。
// 紙の様式（鋼板用・鋼材用）をスキャンから書き起こしたもの。手書きキャンバスの
// 背景フォーム描画と、品目による自動選択に使う。UI・API・PDFで共有する。

export type CheckFormType = 'plate' | 'steel';

// 1行（左の見出し＋選択肢/記入欄）。材質のように複数行に分かれるものは sub を使う。
export interface CheckRow {
  label: string;
  boxes?: string[]; // □つきの選択肢
  text?: boolean; // 記入欄（下線）を置く
  hint?: string; // 記入欄の行内ラベル（例「工区・節」）
  note?: string; // ※注記（下の行）
  sub?: CheckRow[]; // 複数行（材質など）
}

export interface CheckForm {
  title: string; // 「鋼板」「鋼材」
  rows: CheckRow[];
}

// 材質は両様式で共通。
const MATERIAL: CheckRow = {
  label: '材質',
  sub: [
    { label: '識別表示', boxes: ['有', '無'] },
    { label: 'サムスチールチェッカーで確認', boxes: ['済'] },
    { label: '一般構造用圧延鋼材', boxes: ['SS400'] },
    { label: '溶接構造用圧延鋼材', boxes: ['SM490A'] },
    { label: '建築構造用圧延鋼材', boxes: ['SN400B', 'SN490B', 'SN400C', 'SN490C'] },
    { label: 'その他', text: true },
  ],
};

export const CHECK_FORMS: Record<CheckFormType, CheckForm> = {
  plate: {
    title: '鋼板',
    rows: [
      { label: '発注先', boxes: ['三重鋼業', '加藤工業', '中央スチール', '鈴鹿スチール'] },
      { label: '発注内容', text: true, hint: '工区・節' },
      { label: '規格', boxes: ['高炉', '電炉', '高規格電炉'] },
      MATERIAL,
      { label: '孔', boxes: ['キリ孔', 'レーザー'], note: 'レーザー孔の場合、溶損部を含む孔の確認' },
      { label: '発注枚数', boxes: ['完納', '不足有'] },
      { label: '開先状況', boxes: ['良好', '不良', '開先不可箇所あり'] },
      { label: 'ショット', boxes: ['有', '無'] },
      { label: '曲げ精度', boxes: ['良好', '不良'], note: '曲げ箇所にノッチはないか' },
      { label: 'その他', text: true },
    ],
  },
  steel: {
    title: '鋼材',
    rows: [
      { label: '本数', boxes: ['完納', '不足有'] },
      { label: '荷受状況', boxes: ['写真', 'ステンシル', 'その他'] },
      { label: '規格', boxes: ['高炉', '電炉', '高規格電炉'] },
      MATERIAL,
      { label: '変形', boxes: ['無', '歪み', '曲がり', '笠折れ'] },
      { label: '傷', boxes: ['無', '母材欠損', 'クランプ傷・あて傷'] },
      { label: '寸法(抜き取り)', boxes: ['梁せい', '長さ', 'フランジ厚', 'ウェブ厚'] },
      {
        label: '加工前',
        boxes: [
          '継手基準図', 'NCデータ', '切断明細', '取合せシート', 'キリ径', 'めっき',
          '梁貫通', '仮設孔', '実測孔', 'フランジ勾配', '孔の偏芯(上下左右)',
          '機械加工不可角度部材', '開先ガス加工',
        ],
      },
      { label: 'その他', text: true },
    ],
  },
};

// 品目→様式の初期割り当て（UIで手動切替も可）。
const STEEL_ITEMS = new Set([
  '鋼材', 'ロール材', '市中材', '注文材', '二次部材', '一次加工品', '副資材',
]);
const PLATE_ITEMS = new Set(['型板', 'スプライス', 'ブレース', 'ハイベース']);

/** 品目から様式を返す。該当なし（シート不要）は null。 */
export function formTypeForItem(item: string | null | undefined): CheckFormType | null {
  if (!item) return null;
  if (STEEL_ITEMS.has(item)) return 'steel';
  if (PLATE_ITEMS.has(item)) return 'plate';
  return null;
}

/** 文字列が有効な様式か。API入力の検証用。 */
export function isCheckFormType(v: unknown): v is CheckFormType {
  return v === 'plate' || v === 'steel';
}
