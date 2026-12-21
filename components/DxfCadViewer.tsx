'use client';
import { useEffect, useRef, useState } from 'react';
import type { DxfViewer as DxfViewerType } from 'dxf-viewer';
import Icon from '@/components/Icon';

// DXFを本物のCADビューア（dxf-viewer / WebGL）でシステム内表示する。
// デザインはこのアプリの画像/PDFビューア(MediaViewer)と同じ作法に揃える。
// - 指のピンチで拡大、1本指のドラッグで移動。PCはホイールで拡大・ドラッグで移動。
// - 「測る」で2点をタップして距離(mm)を計測できる。
// - 文字・寸法は日本語対応フォント(IPAexゴシック)で表示。文字コードは自動判定。

interface Props {
  url: string;
  name: string;
  onClose: () => void;
}

interface MPoint { cx: number; cy: number; dx: number; dy: number; snapped?: boolean }

// 日本語CADのDXFは文字コードが Shift-JIS のことが多く、UTF-8で読むと日本語が化ける。
// ファイルの $DWGCODEPAGE とバイト列から文字コードを自動判定する。
function detectEncodingFromBytes(bytes: Uint8Array): string {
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
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'shift_jis';
  }
}

// ＠フォント(縦書き)のTEXTを、1文字ずつ上から縦に積んだ通常TEXTへ変換する。
// dxf-viewer は「＠フォント＝縦書き」の約束を解釈できず、横書きのまま回転させて
// 文字が重なってしまうため、読み込み前に図形化しておく（印鑑の名前など）。
function transformVerticalText(dxfText: string): string | null {
  const lines = dxfText.split(/\r\n|\r|\n/);
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);

  // ＠フォントのスタイル名を集める
  const vStyles = new Set<string>();
  let inStyle = false, sName: string | null = null, sFont: string | null = null;
  for (const [c, v] of pairs) {
    const vt = (v ?? '').trim();
    if (c === '0') {
      if (inStyle && sName && sFont && sFont.startsWith('@')) vStyles.add(sName);
      inStyle = vt === 'STYLE'; sName = null; sFont = null; continue;
    }
    if (inStyle) { if (c === '2') sName = vt; if (c === '3') sFont = vt; }
  }
  if (vStyles.size === 0) return null;

  const out: [string, string][] = [];
  let converted = 0, i = 0;
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === '0' && (v ?? '').trim() === 'TEXT') {
      let j = i + 1;
      const raw: [string, string][] = [['0', 'TEXT']];
      const e: Record<string, string> = {};
      while (j < pairs.length && pairs[j][0] !== '0') {
        const [cc, vv] = pairs[j]; raw.push([cc, vv]);
        if (e[cc] === undefined) e[cc] = vv;
        j++;
      }
      const style = (e['7'] ?? 'STANDARD').trim();
      if (vStyles.has(style)) {
        const chars = [...((e['1'] ?? '').trim())];
        const h = parseFloat(e['40'] ?? '0') || 0;
        const gh = h * 0.8; // 文字は少し小さく描き、上下に隙間を作る（重なり防止）
        const ax = parseFloat((e['11'] ?? e['10']) ?? '0') || 0;
        const ay = parseFloat((e['21'] ?? e['20']) ?? '0') || 0;
        const layer = e['8'] ?? '0';
        const color = e['62'];
        const N = chars.length || 1;
        for (let k = 0; k < N; k++) {
          const cy = ay + ((N - 1) / 2 - k) * h; // スロット間隔は元の高さhのまま、先頭文字を上に
          out.push(['0', 'TEXT'], ['100', 'AcDbEntity'], ['8', layer]);
          if (color != null) out.push(['62', color]);
          out.push(['100', 'AcDbText'],
            ['10', String(ax)], ['20', String(cy)], ['30', '0'],
            ['40', String(gh)], ['1', chars[k]], ['50', '0'], ['7', 'STANDARD'],
            ['72', '1'], ['11', String(ax)], ['21', String(cy)], ['31', '0'],
            ['100', 'AcDbText'], ['73', '2']);
        }
        converted++;
        i = j; continue;
      }
      for (const p of raw) out.push(p);
      i = j; continue;
    }
    out.push([c, v]); i++;
  }
  if (converted === 0) return null;
  const serial: string[] = [];
  for (const [c, v] of out) { serial.push(c); serial.push(v); }
  return serial.join('\r\n') + '\r\n';
}

// 計測のスナップ用に、図面内の「点」（線の端点・頂点、円/円弧/楕円の中心、点、
// ブロック挿入点）を図面座標で集める。ブロック(INSERT)は中身も展開して座標変換する。
// ※ここで集めるのはスナップ候補の点だけ。表示そのものは dxf-viewer が行う。
function collectSnapPoints(dxf: unknown): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const d = dxf as { entities?: unknown[]; blocks?: Record<string, { entities?: unknown[]; position?: { x: number; y: number } }> } | null;
  if (!d || !Array.isArray(d.entities)) return pts;
  const blocks = d.blocks || {};
  type P = { x: number; y: number };
  const push = (v: P | undefined) => { if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) pts.push({ x: v.x, y: v.y }); };
  const walk = (entities: unknown[], tf: (p: P) => P, path: Set<string>, depth: number) => {
    for (const raw of entities) {
      if (pts.length > 200000) return; // 安全弁（巨大図面）
      const e = raw as Record<string, unknown>;
      const type = e?.type as string | undefined;
      switch (type) {
        case 'LINE': case 'LWPOLYLINE': case 'POLYLINE': {
          const vs = e.vertices as P[] | undefined;
          if (Array.isArray(vs)) for (const vv of vs) push(tf(vv));
          break;
        }
        case 'CIRCLE': case 'ARC': case 'ELLIPSE':
          push(tf(e.center as P));
          break;
        case 'POINT':
          push(tf(e.position as P));
          break;
        case 'INSERT': {
          const pos = e.position as P | undefined;
          if (pos) push(tf(pos));
          const bl = blocks[e.name as string];
          if (pos && bl && Array.isArray(bl.entities) && depth < 4 && !path.has(e.name as string)) {
            const base = bl.position || { x: 0, y: 0 };
            const xs = (e.xScale as number) || 1, ys = (e.yScale as number) || 1;
            const rot = (((e.rotation as number) || 0) * Math.PI) / 180;
            const cos = Math.cos(rot), sin = Math.sin(rot);
            const insTf = (p: P): P => {
              const x = (p.x - base.x) * xs, y = (p.y - base.y) * ys;
              return tf({ x: (x * cos - y * sin) + pos.x, y: (x * sin + y * cos) + pos.y });
            };
            const np = new Set(path); np.add(e.name as string);
            walk(bl.entities, insTf, np, depth + 1);
          }
          break;
        }
      }
    }
  };
  walk(d.entities, (p) => p, new Set(), 0);
  return pts;
}

type MeasureMode = 'dist' | 'angle';

export default function DxfCadViewer({ url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<DxfViewerType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [mode, setMode] = useState<MeasureMode>('dist');
  const [points, setPoints] = useState<MPoint[]>([]);
  const snapRef = useRef<{ x: number; y: number }[]>([]);

  useEffect(() => {
    let alive = true;
    let viewer: DxfViewerType | null = null;
    (async () => {
      let blobUrl: string | null = null;
      try {
        const mod = await import('dxf-viewer');
        // ファイルを1回だけ取得し、文字コード判定＋縦書き補正を行う
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        const encoding = detectEncodingFromBytes(bytes);
        // 縦書き補正は万一失敗しても表示を止めない（元ファイルで読み込む）
        let fixed: string | null = null;
        try { fixed = transformVerticalText(new TextDecoder(encoding).decode(bytes)); } catch { fixed = null; }
        let loadUrl = url, loadEnc = encoding;
        if (fixed) {
          blobUrl = URL.createObjectURL(new Blob([fixed], { type: 'text/plain' }));
          loadUrl = blobUrl; loadEnc = 'utf-8';
        }
        if (!alive || !hostRef.current) return;
        viewer = new mod.DxfViewer(hostRef.current, { autoResize: true, fileEncoding: loadEnc, retainParsedDxf: true });
        viewer.SetClearColor(0x111317); // 図面は濃色背景の方が線が見やすい
        viewerRef.current = viewer;
        // 文字・寸法を表示するため日本語対応フォントを読み込む。失敗しても図形は出す。
        try {
          await viewer.Load({ url: loadUrl, fonts: ['/fonts/ipaexg.ttf'] });
        } catch {
          if (!alive) { viewer.Destroy(); return; }
          await viewer.Load({ url: loadUrl, fonts: null });
        }
        if (!alive) { viewer.Destroy(); return; }
        // 計測スナップ用の点を抽出（失敗しても計測は生タップで動く）
        try { snapRef.current = collectSnapPoints(viewer.GetDxf()); } catch { snapRef.current = []; }
        setLoading(false);
      } catch (e) {
        if (alive) { setError(`${e}`); setLoading(false); }
      } finally {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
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
  function changeMode(m: MeasureMode) {
    setMode(m);
    setPoints([]);
  }

  // ポインタイベントで統一し、タッチ時の「touchend→合成click」による二重計測を防ぐ
  function onMeasureTap(e: React.PointerEvent) {
    const v = viewerRef.current;
    if (!v) return;
    const canvas = v.GetCanvas();
    const r = canvas.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    const scene = v.CanvasToSceneCoord(cx, cy);
    const o = v.GetOrigin();
    let dx = scene.x + o.x, dy = scene.y + o.y;
    let scx = cx, scy = cy, snapped = false;

    // 近くの図面上の点（端点・頂点・中心など）に吸着（スナップ）する
    const pts = snapRef.current;
    if (pts.length) {
      // 1px あたりの図面単位（倍率）を局所的に求める
      const s1 = v.CanvasToSceneCoord(cx + 1, cy);
      const upp = Math.abs(s1.x - scene.x) || 1;
      const SNAP_PX = 18;
      const thr = SNAP_PX * upp;
      let best: { x: number; y: number } | null = null;
      let bestD = thr;
      for (const p of pts) {
        const d = Math.hypot(p.x - dx, p.y - dy);
        if (d < bestD) { bestD = d; best = p; }
      }
      if (best) {
        scx = cx + (best.x - dx) / upp;
        scy = cy - (best.y - dy) / upp; // 画面Yは下向きなので反転
        dx = best.x; dy = best.y; snapped = true;
      }
    }

    const p: MPoint = { cx: scx, cy: scy, dx, dy, snapped };
    const max = mode === 'angle' ? 3 : 2;
    setPoints((prev) => (prev.length >= max ? [p] : [...prev, p]));
  }

  const distance = mode === 'dist' && points.length === 2
    ? Math.hypot(points[1].dx - points[0].dx, points[1].dy - points[0].dy)
    : null;

  // 角度（2点目＝頂点としたときの内角, 0〜180°）
  const angle = (() => {
    if (mode !== 'angle' || points.length < 3) return null;
    const [a, b, c] = points;
    const a1 = Math.atan2(a.dy - b.dy, a.dx - b.dx);
    const a2 = Math.atan2(c.dy - b.dy, c.dx - b.dx);
    let deg = Math.abs(a1 - a2) * 180 / Math.PI;
    if (deg > 180) deg = 360 - deg;
    return deg;
  })();

  // このアプリのビューア(MediaViewer)と同じボタン作法（白ヘッダー＋淡いボタン）
  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50';
  const btnOn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm text-white font-medium';

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg-app, #f3f4f6)' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <Icon name="document" size={18} className="text-gray-500 flex-shrink-0" />
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <span className="text-[11px] text-gray-400 hidden sm:inline">CAD図面</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={toggleMeasure} className={measuring ? btnOn : btn} style={measuring ? { background: 'var(--accent-blue)', borderColor: 'transparent' } : undefined}>
            <Icon name="tag" size={15} /> 計測
          </button>
          <button className={btn} onClick={fitView}>全体表示</button>
          <a href={url} download={name} className={btn}><Icon name="download" size={15} /> 保存</a>
          <button onClick={onClose} className={btn}><Icon name="close" size={15} /> 閉じる</button>
        </div>
      </div>

      <div className="flex-1 relative min-h-0" style={{ background: '#111317' }}>
        {/* dxf-viewer がこの中に canvas を作る。サイズ確定のため absolute で親いっぱいに。 */}
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />

        {/* 計測モード: 上に透明レイヤーを重ねてタップ点を取る（この間は移動/拡大は止まる） */}
        {measuring && !loading && !error && (
          <div
            className="absolute inset-0 cursor-crosshair"
            style={{ touchAction: 'none' }}
            onPointerUp={onMeasureTap}
          >
            <svg className="absolute inset-0 w-full h-full pointer-events-none">
              {/* 距離: 2点を結ぶ / 角度: 2点目(頂点)から両側へ */}
              {mode === 'dist' && points.length === 2 && (
                <line x1={points[0].cx} y1={points[0].cy} x2={points[1].cx} y2={points[1].cy} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" />
              )}
              {mode === 'angle' && points.length >= 2 && (
                <line x1={points[1].cx} y1={points[1].cy} x2={points[0].cx} y2={points[0].cy} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" />
              )}
              {mode === 'angle' && points.length === 3 && (
                <line x1={points[1].cx} y1={points[1].cy} x2={points[2].cx} y2={points[2].cy} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" />
              )}
              {points.map((p, i) => (
                p.snapped
                  ? <rect key={i} x={p.cx - 6} y={p.cy - 6} width={12} height={12} fill="none" stroke="#16a34a" strokeWidth={2} />
                  : <circle key={i} cx={p.cx} cy={p.cy} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              ))}
            </svg>
          </div>
        )}

        {measuring && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-4 bg-white text-gray-800 text-sm rounded-xl px-3 py-2 shadow-lg border border-gray-200 flex items-center gap-3">
            {/* 距離 / 角度 の切り替え */}
            <div className="flex rounded-lg overflow-hidden border border-gray-300 text-xs">
              <button onClick={() => changeMode('dist')} className={`px-2.5 py-1 font-medium ${mode === 'dist' ? 'text-white' : 'text-gray-600 bg-white'}`} style={mode === 'dist' ? { background: 'var(--accent-blue)' } : undefined}>距離</button>
              <button onClick={() => changeMode('angle')} className={`px-2.5 py-1 font-medium border-l border-gray-300 ${mode === 'angle' ? 'text-white' : 'text-gray-600 bg-white'}`} style={mode === 'angle' ? { background: 'var(--accent-blue)' } : undefined}>角度</button>
            </div>
            {mode === 'dist' ? (
              distance !== null
                ? <span>距離 <b className="text-lg" style={{ color: 'var(--accent-blue)' }}>{Math.round(distance).toLocaleString()}</b> mm<span className="text-gray-400 text-xs ml-1">（参考値）</span></span>
                : <span className="text-gray-500">{points.length === 0 ? '1点目をタップ' : '2点目をタップ'}</span>
            ) : (
              angle !== null
                ? <span>角度 <b className="text-lg" style={{ color: 'var(--accent-blue)' }}>{angle.toFixed(1)}</b> °<span className="text-gray-400 text-xs ml-1">（頂点＝2点目）</span></span>
                : <span className="text-gray-500">{points.length === 0 ? '1点目（辺の先）' : points.length === 1 ? '2点目（角の頂点）' : '3点目（辺の先）'}</span>
            )}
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
            表示できませんでした。「保存」でCADソフトで開いてください。
            <span className="text-xs text-gray-500 break-all">{error}</span>
          </div>
        )}
      </div>

      <div className="flex-shrink-0 text-center text-xs text-gray-400 py-1 bg-white border-t">
        指2本でピンチ拡大／1本で移動・PCはホイールで拡大{measuring ? '／計測は近くの点に自動で吸着（緑□）' : ''}
      </div>
    </div>
  );
}
