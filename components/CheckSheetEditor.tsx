'use client';
import { useCallback, useState } from 'react';
import InkEditor, { type Opened } from '@/components/InkEditor';
import { CHECK_FORMS, type CheckFormType, type CheckRow } from '@/lib/checkSheet';
import { askServer, strokesOf, type SavedInk } from '@/lib/inkStore';
import type { Stroke } from '@/lib/ink';
import { drawnPaper, type Paper } from '@/lib/paper';
import type { Pens } from '@/lib/pens';

// 材料入荷チェックシート。様式（鋼板用・鋼材用）を紙として敷き、その上に手書きする。1予定に1枚。

const W = 820; // 紙の幅（書き込みの座標の基準）。保存済みの書き込みの位置が変わるので、変えないこと
const A4H = Math.round((W * 297) / 210); // A4縦（210×297mm）の高さ

const PENS: Pens = {
  pen: 'ball', ball: { c: '#111111', w: 1.8 }, pencil: { c: '#3a3a3a', w: 2.2 }, marker: { c: '#ffe14d', w: 18 },
  erase: 24, whole: false, recent: [],
};

interface Props {
  deliveryId: number;
  projectName: string;
  deliveryDate: string;
  canEdit: boolean;
  onClose: () => void;
}

/** 様式を描く。A4の上から流し、下の余白は記入に使う */
function layoutForm(ctx: CanvasRenderingContext2D, type: CheckFormType): void {
  const form = CHECK_FORMS[type];
  const MX = 24; // 外枠の左右マージン
  const RIGHT = W - MX;
  const LH = 30; // 行の高さ
  const BOX = 16;
  const COLX = MX + 116; // ラベル列と内容列の境界
  const CX = COLX + 12; // 内容の左
  const CEND = RIGHT - 10; // 内容の右端（折返し基準）
  let y = 22;

  const hline = (x1: number, x2: number, yy: number, color = '#555', wdt = 1) => {
    ctx.strokeStyle = color; ctx.lineWidth = wdt;
    ctx.beginPath(); ctx.moveTo(x1, yy); ctx.lineTo(x2, yy); ctx.stroke();
  };
  const vline = (xx: number, y1: number, y2: number, color = '#555', wdt = 1) => {
    ctx.strokeStyle = color; ctx.lineWidth = wdt;
    ctx.beginPath(); ctx.moveTo(xx, y1); ctx.lineTo(xx, y2); ctx.stroke();
  };
  const uline = (x1: number, x2: number, yy: number) => hline(x1, x2, yy, '#bbb', 1);
  const text = (s: string, x: number, yy: number, color = '#333', size = 14, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = color;
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, yy);
  };
  const box = (x: number, yy: number) => {
    ctx.strokeStyle = '#333'; ctx.lineWidth = 1.2;
    ctx.strokeRect(x, yy - BOX / 2, BOX, BOX);
  };
  const measure = (s: string, size = 14) => {
    ctx.font = `${size}px sans-serif`;
    return ctx.measureText(s).width;
  };

  // タイトル
  text(`材料入荷チェックシート（${form.title}）`, W / 2, y + 8, '#111', 19, 'center');
  y += 34;

  // ヘッダ枠（左：物件名/納入日/荷受担当者、右上：材料管理者サイン欄）すべて空欄（手書き）
  const headTop = y;
  const signW = 150;
  const signX = RIGHT - signW;
  const h1 = headTop + 24;
  const h2 = h1 + LH;
  const headBot = h2 + 18;
  text('物件名', MX + 8, h1, '#444', 13);
  uline(MX + 62, 358, h1 + 10);
  text('納入日', 372, h1, '#444', 13);
  uline(424, 470, h1 + 10); text('月', 476, h1, '#444', 13);
  uline(494, 540, h1 + 10); text('日', 546, h1, '#444', 13);
  text('荷受担当者', MX + 8, h2, '#444', 13);
  uline(MX + 88, signX - 16, h2 + 10);
  // 材料管理者 サイン欄
  text('材料管理者', signX + signW / 2, headTop + 15, '#444', 12, 'center');
  hline(signX, RIGHT, headTop + 27, '#999', 1);
  // ヘッダ外枠
  ctx.strokeStyle = '#555'; ctx.lineWidth = 1.4; ctx.strokeRect(MX, headTop, RIGHT - MX, headBot - headTop);
  vline(signX, headTop, headBot);
  y = headBot;

  // 内容列に1項目を描画し、使った行数を返す（折返し対応）
  const drawContent = (row: CheckRow, topY: number, subLabel: boolean): number => {
    let cy = topY + LH / 2;
    let lines = 1;
    const indentX = subLabel ? CX + measure(row.label, 13) + 12 : CX;
    let x = CX;
    if (subLabel) { text(row.label, CX, cy, '#555', 13); x = indentX; }
    if (row.hint) { text(row.hint, x, cy, '#888', 13); x += measure(row.hint, 13) + 10; }
    if (row.boxes) {
      for (const opt of row.boxes) {
        const itemW = BOX + 6 + measure(opt, 14) + 20;
        if (x + itemW > CEND) { cy += LH; lines++; x = indentX; }
        box(x, cy);
        text(opt, x + BOX + 6, cy, '#333', 14);
        x += itemW;
      }
    }
    if (row.text) { uline(x + 4, CEND, cy + 10); }
    if (row.note) { cy += LH; lines++; text(`※ ${row.note}`, CX, cy, '#888', 12); }
    return lines;
  };

  // 本体テーブル
  const tableTop = y;
  hline(MX, RIGHT, tableTop);
  for (const row of form.rows) {
    const rowTop = y;
    if (row.sub) {
      let subY = rowTop;
      for (let i = 0; i < row.sub.length; i++) {
        const rh = drawContent(row.sub[i], subY, true) * LH;
        subY += rh;
        if (i < row.sub.length - 1) hline(COLX, RIGHT, subY, '#e5e5e5', 0.5);
      }
      const rowBot = subY;
      text(row.label, MX + 8, (rowTop + rowBot) / 2, '#444', 14); // 材質（グループ中央）
      hline(MX, RIGHT, rowBot);
      vline(MX, rowTop, rowBot); vline(COLX, rowTop, rowBot); vline(RIGHT, rowTop, rowBot);
      y = rowBot;
    } else {
      const rowBot = rowTop + drawContent(row, rowTop, false) * LH;
      text(row.label, MX + 8, (rowTop + rowBot) / 2, '#444', 13);
      hline(MX, RIGHT, rowBot);
      vline(MX, rowTop, rowBot); vline(COLX, rowTop, rowBot); vline(RIGHT, rowTop, rowBot);
      y = rowBot;
    }
  }
}

const formPaper = (type: CheckFormType): Paper =>
  drawnPaper({ w: W, h: A4H, first: A4H, pages: [{ y: 0, h: A4H }] }, { w: 210, h: 297 }, (ctx) => layoutForm(ctx, type));

type Sheet = SavedInk & { form_type: CheckFormType };

export default function CheckSheetEditor({ deliveryId, projectName, deliveryDate, canEdit, onClose }: Props) {
  const api = `/api/deliveries/${deliveryId}/check-sheet`;
  const [form, setForm] = useState<CheckFormType>('plate');
  const [switched, setSwitched] = useState<CheckFormType | null>(null); // 自分で切り替えた様式（まだ保存していない）

  const open = useCallback(async (): Promise<Opened> => {
    if (switched) return { paper: formPaper(switched), strokes: [], savedAt: null, changed: true };
    const { sheet, suggestedFormType } = await askServer<{ sheet: Sheet | null; suggestedFormType?: CheckFormType }>(api);
    const type = sheet?.form_type ?? suggestedFormType ?? 'plate';
    setForm(type);
    return { paper: formPaper(type), strokes: strokesOf(sheet), savedAt: sheet?.updated_at ?? null };
  }, [api, switched]);
  const save = useCallback(
    async (strokes: Stroke[]) => (await askServer<{ sheet: Sheet }>(api, { form_type: form, strokes })).sheet.updated_at,
    [api, form],
  );

  return (
    <InkEditor
      title="材料入荷チェックシート"
      layer="z-[60]"
      canEdit={canEdit}
      setting="pensCheck"
      base={PENS}
      stamp
      clearAsk="手書きをすべて消しますか？"
      extra={(empty) => (
        <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden flex-shrink-0" role="group" aria-label="様式">
          {(['plate', 'steel'] as const).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={form === type}
              disabled={!canEdit}
              onClick={() => {
                if (type === form || (!empty && !confirm('様式を切り替えると手書きは消えます。よろしいですか？'))) return;
                setForm(type);
                setSwitched(type);
              }}
              className={`px-2 sm:px-3 h-9 text-xs sm:text-sm whitespace-nowrap ${form === type ? 'bg-blue-50 text-blue-700 font-bold' : 'bg-white text-gray-600'}`}
            >
              {type === 'plate' ? '鋼板用' : '鋼材用'}
            </button>
          ))}
        </div>
      )}
      open={open}
      save={save}
      file={`材料入荷チェックシート_${projectName || ''}_${deliveryDate || ''}.pdf`}
      margin={8}
      printCss="@page{size:A4 portrait;margin:0}img{width:210mm;height:297mm}"
      onClose={onClose}
    />
  );
}
