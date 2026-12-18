'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import Icon from '@/components/Icon';

// 納入伝票（原本）への手書き書き込みエディタ。
// - 背景キャンバス(bg)に伝票の原本（写真 or PDFの各ページ）を描画、前面(ink)に手書き。
// - Apple Pencilで手書き、指でピンチ拡大・移動（GoodNotes流）、指は手書きしない。
// - ペン色3・太さ4・消しゴム・戻す・全消し・石﨑印・保存・PDF・印刷。
// - 手書きはストローク(JSON)で保存し、再び開いて追記・修正できる（伝票1枚1レコード）。

const W = 1000; // 論理幅（描画座標の基準）。高さは原本の比率から決める。実表示はCSSで伸縮。
const COLORS = [
  { key: '#111111', label: '黒' },
  { key: '#c0392b', label: '赤' },
  { key: '#1f6fb0', label: '青' },
];
const WIDTHS = [
  { w: 1, label: '極細' },
  { w: 1.8, label: '細' },
  { w: 2.8, label: '中' },
  { w: 4, label: '太' },
];

type Stroke =
  | { t: 'p' | 'e'; c: string; w: number; pts: [number, number][] }
  | { t: 's'; x: number; y: number };

const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

interface Props {
  slipId: number;
  canEdit: boolean;
  onClose: () => void;
}

const isPdfPath = (p: string) => /\.pdf(\?|$)/i.test(p);

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// 原本（写真 or PDF）を1枚のオフスクリーンキャンバスに描画し、論理高さとともに返す。
async function renderBackground(path: string): Promise<{ canvas: HTMLCanvasElement; h: number }> {
  const ratio = dpr();
  if (!isPdfPath(path)) {
    const img = await loadImage(path);
    const h = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
    const off = document.createElement('canvas');
    off.width = W * ratio;
    off.height = h * ratio;
    const c = off.getContext('2d')!;
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, off.width, off.height);
    c.drawImage(img, 0, 0, off.width, off.height);
    return { canvas: off, h };
  }
  // PDF: 各ページを縦に並べて1枚に描画
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument(path).promise;
  const gap = 10; // ページ間の余白（論理px）
  const pages: { index: number; ph: number }[] = [];
  let totalH = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const ph = (W * vp1.height) / vp1.width;
    pages.push({ index: p, ph });
    totalH += ph;
  }
  const h = Math.max(1, Math.round(totalH + gap * (pdf.numPages - 1)));
  const off = document.createElement('canvas');
  off.width = W * ratio;
  off.height = h * ratio;
  const c = off.getContext('2d')!;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, off.width, off.height);
  let y = 0;
  for (const info of pages) {
    const page = await pdf.getPage(info.index);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = (W * ratio) / vp1.width;
    const vp = page.getViewport({ scale });
    const pc = document.createElement('canvas');
    pc.width = Math.ceil(vp.width);
    pc.height = Math.ceil(vp.height);
    await page.render({ canvasContext: pc.getContext('2d')!, viewport: vp }).promise;
    c.drawImage(pc, 0, Math.round(y * ratio), W * ratio, Math.round(info.ph * ratio));
    y += info.ph + gap;
  }
  return { canvas: off, h };
}

// 石﨑の電子印（赤い丸＋縦書き「石」「﨑」）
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

export default function SlipAnnotator({ slipId, canEdit, onClose }: Props) {
  const bgRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const bgImgRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const curRef = useRef<Stroke | null>(null);
  const dirtyRef = useRef(false);
  // 指での拡大・移動
  const wrapperRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const gestureRef = useRef<
    | { mode: 'pan'; sx: number; sy: number; tx0: number; ty0: number }
    | { mode: 'pinch'; d0: number; s0: number; tx0: number; ty0: number; rl: number; rt: number; plx: number; ply: number }
    | null
  >(null);
  const [zoom, setZoom] = useState(1);

  const [color, setColor] = useState('#c0392b');
  const [width, setWidth] = useState(2.8);
  const [mode, setMode] = useState<'pen' | 'erase' | 'stamp'>('pen');
  const [height, setHeight] = useState(1200);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // 伝票の原本＋保存済み手書きの読み込み
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/slips/${slipId}/annotation`, { cache: 'no-store' });
        const d = await res.json();
        if (!res.ok) throw new Error(d?.error || '読み込みに失敗しました');
        if (!alive) return;
        const path: string = d.slip.slip_image_path;
        const { canvas, h } = await renderBackground(path);
        if (!alive) return;
        bgImgRef.current = canvas;
        const s = d.annotation?.strokes;
        strokesRef.current = Array.isArray(s) ? s : [];
        if (d.annotation?.updated_at) setSavedAt(d.annotation.updated_at);
        setHeight(h);
        setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      }
    })();
    return () => { alive = false; };
  }, [slipId]);

  const redrawInk = useCallback(() => {
    const ink = inkRef.current;
    if (!ink) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    const ratio = dpr();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, ink.width, ink.height);
    for (const s of strokesRef.current) {
      if (s.t === 's') { drawStamp(ctx, s.x, s.y); continue; }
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

  // 背景（原本）の描画
  const drawBg = useCallback(() => {
    const bg = bgRef.current;
    const off = bgImgRef.current;
    if (!bg || !off) return;
    const ratio = dpr();
    bg.width = W * ratio;
    bg.height = height * ratio;
    const ink = inkRef.current;
    if (ink) { ink.width = W * ratio; ink.height = height * ratio; }
    const ctx = bg.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, height);
    ctx.drawImage(off, 0, 0, W, height);
    redrawInk();
  }, [height, redrawInk]);

  useEffect(() => { if (!loading && !error) drawBg(); }, [loading, error, drawBg]);

  function toLogical(e: React.PointerEvent): [number, number] {
    const rect = inkRef.current!.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * W, ((e.clientY - rect.top) / rect.height) * height];
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!canEdit) return;
    if (e.pointerType === 'touch') return; // 指・手のひらは手書きしない
    const [x, y] = toLogical(e);
    if (mode === 'stamp') {
      strokesRef.current.push({ t: 's', x, y });
      dirtyRef.current = true;
      setMode('pen');
      redrawInk();
      return;
    }
    inkRef.current!.setPointerCapture(e.pointerId);
    curRef.current = { t: mode === 'erase' ? 'e' : 'p', c: color, w: mode === 'erase' ? 24 : width, pts: [[x, y]] };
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

  // --- 指での拡大・移動（GoodNotes流。Pencilは常に手書き、手のひらは無視）---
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
  const isStylus = (t: React.Touch) => (t as unknown as { touchType?: string }).touchType === 'stylus';
  const isPalm = (t: React.Touch) => {
    const r = Math.max((t as unknown as { radiusX?: number }).radiusX ?? 0, (t as unknown as { radiusY?: number }).radiusY ?? 0);
    return r > 45;
  };
  const fingersOf = (list: React.TouchList): React.Touch[] => {
    const out: React.Touch[] = [];
    for (let i = 0; i < list.length; i++) { const t = list[i]; if (!isStylus(t) && !isPalm(t)) out.push(t); }
    return out;
  };
  function onTouchStart(e: React.TouchEvent) {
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
      const v = viewRef.current;
      gestureRef.current = { mode: 'pan', sx: f[0].clientX, sy: f[0].clientY, tx0: v.tx, ty0: v.ty };
    }
  }
  function onTouchMove(e: React.TouchEvent) {
    const g = gestureRef.current;
    if (!g) return;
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
    if (!confirm('書き込みをすべて消しますか？')) return;
    strokesRef.current = [];
    redrawInk();
    dirtyRef.current = true;
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/slips/${slipId}/annotation`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strokes: strokesRef.current }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        dirtyRef.current = false;
        setSavedAt(d?.annotation?.updated_at ?? new Date().toISOString());
      } else {
        alert(d?.error ?? '保存に失敗しました');
      }
    } catch {
      alert('保存に失敗しました。通信環境を確認してください。');
    } finally {
      setSaving(false);
    }
  }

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
    // 用紙は原本の縦横比に合わせる（幅210mm固定・高さは比率）
    const pageH = Math.round((210 * height) / W);
    const doc = new jsPDF({ unit: 'mm', format: [210, pageH], orientation: pageH >= 210 ? 'portrait' : 'landscape' });
    doc.addImage(dataUrl, 'PNG', 0, 0, 210, pageH);
    doc.save(`納入伝票_書き込み_${slipId}.pdf`);
  }

  function print() {
    const dataUrl = composite();
    if (!dataUrl) return;
    // 画面遷移しないよう非表示iframeで印刷する。
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(iframe);
    const idoc = iframe.contentWindow?.document;
    if (!idoc) { iframe.remove(); return; }
    let done = false;
    const cleanup = () => { if (!done) { done = true; setTimeout(() => iframe.remove(), 500); } };
    const go = () => { try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); } finally { cleanup(); } };
    idoc.open();
    idoc.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>納入伝票</title>` +
      `<style>@page{margin:8mm}html,body{margin:0}img{width:100%;display:block}</style>` +
      `</head><body><img src="${dataUrl}"/></body></html>`,
    );
    idoc.close();
    const img = idoc.querySelector('img');
    if (img && !img.complete) { img.onload = go; img.onerror = cleanup; } else { go(); }
  }

  function handleClose() {
    if (dirtyRef.current && !confirm('保存していない書き込みがあります。閉じますか？')) return;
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
        <span className="font-bold text-sm text-gray-700 mr-1">伝票に書き込み</span>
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
        ) : error ? (
          <div className="text-red-600 mt-10">{error}</div>
        ) : (
          <div
            ref={wrapperRef}
            className="relative bg-white shadow"
            style={{ width: '100%', maxWidth: W, transformOrigin: '0 0', willChange: 'transform' }}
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
