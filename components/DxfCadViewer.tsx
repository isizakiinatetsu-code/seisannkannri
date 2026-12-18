'use client';
import { useEffect, useRef, useState } from 'react';
import type { DxfViewer as DxfViewerType } from 'dxf-viewer';
import Icon from '@/components/Icon';

// DXFを本物のCADビューア（dxf-viewer / WebGL）でシステム内表示する。
// - 指のピンチで拡大、1本指のドラッグで移動（OrbitControlsのタッチ対応）。
// - PCはホイールで拡大、ドラッグで移動。
// - 背景は白・線は濃色（紙図面として見やすいよう色補正）。
// 文字・寸法は日本語対応フォント(IPAexゴシック)で表示する。

interface Props {
  url: string;
  name: string;
  onClose: () => void;
}

export default function DxfCadViewer({ url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<DxfViewerType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let viewer: DxfViewerType | null = null;
    (async () => {
      try {
        const mod = await import('dxf-viewer');
        if (!alive || !hostRef.current) return;
        viewer = new mod.DxfViewer(hostRef.current, { autoResize: true });
        viewer.SetClearColor(0xffffff); // 背景を白にして線を濃色へ補正
        viewerRef.current = viewer;
        // 文字・寸法を表示するため日本語対応フォント(IPAexゴシック)を読み込む。
        // 失敗しても図形だけは出るよう、フォント無しで再試行する。
        try {
          await viewer.Load({ url, fonts: ['/fonts/ipaexg.ttf'] });
        } catch {
          if (!alive) { viewer.Destroy(); return; }
          await viewer.Load({ url, fonts: null });
        }
        if (!alive) { viewer.Destroy(); return; }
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

  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700';

  return (
    <div className="fixed inset-0 z-[70] bg-gray-100 flex flex-col">
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <Icon name="document" size={18} className="text-gray-500 flex-shrink-0" />
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <span className="text-[11px] text-gray-400 hidden sm:inline">CAD表示（DXF）</span>
        <div className="ml-auto flex items-center gap-2">
          <button className={btn} onClick={fitView}>全体表示</button>
          <a href={url} download={name} className={btn}><Icon name="download" size={15} /> 保存</a>
          <button onClick={onClose} className={btn}><Icon name="close" size={15} /> 閉じる</button>
        </div>
      </div>

      <div className="flex-1 relative min-h-0">
        {/* dxf-viewer がこの中に canvas を作る。サイズ確定のため absolute で親いっぱいに。 */}
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />
        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400 gap-2 bg-white/70">
            <Icon name="spinner" size={24} className="animate-spin" /> CADデータを読み込み中...
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-red-600 gap-2 text-sm px-4 text-center">
            表示できませんでした。「保存」でダウンロードしてCADで開いてください。
            <span className="text-xs text-gray-400 break-all">{error}</span>
          </div>
        )}
      </div>
      <div className="flex-shrink-0 text-center text-xs text-gray-400 py-1 bg-white border-t">指2本でピンチ拡大／1本で移動・PCはホイールで拡大</div>
    </div>
  );
}
