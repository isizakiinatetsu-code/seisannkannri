'use client';
import { useEffect, useRef, useState } from 'react';
import type { DxfViewer as DxfViewerType } from 'dxf-viewer';
import Icon from '@/components/Icon';

// DXFを本物のCADビューア（dxf-viewer / WebGL）でシステム内表示する。
// - 背景は黒（CAD標準）。線・文字はCADの色のまま表示。
// - 指のピンチで拡大、1本指のドラッグで移動。PCはホイールで拡大・ドラッグで移動。
// - 「測る」で2点をタップして距離(mm)を計測できる。
// - 文字・寸法は日本語対応フォント(IPAexゴシック)で表示する。

interface Props {
  url: string;
  name: string;
  onClose: () => void;
}

interface MPoint { cx: number; cy: number; dx: number; dy: number }

// 日本語CADのDXFは文字コードが Shift-JIS のことが多く、UTF-8で読むと日本語が化ける。
// ファイルの $DWGCODEPAGE とバイト列から文字コードを自動判定する。
async function detectEncoding(url: string): Promise<string> {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const bytes = new Uint8Array(buf);
    // ヘッダの $DWGCODEPAGE を確認（例: ANSI_932 = Shift-JIS）
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 16000)));
    const m = head.match(/\$DWGCODEPAGE\s*[\r\n]+\s*3\s*[\r\n]+\s*([A-Za-z0-9_-]+)/);
    if (m) {
      const cp = m[1].toUpperCase();
      if (cp.includes('932')) return 'shift_jis';
      if (cp.includes('936')) return 'gbk';
      if (cp.includes('949')) return 'euc-kr';
      if (cp.includes('950')) return 'big5';
      if (cp.includes('UTF') || cp.includes('65001')) return 'utf-8';
    }
    // 判定できなければ: UTF-8として厳密に読めるか試し、ダメなら Shift-JIS とみなす
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return 'utf-8';
    } catch {
      return 'shift_jis';
    }
  } catch {
    return 'utf-8';
  }
}

export default function DxfCadViewer({ url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<DxfViewerType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [points, setPoints] = useState<MPoint[]>([]);

  useEffect(() => {
    let alive = true;
    let viewer: DxfViewerType | null = null;
    (async () => {
      try {
        const mod = await import('dxf-viewer');
        const encoding = await detectEncoding(url); // Shift-JIS等を自動判定
        if (!alive || !hostRef.current) return;
        viewer = new mod.DxfViewer(hostRef.current, { autoResize: true, retainParsedDxf: true, fileEncoding: encoding });
        viewer.SetClearColor(0x000000); // 背景を黒（CAD標準）に
        viewerRef.current = viewer;
        // 文字・寸法を表示するため日本語対応フォントを読み込む。失敗しても図形は出す。
        try {
          await viewer.Load({ url, fonts: ['/fonts/ipaexg.ttf'] });
        } catch {
          if (!alive) { viewer.Destroy(); return; }
          await viewer.Load({ url, fonts: null });
        }
        if (!alive) { viewer.Destroy(); return; }
        try {
          const dxf = viewer.GetDxf() as { entities?: unknown[] } | null;
          setCount(dxf?.entities?.length ?? null);
        } catch { /* 図形数は任意 */ }
        setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      }
    })();
    return () => {
      alive = false;
      if (viewer) { try { viewer.Destroy(); } catch { /* ignore */ } }
      viewerRef.current = null;
    };
  }, [url]);

  function fitView() {
    const v = viewerRef.current;
    if (!v) return;
    const b = v.GetBounds();
    const o = v.GetOrigin();
    if (b) v.FitView(b.minX - o.x, b.maxX - o.x, b.minY - o.y, b.maxY - o.y);
  }

  function toggleMeasure() {
    setPoints([]);
    setMeasuring((m) => !m);
  }

  function onMeasureTap(e: React.MouseEvent | React.TouchEvent) {
    const v = viewerRef.current;
    if (!v) return;
    let clientX: number, clientY: number;
    if ('changedTouches' in e) {
      const t = e.changedTouches[0];
      clientX = t.clientX; clientY = t.clientY;
    } else {
      clientX = e.clientX; clientY = e.clientY;
    }
    const canvas = v.GetCanvas();
    const r = canvas.getBoundingClientRect();
    const cx = clientX - r.left;
    const cy = clientY - r.top;
    const scene = v.CanvasToSceneCoord(cx, cy);
    const o = v.GetOrigin();
    const p: MPoint = { cx, cy, dx: scene.x + o.x, dy: scene.y + o.y };
    setPoints((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
  }

  const distance = points.length === 2
    ? Math.hypot(points[1].dx - points[0].dx, points[1].dy - points[0].dy)
    : null;

  // 管理システム仕様: ネイビーヘッダー＋白系の半透明ボタン（アプリのヘッダーと統一）
  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-white/30 text-sm bg-white/15 text-white hover:bg-white/25 transition-colors';
  const btnOn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-white/60 text-sm bg-white text-[#0d2c66] font-bold';

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg-app, #f3f4f6)' }}>
      <div className="flex-shrink-0 px-3 py-2 flex items-center gap-2 text-white" style={{ background: '#0d2c66' }}>
        <button onClick={onClose} className={btn}><Icon name="chevron-left" size={15} /> 戻る</button>
        <Icon name="document" size={18} className="text-white/70 flex-shrink-0" />
        <span className="font-bold text-sm text-white truncate">{name}</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[11px] text-white/60 hidden lg:inline">ピンチ/ホイール=拡大　ドラッグ=移動</span>
          {count !== null && <span className="text-[11px] text-white/70 bg-white/10 px-2 py-0.5 rounded-full">図形 {count.toLocaleString()}</span>}
          <button onClick={toggleMeasure} className={measuring ? btnOn : btn}>測る</button>
          <button className={btn} onClick={fitView}>全体</button>
          <a href={url} download={name} className={btn}><Icon name="download" size={15} /> 保存</a>
        </div>
      </div>

      <div className="flex-1 relative min-h-0 bg-black">
        {/* dxf-viewer がこの中に canvas を作る。サイズ確定のため absolute で親いっぱいに。 */}
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />

        {/* 計測モード: 上に透明レイヤーを重ねてタップ点を取る（この間は移動/拡大は止まる） */}
        {measuring && !loading && !error && (
          <div
            className="absolute inset-0 cursor-crosshair"
            style={{ touchAction: 'none' }}
            onClick={onMeasureTap}
            onTouchEnd={onMeasureTap}
          >
            <svg className="absolute inset-0 w-full h-full pointer-events-none">
              {points.map((p, i) => (
                <circle key={i} cx={p.cx} cy={p.cy} r={5} fill="#f59e0b" stroke="#fff" strokeWidth={1.5} />
              ))}
              {points.length === 2 && (
                <line x1={points[0].cx} y1={points[0].cy} x2={points[1].cx} y2={points[1].cy} stroke="#f59e0b" strokeWidth={2} strokeDasharray="6 4" />
              )}
            </svg>
          </div>
        )}

        {measuring && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-4 bg-white text-gray-800 text-sm rounded-xl px-4 py-2.5 shadow-lg border border-gray-200 flex items-center gap-3">
            {distance !== null
              ? <span>距離 <b className="text-lg" style={{ color: 'var(--accent-blue)' }}>{Math.round(distance).toLocaleString()}</b> mm<span className="text-gray-400 text-xs ml-1">（図面寸法）</span></span>
              : <span className="text-gray-500">{points.length === 0 ? '1点目をタップ' : '2点目をタップ'}</span>}
            <button onClick={() => setPoints([])} className="text-xs font-medium px-2 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">やり直す</button>
          </div>
        )}

        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-300 gap-2">
            <Icon name="spinner" size={24} className="animate-spin" /> CADデータを読み込み中...
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-red-400 gap-2 text-sm px-4 text-center">
            表示できませんでした。「ダウンロード」でCADソフトで開いてください。
            <span className="text-xs text-gray-500 break-all">{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
