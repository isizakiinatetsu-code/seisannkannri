'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from '@/components/Icon';
import { loadPdf } from '@/lib/pdf';

// 画像・PDFをシステム内（アプリ内）で開いて、指やボタンで拡大・移動して見るビューア。
// 新しいタブにはしない（＝左上の【戻る】で戻れる）。
// PDFは pdfjs で「1ページ＝1枚の画像」に分けて縦に並べる（巨大な単一canvasにしない）。
//   → iPad/iOS の canvas サイズ上限で真っ白になるのを防ぎ、ネイティブの縦スクロールが効く。
// DXF(CAD)は DxfCadViewer を使う（このビューアでは扱わない）。

interface Props {
  url: string;
  name: string;
  isPdf: boolean;
  onClose: () => void;
  onAnnotate?: () => void; // 指定時、ツールバーに「書き込み」ボタンを出す（資料への自分用書き込み）
}

const BASE_W = 1600; // PDF各ページを描画する基準幅（論理px）。拡大しても粗くなりにくいよう少し大きめ。
const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
const clampZoom = (z: number) => Math.min(8, Math.max(1, z));

export default function MediaViewer({ url, name, isPdf, onClose, onAnnotate }: Props) {
  const containerRef = useRef<HTMLDivElement>(null); // スクロールする外枠
  const wrapperRef = useRef<HTMLDivElement>(null);   // 中身（幅を変えて拡大縮小）
  const zoomRef = useRef(1);
  const pinchRef = useRef<{ d0: number; z0: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pages, setPages] = useState<string[]>([]); // 各ページの画像URL（PDFのみ）
  const [loading, setLoading] = useState(isPdf);
  const [error, setError] = useState<string | null>(null);

  // --- PDFを「ページごとの画像」に描画する ---
  useEffect(() => {
    if (!isPdf) return;
    let alive = true;
    const created: string[] = [];
    (async () => {
      try {
        const pdf = await loadPdf(url);
        const ratio = dpr();
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = (BASE_W * ratio) / vp1.width;
          const vp = page.getViewport({ scale });
          const pc = document.createElement('canvas');
          pc.width = Math.ceil(vp.width);
          pc.height = Math.ceil(vp.height);
          const ctx = pc.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, pc.width, pc.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (!alive) return;
          const blobUrl: string = await new Promise((res) =>
            pc.toBlob((b) => res(b ? URL.createObjectURL(b) : ''), 'image/png')
          );
          if (!alive) { if (blobUrl) URL.revokeObjectURL(blobUrl); return; }
          created.push(blobUrl);
          setPages((prev) => [...prev, blobUrl]); // 描けたページから順に表示
          if (p === 1) setLoading(false);
        }
        if (alive) setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      }
    })();
    return () => { alive = false; created.forEach((u) => URL.revokeObjectURL(u)); };
  }, [isPdf, url]);

  // --- 拡大縮小は「中身の幅」を変える（＝ネイティブのスクロール範囲も一緒に広がる）---
  const fitW = () => {
    const c = containerRef.current;
    return Math.max(100, (c ? c.clientWidth : BASE_W) - 24); // 左右に少し余白
  };
  const applyWidth = () => {
    const w = wrapperRef.current;
    if (w) w.style.width = `${Math.round(fitW() * zoomRef.current)}px`;
  };

  // 焦点(fx,fy=画面座標)を保ったままズーム。省略時は表示領域の中央。
  const zoomTo = (z: number, fx?: number, fy?: number) => {
    const c = containerRef.current, w = wrapperRef.current;
    if (!c || !w) return;
    z = clampZoom(z);
    const rect = c.getBoundingClientRect();
    const px = (fx ?? rect.left + c.clientWidth / 2) - rect.left;
    const py = (fy ?? rect.top + c.clientHeight / 2) - rect.top;
    const contentX = c.scrollLeft + px;
    const contentY = c.scrollTop + py;
    const k = z / zoomRef.current;
    zoomRef.current = z;
    applyWidth(); // 幅は同期的に反映されるので、直後のスクロール調整が正しく効く
    c.scrollLeft = contentX * k - px;
    c.scrollTop = contentY * k - py;
    setZoom(Math.round(z * 10) / 10);
  };
  const zoomBy = (f: number) => zoomTo(Math.round(zoomRef.current * f * 10) / 10);
  const resetView = () => {
    const c = containerRef.current;
    zoomRef.current = 1;
    applyWidth();
    if (c) { c.scrollLeft = 0; c.scrollTop = 0; }
    setZoom(1);
  };

  // 初期化・画面サイズ変化で中身幅を合わせる
  useEffect(() => {
    applyWidth();
    const c = containerRef.current;
    if (!c || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => applyWidth());
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { applyWidth(); /* ページが増えたら幅を再適用 */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages.length]);

  // --- タッチ: 1本指=ネイティブスクロール、2本指=ピンチ拡大（passive:falseで自前処理）---
  useEffect(() => {
    const c = containerRef.current;
    if (!c) return;
    const dist = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) pinchRef.current = { d0: dist(e.touches[0], e.touches[1]), z0: zoomRef.current };
    };
    const onMove = (e: TouchEvent) => {
      const g = pinchRef.current;
      if (g && e.touches.length >= 2) {
        e.preventDefault(); // 2本指のときだけ標準動作を止めてピンチズーム
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        zoomTo(g.z0 * (dist(e.touches[0], e.touches[1]) / g.d0), mx, my);
      }
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) pinchRef.current = null; };
    c.addEventListener('touchstart', onStart, { passive: true });
    c.addEventListener('touchmove', onMove, { passive: false });
    c.addEventListener('touchend', onEnd, { passive: true });
    c.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      c.removeEventListener('touchstart', onStart);
      c.removeEventListener('touchmove', onMove);
      c.removeEventListener('touchend', onEnd);
      c.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onWheel(e: React.WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return; // 通常ホイールはネイティブスクロールに任せる
    e.preventDefault();
    zoomTo(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY);
  }

  const btn = 'inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap flex-shrink-0';

  return (
    <div className="fixed inset-0 z-[70] bg-gray-100 flex flex-col" style={{ WebkitUserSelect: 'none', userSelect: 'none' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <button onClick={onClose} className={btn}><Icon name="chevron-left" size={16} /> 戻る</button>
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button className={`${btn} !hidden sm:!inline-flex`} onClick={() => zoomBy(1 / 1.25)} aria-label="縮小">−</button>
          <button className={btn} onClick={resetView} title="元の大きさに戻す">{Math.round(zoom * 100)}%</button>
          <button className={`${btn} !hidden sm:!inline-flex`} onClick={() => zoomBy(1.25)} aria-label="拡大">＋</button>
          {onAnnotate && (
            <button
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 rounded-lg text-sm text-white font-medium whitespace-nowrap"
              style={{ background: 'var(--accent-blue)' }}
              onClick={onAnnotate}
            >
              <Icon name="edit" size={15} /> 書き込み
            </button>
          )}
          <a href={url} download={name} className={btn} title="保存"><Icon name="download" size={15} /><span className="hidden sm:inline">保存</span></a>
        </div>
      </div>

      <div
        ref={containerRef}
        className="flex-1 overflow-auto"
        style={{ touchAction: 'pan-x pan-y', WebkitOverflowScrolling: 'touch' }}
        onWheel={onWheel}
      >
        {error ? (
          <div className="text-red-600 mt-10 text-sm text-center px-4">表示できませんでした。「保存」でダウンロードしてご確認ください。</div>
        ) : (
          <div ref={wrapperRef} className="relative bg-white shadow" style={{ margin: '12px auto' }}>
            {isPdf ? (
              <>
                {pages.map((src, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={src} alt={`${name} ${i + 1}ページ`} className="block w-full h-auto" style={{ marginTop: i === 0 ? 0 : 12 }} />
                ))}
                {loading && (
                  <div className="flex items-center justify-center text-gray-400 gap-2 py-16">
                    <Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...
                  </div>
                )}
              </>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={name} className="block w-full h-auto" />
            )}
          </div>
        )}
      </div>
      <div className="flex-shrink-0 text-center text-xs text-gray-400 py-1 bg-white border-t">1本指で上下にスクロール／2本指でピンチ拡大</div>
    </div>
  );
}
