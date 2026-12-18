'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import { CHECK_FORMS, type CheckFormType, type CheckRow } from '@/lib/checkSheet';
import Icon from '@/components/Icon';

// 材料入荷チェックシートの手書きエディタ。
// - 背景キャンバス(bg)に様式フォームを描画（消えない）、前面キャンバス(ink)に手書き。
// - Apple Pencil(pen) と マウスで描ける。指(touch)は無視＝手をついて書ける(palm rejection)。
// - ペン色3・太さ3・消しゴム・戻す・全消し・石﨑印・保存・PDF・印刷。
// - 手書きはストローク(JSON)で保存し、再び開いて追記・修正できる。

const W = 820; // 論理幅（描画座標の基準）。実表示はCSSで伸縮。
const COLORS = [
  { key: '#111111', label: '黒' },
  { key: '#c0392b', label: '赤' },
  { key: '#1f6fb0', label: '青' },
];
// ボールペン想定の細めの線幅（論理px, A4幅820基準。1px≈0.26mm）。
const WIDTHS = [
  { w: 1, label: '極細' },
  { w: 1.8, label: '細' },
  { w: 2.8, label: '中' },
  { w: 4, label: '太' },
];

type Stroke =
  | { t: 'p' | 'e'; c: string; w: number; pts: [number, number][] }
  | { t: 's'; x: number; y: number };

// 画面の解像度（最大2倍まで）。キャンバスを鮮明に描くため。
const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

// A4縦（210×297mm）の高さ。紙の様式と同じ用紙サイズに統一する。
const A4H = Math.round((W * 297) / 210); // ≈ 1160

interface Props {
  deliveryId: number;
  projectName: string;
  deliveryDate: string;
  canEdit: boolean;
  onClose: () => void;
}

// 様式フォームを bg キャンバスに描画し、全体の高さ(px)を返す。
function layoutForm(ctx: CanvasRenderingContext2D, type: CheckFormType, draw: boolean): number {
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
    if (!draw) return;
    ctx.strokeStyle = color; ctx.lineWidth = wdt;
    ctx.beginPath(); ctx.moveTo(x1, yy); ctx.lineTo(x2, yy); ctx.stroke();
  };
  const vline = (xx: number, y1: number, y2: number, color = '#555', wdt = 1) => {
    if (!draw) return;
    ctx.strokeStyle = color; ctx.lineWidth = wdt;
    ctx.beginPath(); ctx.moveTo(xx, y1); ctx.lineTo(xx, y2); ctx.stroke();
  };
  const uline = (x1: number, x2: number, yy: number) => hline(x1, x2, yy, '#bbb', 1);
  const text = (s: string, x: number, yy: number, color = '#333', size = 14, align: CanvasTextAlign = 'left') => {
    if (!draw) return;
    ctx.fillStyle = color;
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, yy);
  };
  const box = (x: number, yy: number) => {
    if (!draw) return;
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
  if (draw) { ctx.strokeStyle = '#555'; ctx.lineWidth = 1.4; ctx.strokeRect(MX, headTop, RIGHT - MX, headBot - headTop); }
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
  return y + 24;
}

export default function CheckSheetEditor({
  deliveryId, projectName, deliveryDate, canEdit, onClose,
}: Props) {
  const bgRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const curRef = useRef<Stroke | null>(null);
  const dirtyRef = useRef(false);
  // 指での拡大・移動（ピンチズーム/パン）。用紙(wrapper)をCSS transformで拡大する。
  const wrapperRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const gestureRef = useRef<
    | { mode: 'pan'; sx: number; sy: number; tx0: number; ty0: number }
    | { mode: 'pinch'; d0: number; s0: number; tx0: number; ty0: number; rl: number; rt: number; plx: number; ply: number }
    | null
  >(null);
  const [zoom, setZoom] = useState(1);

  const [formType, setFormType] = useState<CheckFormType>('plate');
  const [color, setColor] = useState('#111111');
  const [width, setWidth] = useState(1.8);
  const [mode, setMode] = useState<'pen' | 'erase' | 'stamp'>('pen');
  const [height, setHeight] = useState(A4H);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // 既存シートの読み込み＋様式の自動選択
  useEffect(() => {
    let alive = true;
    fetch(`/api/deliveries/${deliveryId}/check-sheet`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d?.sheet) {
          setFormType(d.sheet.form_type as CheckFormType);
          const s = d.sheet.strokes;
          strokesRef.current = Array.isArray(s) ? s : [];
          if (d.sheet.updated_at) setSavedAt(d.sheet.updated_at);
        } else if (d?.suggestedFormType) {
          setFormType(d.suggestedFormType as CheckFormType);
        }
      })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [deliveryId]);

  // 手書き（前面キャンバス）の再描画。drawBg から呼ぶため先に宣言する。
  const redrawInk = useCallback(() => {
    const ink = inkRef.current;
    if (!ink) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    const ratio = dpr();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, ink.width, ink.height);
    for (const s of strokesRef.current) {
      if (s.t === 's') {
        drawStamp(ctx, s.x, s.y);
        continue;
      }
      ctx.globalCompositeOperation = s.t === 'e' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = s.c;
      ctx.lineWidth = s.w;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      s.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      if (s.pts.length === 1) { ctx.lineTo(s.pts[0][0] + 0.1, s.pts[0][1] + 0.1); }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }, []);

  // 背景フォームの描画（様式変更時・初期）
  const drawBg = useCallback(() => {
    const bg = bgRef.current;
    if (!bg) return;
    // 用紙はA4縦に固定（紙の様式と同じ）。中身は上から流し、下の余白は記入スペースになる。
    const h = A4H;
    setHeight(h);
    const ratio = dpr();
    bg.width = W * ratio;
    bg.height = h * ratio;
    const ink = inkRef.current;
    if (ink) { ink.width = W * ratio; ink.height = h * ratio; }
    const ctx = bg.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, h);
    layoutForm(ctx, formType, true);
    redrawInk();
  }, [formType, redrawInk]);

  useEffect(() => { if (!loading) drawBg(); }, [loading, drawBg]);

  function toLogical(e: React.PointerEvent): [number, number] {
    const rect = inkRef.current!.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * W, ((e.clientY - rect.top) / rect.height) * height];
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!canEdit) return;
    if (e.pointerType === 'touch') return; // 指・手のひらは無視
    const [x, y] = toLogical(e);
    if (mode === 'stamp') {
      strokesRef.current.push({ t: 's', x, y });
      dirtyRef.current = true;
      setMode('pen');
      redrawInk();
      return;
    }
    inkRef.current!.setPointerCapture(e.pointerId);
    curRef.current = { t: mode === 'erase' ? 'e' : 'p', c: color, w: mode === 'erase' ? 20 : width, pts: [[x, y]] };
    strokesRef.current.push(curRef.current);
    dirtyRef.current = true;
    redrawInk();
  }
  function onPointerMove(e: React.PointerEvent) {
    const cur = curRef.current;
    if (!cur || cur.t === 's') return;
    const [x, y] = toLogical(e);
    cur.pts.push([x, y]);
    redrawInk();
  }
  function onPointerUp() { curRef.current = null; }

  // --- 指での拡大・移動（ピンチズーム/パン）。Apple Pencilの手書きとは別系統 ---
  const applyView = () => {
    const w = wrapperRef.current;
    if (!w) return;
    const v = viewRef.current;
    w.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
  };
  const resetView = () => { viewRef.current = { scale: 1, tx: 0, ty: 0 }; applyView(); setZoom(1); };
  const zoomBy = (f: number) => {
    const v = viewRef.current;
    v.scale = Math.min(4, Math.max(1, Math.round(v.scale * f * 10) / 10));
    if (v.scale <= 1) { v.tx = 0; v.ty = 0; }
    applyView();
    setZoom(v.scale);
  };
  const touchDist = (a: React.Touch, b: React.Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  // GoodNotes流：Apple Pencil(stylus)は常に手書き（移動・拡大しない）。てのひら等の
  // 大きな接触は無視。指＝移動(拡大中のみ)・2本指＝ピンチ拡大。
  const isStylus = (t: React.Touch) => (t as unknown as { touchType?: string }).touchType === 'stylus';
  const isPalm = (t: React.Touch) => {
    const r = Math.max((t as unknown as { radiusX?: number }).radiusX ?? 0, (t as unknown as { radiusY?: number }).radiusY ?? 0);
    return r > 45;
  };
  // 指だけを取り出す（Pencilのタッチ・てのひらは除外）
  const fingersOf = (list: React.TouchList): React.Touch[] => {
    const out: React.Touch[] = [];
    for (let i = 0; i < list.length; i++) { const t = list[i]; if (!isStylus(t) && !isPalm(t)) out.push(t); }
    return out;
  };
  function onTouchStart(e: React.TouchEvent) {
    // Pencilで手書き中は指操作を一切受け付けない（画面を動かさない）
    if (curRef.current) { gestureRef.current = null; return; }
    const f = fingersOf(e.touches);
    if (f.length >= 2) {
      const w = wrapperRef.current;
      if (!w) return;
      const r = w.getBoundingClientRect();
      const mx = (f[0].clientX + f[1].clientX) / 2;
      const my = (f[0].clientY + f[1].clientY) / 2;
      const v = viewRef.current;
      gestureRef.current = {
        mode: 'pinch', d0: touchDist(f[0], f[1]), s0: v.scale, tx0: v.tx, ty0: v.ty,
        rl: r.left, rt: r.top, plx: (mx - r.left) / v.scale, ply: (my - r.top) / v.scale,
      };
    } else if (f.length === 1 && viewRef.current.scale > 1) {
      // 拡大中のみ1本指で移動（等倍のときは何もしない）
      const v = viewRef.current;
      gestureRef.current = { mode: 'pan', sx: f[0].clientX, sy: f[0].clientY, tx0: v.tx, ty0: v.ty };
    }
  }
  function onTouchMove(e: React.TouchEvent) {
    const g = gestureRef.current;
    if (!g) return;
    // 手書きが始まったら移動・拡大を止める
    if (curRef.current) { gestureRef.current = null; return; }
    const f = fingersOf(e.touches);
    const v = viewRef.current;
    if (g.mode === 'pinch' && f.length >= 2) {
      const mx = (f[0].clientX + f[1].clientX) / 2;
      const my = (f[0].clientY + f[1].clientY) / 2;
      const s1 = Math.min(4, Math.max(1, (g.s0 * touchDist(f[0], f[1])) / g.d0));
      v.scale = s1;
      v.tx = g.tx0 + (mx - s1 * g.plx) - g.rl;
      v.ty = g.ty0 + (my - s1 * g.ply) - g.rt;
      applyView();
    } else if (g.mode === 'pan' && f.length === 1) {
      v.tx = g.tx0 + (f[0].clientX - g.sx);
      v.ty = g.ty0 + (f[0].clientY - g.sy);
      applyView();
    }
  }
  function onTouchEnd(e: React.TouchEvent) {
    gestureRef.current = null;
    if (e.touches.length === 0) {
      const v = viewRef.current;
      if (v.scale <= 1.01) { viewRef.current = { scale: 1, tx: 0, ty: 0 }; applyView(); }
      setZoom(Math.round(viewRef.current.scale * 10) / 10);
    }
  }

  function undo() { strokesRef.current.pop(); redrawInk(); dirtyRef.current = true; }
  function clearAll() {
    if (!strokesRef.current.length) return;
    if (!confirm('手書きをすべて消しますか？')) return;
    strokesRef.current = [];
    redrawInk();
    dirtyRef.current = true;
  }

  function switchForm(t: CheckFormType) {
    if (t === formType) return;
    if (strokesRef.current.length && !confirm('様式を切り替えると手書きは消えます。よろしいですか？')) return;
    strokesRef.current = [];
    dirtyRef.current = true;
    setFormType(t);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/deliveries/${deliveryId}/check-sheet`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ form_type: formType, strokes: strokesRef.current }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        dirtyRef.current = false;
        setSavedAt(d?.sheet?.updated_at ?? new Date().toISOString());
      } else {
        alert(d?.error ?? '保存に失敗しました');
      }
    } catch {
      alert('保存に失敗しました。通信環境を確認してください。');
    } finally {
      setSaving(false);
    }
  }

  // 背景＋手書きを1枚に合成した画像(dataURL)を作る
  function composite(): string | null {
    const bg = bgRef.current, ink = inkRef.current;
    if (!bg || !ink) return null;
    const out = document.createElement('canvas');
    out.width = bg.width;
    out.height = bg.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bg, 0, 0);
    ctx.drawImage(ink, 0, 0);
    return out.toDataURL('image/png');
  }

  async function downloadPdf() {
    const dataUrl = composite();
    if (!dataUrl) return;
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 8;
    const maxW = pageW - margin * 2;
    const ratio = maxW / W;
    const imgH = height * ratio;
    doc.addImage(dataUrl, 'PNG', margin, margin, maxW, Math.min(imgH, pageH - margin * 2));
    doc.save(`材料入荷チェックシート_${projectName || ''}_${deliveryDate || ''}.pdf`);
  }

  function print() {
    const dataUrl = composite();
    if (!dataUrl) return;
    // 画面遷移すると（iPadで）編集画面に戻れなくなるため、新しいウィンドウは開かず
    // 非表示のiframeで印刷する。印刷ダイアログを閉じればそのまま編集画面に戻る。
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(iframe);
    const idoc = iframe.contentWindow?.document;
    if (!idoc) { iframe.remove(); return; }
    let done = false;
    const cleanup = () => { if (!done) { done = true; setTimeout(() => iframe.remove(), 500); } };
    const go = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    };
    idoc.open();
    idoc.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>材料入荷チェックシート</title>` +
      `<style>@page{size:A4 portrait;margin:0}html,body{margin:0}img{width:210mm;height:297mm;display:block}</style>` +
      `</head><body><img src="${dataUrl}"/></body></html>`,
    );
    idoc.close();
    const img = idoc.querySelector('img');
    if (img && !img.complete) {
      img.onload = go;
      img.onerror = cleanup;
    } else {
      go();
    }
  }

  function handleClose() {
    if (dirtyRef.current && !confirm('保存していない手書きがあります。閉じますか？')) return;
    onClose();
  }

  const toolBtn = (active: boolean) =>
    `inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm ${active ? 'bg-blue-50 border-blue-500 text-blue-700' : 'border-gray-300 text-gray-700 bg-white'}`;

  return (
    <div
      className="fixed inset-0 z-[60] bg-gray-100 flex flex-col"
      style={{ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
    >
      {/* ツールバー */}
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2 flex-wrap">
        <div className="flex gap-1">
          <button className={toolBtn(formType === 'plate')} onClick={() => switchForm('plate')}>鋼板用</button>
          <button className={toolBtn(formType === 'steel')} onClick={() => switchForm('steel')}>鋼材用</button>
        </div>
        <span className="w-px h-6 bg-gray-300" />
        <span className="text-xs text-gray-500">色</span>
        {COLORS.map((c) => (
          <button
            key={c.key}
            aria-label={c.label}
            onClick={() => { setColor(c.key); setMode('pen'); }}
            className={`w-7 h-7 rounded-full border-2 ${color === c.key && mode === 'pen' ? 'border-blue-500' : 'border-gray-200'}`}
            style={{ background: c.key }}
          />
        ))}
        <span className="text-xs text-gray-500 ml-1">太さ</span>
        {WIDTHS.map((x) => (
          <button key={x.w} onClick={() => setWidth(x.w)} className={toolBtn(width === x.w)}>{x.label}</button>
        ))}
        <span className="w-px h-6 bg-gray-300" />
        <button className={toolBtn(mode === 'pen')} onClick={() => setMode('pen')}><Icon name="edit" size={16} /> ペン</button>
        <button className={toolBtn(mode === 'erase')} onClick={() => setMode('erase')}>消しゴム</button>
        <button className={toolBtn(mode === 'stamp')} onClick={() => setMode('stamp')}>石﨑印</button>
        <button className={toolBtn(false)} onClick={undo}><Icon name="undo" size={16} /> 戻す</button>
        <button className={toolBtn(false)} onClick={clearAll}>全消し</button>
        <span className="w-px h-6 bg-gray-300" />
        <button className={toolBtn(false)} onClick={() => zoomBy(1 / 1.25)} aria-label="縮小">−</button>
        <button className={toolBtn(zoom > 1)} onClick={resetView}>{Math.round(zoom * 100)}%</button>
        <button className={toolBtn(false)} onClick={() => zoomBy(1.25)} aria-label="拡大">＋</button>
        <div className="ml-auto flex items-center gap-2">
          {savedAt && !saving && <span className="text-xs text-gray-400">保存済み</span>}
          {canEdit && (
            <button onClick={save} disabled={saving} className="inline-flex items-center gap-1 px-4 py-2 rounded-lg text-white text-sm font-bold disabled:opacity-50" style={{ background: 'var(--success, #16a34a)' }}>
              <Icon name={saving ? 'spinner' : 'check'} size={16} className={saving ? 'animate-spin' : ''} /> {saving ? '保存中...' : '保存'}
            </button>
          )}
          <button onClick={downloadPdf} className={toolBtn(false)}><Icon name="document" size={16} /> PDF</button>
          <button onClick={print} className={toolBtn(false)}>印刷</button>
          <button onClick={handleClose} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-gray-700 bg-white text-sm"><Icon name="close" size={16} /> 閉じる</button>
        </div>
      </div>

      {mode === 'stamp' && <div className="flex-shrink-0 bg-blue-50 text-blue-700 text-sm text-center py-1">押したい場所をタップしてください</div>}

      {/* キャンバス領域。指でピンチ拡大(2本)・移動(1本)、Apple Pencilで手書き。 */}
      <div
        className="flex-1 overflow-hidden p-4 flex justify-center items-start"
        style={{ touchAction: 'none' }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        {loading ? (
          <div className="text-gray-400 flex items-center gap-2 mt-10"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>
        ) : (
          <div
            ref={wrapperRef}
            className="relative bg-white shadow"
            style={{ width: '100%', maxWidth: 820, transformOrigin: '0 0', willChange: 'transform' }}
          >
            <canvas ref={bgRef} style={{ width: '100%', height: 'auto', display: 'block' }} />
            <canvas
              ref={inkRef}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair', WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// 石﨑の電子印（Claude作成の印鑑風。赤い丸＋縦書き「石」「﨑」）
function drawStamp(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.21);
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#c0392b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 19px "Yu Mincho", "Hiragino Mincho ProN", serif';
  ctx.fillText('石', 0, -10);
  ctx.fillText('﨑', 0, 12);
  ctx.restore();
}
