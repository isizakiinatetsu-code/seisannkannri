'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from '@/components/Icon';

// 画像・PDF・DXFをシステム内（アプリ内）で開いて、指やボタンで拡大・移動して見るビューア。
// 新しいタブにはしない（＝閉じるで戻れる）。
// - PDF: pdfjs で全ページを1枚のキャンバスに描画。
// - DXF: dxf ライブラリでSVGに変換して表示（ベクターなので拡大しても綺麗）。

type Kind = 'image' | 'pdf' | 'dxf';

interface Props {
  url: string;
  name: string;
  kind: Kind;
  onClose: () => void;
}

const BASE_W = 1200; // 描画の基準幅（論理px）
const dpr = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

export default function MediaViewer({ url, name, kind, onClose }: Props) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgHostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const gestureRef = useRef<
    | { mode: 'pan'; sx: number; sy: number; tx0: number; ty0: number }
    | { mode: 'pinch'; d0: number; s0: number; tx0: number; ty0: number; rl: number; rt: number; plx: number; ply: number }
    | null
  >(null);
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(kind !== 'image');
  const [error, setError] = useState<string | null>(null);
  const [svg, setSvg] = useState<string>('');

  // PDF: 全ページを縦に並べて1枚のキャンバスに描画
  useEffect(() => {
    if (kind !== 'pdf') return;
    let alive = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        const pdf = await pdfjs.getDocument(url).promise;
        const ratio = dpr();
        const gap = 12;
        const infos: { ph: number }[] = [];
        let totalH = 0;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const vp = page.getViewport({ scale: 1 });
          const ph = (BASE_W * vp.height) / vp.width;
          infos.push({ ph });
          totalH += ph;
        }
        const h = Math.round(totalH + gap * (pdf.numPages - 1));
        const canvas = canvasRef.current;
        if (!canvas || !alive) return;
        canvas.width = BASE_W * ratio;
        canvas.height = h * ratio;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let y = 0;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = (BASE_W * ratio) / vp1.width;
          const vp = page.getViewport({ scale });
          const pc = document.createElement('canvas');
          pc.width = Math.ceil(vp.width);
          pc.height = Math.ceil(vp.height);
          await page.render({ canvasContext: pc.getContext('2d')!, viewport: vp }).promise;
          if (!alive) return;
          ctx.drawImage(pc, 0, Math.round(y * ratio), BASE_W * ratio, Math.round(infos[p - 1].ph * ratio));
          y += infos[p - 1].ph + gap;
        }
        if (alive) setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      }
    })();
    return () => { alive = false; };
  }, [kind, url]);

  // DXF: SVGに変換
  useEffect(() => {
    if (kind !== 'dxf') return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('読み込みに失敗しました');
        const text = await res.text();
        const { Helper } = await import('dxf');
        const out = new Helper(text).toSVG();
        if (!alive) return;
        setSvg(out);
        setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      }
    })();
    return () => { alive = false; };
  }, [kind, url]);

  // 生成したSVGを画面幅に合わせる（固定width/heightを外してviewBoxで拡縮）
  useEffect(() => {
    if (kind !== 'dxf' || !svg) return;
    const host = svgHostRef.current;
    const el = host?.querySelector('svg');
    if (el) {
      el.removeAttribute('width');
      el.removeAttribute('height');
      el.style.width = '100%';
      el.style.height = 'auto';
      el.style.display = 'block';
      el.style.background = '#ffffff';
    }
  }, [kind, svg]);

  const applyView = () => {
    const w = wrapperRef.current;
    if (!w) return;
    const v = viewRef.current;
    w.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
  };
  const resetView = () => { viewRef.current = { scale: 1, tx: 0, ty: 0 }; applyView(); setZoom(1); };
  const zoomBy = (f: number) => {
    const v = viewRef.current;
    v.scale = Math.min(8, Math.max(1, Math.round(v.scale * f * 10) / 10));
    if (v.scale <= 1) { v.tx = 0; v.ty = 0; }
    applyView();
    setZoom(v.scale);
  };
  const dist = (a: React.Touch, b: React.Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches;
    if (t.length >= 2) {
      const w = wrapperRef.current;
      if (!w) return;
      const r = w.getBoundingClientRect();
      const mx = (t[0].clientX + t[1].clientX) / 2;
      const my = (t[0].clientY + t[1].clientY) / 2;
      const v = viewRef.current;
      gestureRef.current = {
        mode: 'pinch', d0: dist(t[0], t[1]), s0: v.scale, tx0: v.tx, ty0: v.ty,
        rl: r.left, rt: r.top, plx: (mx - r.left) / v.scale, ply: (my - r.top) / v.scale,
      };
    } else if (t.length === 1 && viewRef.current.scale > 1) {
      const v = viewRef.current;
      gestureRef.current = { mode: 'pan', sx: t[0].clientX, sy: t[0].clientY, tx0: v.tx, ty0: v.ty };
    }
  }
  function onTouchMove(e: React.TouchEvent) {
    const g = gestureRef.current;
    if (!g) return;
    const t = e.touches;
    const v = viewRef.current;
    if (g.mode === 'pinch' && t.length >= 2) {
      const mx = (t[0].clientX + t[1].clientX) / 2;
      const my = (t[0].clientY + t[1].clientY) / 2;
      const s1 = Math.min(8, Math.max(1, (g.s0 * dist(t[0], t[1])) / g.d0));
      v.scale = s1;
      v.tx = g.tx0 + (mx - s1 * g.plx) - g.rl;
      v.ty = g.ty0 + (my - s1 * g.ply) - g.rt;
      applyView();
    } else if (g.mode === 'pan' && t.length === 1) {
      v.tx = g.tx0 + (t[0].clientX - g.sx);
      v.ty = g.ty0 + (t[0].clientY - g.sy);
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
  function onWheel(e: React.WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  }

  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700';

  return (
    <div className="fixed inset-0 z-[70] bg-gray-100 flex flex-col" style={{ WebkitUserSelect: 'none', userSelect: 'none' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <Icon name="document" size={18} className="text-gray-500 flex-shrink-0" />
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <div className="ml-auto flex items-center gap-2">
          <button className={btn} onClick={() => zoomBy(1 / 1.25)} aria-label="縮小">−</button>
          <button className={btn} onClick={resetView}>{Math.round(zoom * 100)}%</button>
          <button className={btn} onClick={() => zoomBy(1.25)} aria-label="拡大">＋</button>
          <a href={url} download={name} className={btn}><Icon name="download" size={15} /> 保存</a>
          <button onClick={onClose} className={btn}><Icon name="close" size={15} /> 閉じる</button>
        </div>
      </div>

      <div
        className="flex-1 overflow-auto p-4 flex justify-center items-start"
        style={{ touchAction: 'none' }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onWheel={onWheel}
      >
        {error ? (
          <div className="text-red-600 mt-10 text-sm">表示できませんでした。「保存」でダウンロードしてご確認ください。</div>
        ) : (
          <div ref={wrapperRef} className="relative bg-white shadow" style={{ maxWidth: '100%', width: BASE_W, transformOrigin: '0 0', willChange: 'transform' }}>
            {kind === 'pdf' && (
              <>
                <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} />
                {loading && <div className="absolute inset-0 flex items-center justify-center text-gray-400 gap-2 bg-white/70"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>}
              </>
            )}
            {kind === 'dxf' && (
              <>
                <div ref={svgHostRef} className="w-full min-h-[200px]" dangerouslySetInnerHTML={{ __html: svg }} />
                {loading && <div className="absolute inset-0 flex items-center justify-center text-gray-400 gap-2 bg-white/70"><Icon name="spinner" size={24} className="animate-spin" /> DXFを読み込み中...</div>}
              </>
            )}
            {kind === 'image' && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={name} className="block" style={{ width: '100%', height: 'auto' }} />
            )}
          </div>
        )}
      </div>
      <div className="flex-shrink-0 text-center text-xs text-gray-400 py-1 bg-white border-t">指2本でピンチ拡大／1本で移動（拡大中）</div>
    </div>
  );
}
