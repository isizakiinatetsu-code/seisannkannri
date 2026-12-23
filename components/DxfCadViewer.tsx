'use client';
import { useEffect, useRef, useState } from 'react';
import type { DxfViewer as DxfViewerType } from 'dxf-viewer';
import Icon from '@/components/Icon';
import { collectCircles, nearestCircle, slopeOf, type Circle } from '@/lib/cadMeasure';

// DXFを本物のCADビューア（dxf-viewer / WebGL）でシステム内表示する。
// デザインはこのアプリの画像/PDFビューア(MediaViewer)と同じ作法に揃える。
// - 指のピンチで拡大、1本指のドラッグで移動。PCはホイールで拡大・ドラッグで移動。
// - 「計測」で 寸法・水平・垂直・半径/直径・角度・勾配 を測れる。
// - 文字・寸法は日本語対応フォント(IPAexゴシック)で表示。文字コードは自動判定。

interface Props {
  url: string;
  name: string;
  onClose: () => void;
}

interface MPoint { cx: number; cy: number; dx: number; dy: number; snapped?: boolean; kind?: SnapKind; circle?: Circle }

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

// 図面上の「線分（辺）」をワールド座標で集める。線へのスナップ・垂線計測に使う。
// 直線系（LINE/POLYLINE/LWPOLYLINE）のみ。曲線(ARC/CIRCLE)は中心の点スナップで対応する。
type Seg = { x1: number; y1: number; x2: number; y2: number };
function collectSnapSegments(dxf: unknown): Seg[] {
  const segs: Seg[] = [];
  const d = dxf as { entities?: unknown[]; blocks?: Record<string, { entities?: unknown[]; position?: { x: number; y: number } }> } | null;
  if (!d || !Array.isArray(d.entities)) return segs;
  const blocks = d.blocks || {};
  type P = { x: number; y: number };
  const walk = (entities: unknown[], tf: (p: P) => P, path: Set<string>, depth: number) => {
    for (const raw of entities) {
      if (segs.length > 100000) return; // 安全弁（巨大図面）
      const e = raw as Record<string, unknown>;
      const type = e?.type as string | undefined;
      switch (type) {
        case 'LINE': case 'LWPOLYLINE': case 'POLYLINE': {
          const vs = e.vertices as P[] | undefined;
          if (Array.isArray(vs) && vs.length >= 2) {
            for (let i = 0; i + 1 < vs.length; i++) {
              const a = tf(vs[i]), b = tf(vs[i + 1]);
              if (Number.isFinite(a.x) && Number.isFinite(b.x)) segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
            }
            // 閉じたポリラインは最後→最初の辺も足す
            if ((e.closed === true || e.shape === true) && vs.length >= 3) {
              const a = tf(vs[vs.length - 1]), b = tf(vs[0]);
              segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
            }
          }
          break;
        }
        case 'INSERT': {
          const pos = e.position as P | undefined;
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
  return segs;
}

// 点(px,py)から線分ABへの最近点（線分内にクランプ）。
function nearestOnSegment(px: number, py: number, s: Seg): { x: number; y: number; d2: number } {
  const vx = s.x2 - s.x1, vy = s.y2 - s.y1;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((px - s.x1) * vx + (py - s.y1) * vy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = s.x1 + t * vx, y = s.y1 + t * vy;
  const dx = px - x, dy = py - y;
  return { x, y, d2: dx * dx + dy * dy };
}

// 点Pから線分の「無限直線」への垂線の足（線分の外でも可）。
function footOnLine(px: number, py: number, s: Seg): { x: number; y: number } {
  const vx = s.x2 - s.x1, vy = s.y2 - s.y1;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return { x: s.x1, y: s.y1 };
  const t = ((px - s.x1) * vx + (py - s.y1) * vy) / len2;
  return { x: s.x1 + t * vx, y: s.y1 + t * vy };
}

type MeasureMode = 'dist' | 'horiz' | 'vert' | 'radius' | 'angle' | 'slope';
// 計測の種類。points=必要な点数、hints=次に何を指すかの案内（置いた点数の順）、icon=24x24の線画
const MODES: { key: MeasureMode; label: string; points: number; hints: string[]; icon: string }[] = [
  { key: 'dist', label: '寸法', points: 2, hints: ['1点目：線や点を指す', '2点目：対辺や点を指す（線上は垂線）'], icon: 'M4 5v14M20 5v14M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3' },
  { key: 'horiz', label: '水平', points: 2, hints: ['1点目を指す', '2点目を指す（横方向の距離）'], icon: 'M4 4v9M20 9v4M4 18h16M7 15l-3 3 3 3M17 15l3 3-3 3' },
  { key: 'vert', label: '垂直', points: 2, hints: ['1点目を指す', '2点目を指す（縦方向の距離）'], icon: 'M4 4h9M9 20h4M18 4v16M15 7l3-3 3 3M15 17l3 3 3-3' },
  { key: 'radius', label: '半径・直径', points: 1, hints: ['円・円弧の線を指す'], icon: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 12l5.6-5.6M10 12h4M12 10v4' },
  { key: 'angle', label: '角度', points: 3, hints: ['1点目（辺の先）', '2点目（角の頂点）', '3点目（辺の先）'], icon: 'M15 4L4 19h16M9 12.2a9 9 0 0 1 4 6.8' },
  { key: 'slope', label: '勾配', points: 2, hints: ['1点目：傾いた線の上を指す', '2点目：同じ線の離れた所を指す'], icon: 'M3 19h18V8zM17 19v-4h4' },
];
const modeOf = (m: MeasureMode) => MODES.find((x) => x.key === m)!;
type SnapKind = 'point' | 'perp' | 'online' | 'ortho-h' | 'ortho-v' | 'free';

// 半径・直径は小数1桁まで（整数なら小数を付けない）
const mm1 = (v: number) => Number(v.toFixed(1)).toLocaleString();

function BigValue({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="leading-none"><b className="text-3xl" style={{ color: 'var(--accent-blue)' }}>{value}</b><span className="text-sm text-gray-500 ml-1">{unit}</span></div>
    </div>
  );
}

export default function DxfCadViewer({ url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<DxfViewerType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [mode, setMode] = useState<MeasureMode>('dist');
  const [points, setPoints] = useState<MPoint[]>([]);
  const [hover, setHover] = useState<MPoint | null>(null); // カーソル追従のプレビュー点
  // 現在の表示(拡大・移動)を表すアフィン変換。viewChanged のたびに更新し、描画はこれだけを使う
  // （描画中にビューアのrefを読まないため、ワールド→画素の変換をstateに持たせる）。
  const [xform, setXform] = useState<{ ox: number; oy: number; s0x: number; s0y: number; ex: number; ey: number } | null>(null);
  const snapRef = useRef<{ x: number; y: number }[]>([]);
  const segRef = useRef<Seg[]>([]);
  const circleRef = useRef<Circle[]>([]);
  const rafRef = useRef<number>(0);
  // ネイティブのcanvasリスナーから最新の確定点列/モードを参照するためのミラー（再アタッチ不要にする）
  const pointsRef = useRef<MPoint[]>([]);
  const modeRef = useRef<MeasureMode>('dist');
  useEffect(() => { pointsRef.current = points; }, [points]);
  useEffect(() => { modeRef.current = mode; }, [mode]);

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
        try { const dxf = viewer.GetDxf(); snapRef.current = collectSnapPoints(dxf); segRef.current = collectSnapSegments(dxf); circleRef.current = collectCircles(dxf); } catch { snapRef.current = []; segRef.current = []; circleRef.current = []; }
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

  // ワールド座標(dx,dy)を、保持している表示変換(xform)でキャンバス画素(CSS px)へ変換する。
  // xform は viewChanged のたびに readXform() で更新するので、拡大・移動しても追従する。
  // （描画中はこの純粋計算のみ。ビューアのrefは読まない。）
  function project(dx: number, dy: number): { cx: number; cy: number } | null {
    if (!xform) return null;
    const cx = (dx - xform.ox - xform.s0x) / xform.ex;
    const cy = (dy - xform.oy - xform.s0y) / xform.ey;
    return { cx, cy };
  }

  // プレビュー描画のrAFは、閉じるときに後片付けする
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  function toggleMeasure() {
    setPoints([]); setHover(null);
    setMeasuring((m) => !m);
  }
  function changeMode(m: MeasureMode) {
    setMode(m);
    setPoints([]); setHover(null);
  }

  const SNAP_PX = 18;
  const ORTHO_DEG = 4; // 水平/垂直とみなす許容角度

  // カーソル位置を、図面の幾何に合わせて吸着（スナップ）して1点に解決する。
  // 優先順位: 端点/頂点/中心(point) > 直前の点からの垂線の足(perp) > 線上の最近点(online)
  //           > 水平/垂直への整列(ortho)。どれも無ければ素のカーソル(free)。
  function resolve(cx: number, cy: number): MPoint | null {
    const v = viewerRef.current;
    if (!v) return null;
    const scene = v.CanvasToSceneCoord(cx, cy);
    const o = v.GetOrigin();
    const owx = scene.x + o.x, owy = scene.y + o.y; // 素のカーソルのワールド座標
    const s1 = v.CanvasToSceneCoord(cx + 1, cy);
    const upp = Math.abs(s1.x - scene.x) || 1; // 1pxあたりの図面単位
    const thr = SNAP_PX * upp;
    const anchor = pointsRef.current.length > 0 ? pointsRef.current[pointsRef.current.length - 1] : null; // 垂線/整列の基準点

    let wx = owx, wy = owy;
    let kind: SnapKind = 'free';

    // 半径・直径: 円や円弧の線そのものを拾う。無ければ点は置けない。
    if (modeRef.current === 'radius') {
      const c = nearestCircle(circleRef.current, owx, owy, thr);
      if (!c) return null;
      const a = Math.atan2(owy - c.y, owx - c.x);
      return { cx, cy, dx: c.x + c.r * Math.cos(a), dy: c.y + c.r * Math.sin(a), snapped: true, kind: 'online', circle: c };
    }
    // 垂線の足・水平垂直への吸着は「寸法」「角度」だけ。勾配などでは、わずかな傾きが
    // 0に丸められたり、指していない場所に点が動いたりするので使わない。
    const assist = modeRef.current === 'dist' || modeRef.current === 'angle';

    // 1) 端点・頂点・中心へのスナップ
    let bestP: { x: number; y: number } | null = null;
    let bestD = thr;
    for (const p of snapRef.current) {
      const d = Math.hypot(p.x - owx, p.y - owy);
      if (d < bestD) { bestD = d; bestP = p; }
    }
    if (bestP) {
      wx = bestP.x; wy = bestP.y; kind = 'point';
    } else {
      // 2) 近くの線分を探す
      let bestSeg: Seg | null = null; let bestSegD2 = thr * thr; let bestNear = { x: owx, y: owy, d2: Infinity };
      for (const s of segRef.current) {
        const np = nearestOnSegment(owx, owy, s);
        if (np.d2 < bestSegD2) { bestSegD2 = np.d2; bestSeg = s; bestNear = np; }
      }
      if (bestSeg) {
        if (anchor && assist) {
          // 直前の点から、その線への垂線の足（＝線に垂直に測る）
          const f = footOnLine(anchor.dx, anchor.dy, bestSeg);
          wx = f.x; wy = f.y; kind = 'perp';
        } else {
          // 線上の最近点にスナップ
          wx = bestNear.x; wy = bestNear.y; kind = 'online';
        }
      } else if (anchor && assist) {
        // 3) 水平/垂直への整列（直角が分かるように）
        const ddx = owx - anchor.dx, ddy = owy - anchor.dy;
        const absDeg = Math.atan2(Math.abs(ddy), Math.abs(ddx)) * 180 / Math.PI;
        if (absDeg <= ORTHO_DEG) { wy = anchor.dy; kind = 'ortho-h'; }
        else if (absDeg >= 90 - ORTHO_DEG) { wx = anchor.dx; kind = 'ortho-v'; }
      }
    }

    const scx = cx + (wx - owx) / upp;
    const scy = cy - (wy - owy) / upp; // 画面Yは下向きなので反転
    return { cx: scx, cy: scy, dx: wx, dy: wy, snapped: kind !== 'free', kind };
  }

  // 計測中も「拡大・移動」ができるよう、dxf-viewer のキャンバスに直接リスナーを付ける。
  // ・タップ（ほぼ動かさずに離す・1本指）＝ 計測点を置く
  // ・ドラッグ（1本指）＝ 図面の移動、2本指＝ピンチ拡大、ホイール＝拡大
  //   → これらは preventDefault/stopPropagation せず dxf-viewer(OrbitControls) にそのまま通す。
  useEffect(() => {
    if (!measuring || loading || error) return;
    const v = viewerRef.current;
    const canvas = v?.GetCanvas?.() as HTMLCanvasElement | undefined;
    if (!canvas) return;

    const TAP_PX = 6; // これ以上動いたら「移動」とみなし点は置かない
    const rectPt = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { cx: e.clientX - r.left, cy: e.clientY - r.top };
    };
    const schedule = (cx: number, cy: number) => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => setHover(resolve(cx, cy)));
    };

    const active = new Set<number>();
    let downId = -1, downX = 0, downY = 0, moved = false;
    const prevCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';

    const onDown = (e: PointerEvent) => {
      active.add(e.pointerId);
      if (active.size > 1) { moved = true; return; } // 2本指以上＝ピンチ/移動。点は置かない
      downId = e.pointerId; downX = e.clientX; downY = e.clientY; moved = false;
      const c = rectPt(e); schedule(c.cx, c.cy); // 押した瞬間にプレビュー
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId === downId && Math.hypot(e.clientX - downX, e.clientY - downY) > TAP_PX) moved = true;
      if (active.size <= 1) { const c = rectPt(e); schedule(c.cx, c.cy); }
    };
    const onFinish = (e: PointerEvent) => {
      const wasDown = e.pointerId === downId;
      active.delete(e.pointerId);
      if (wasDown) {
        if (!moved && active.size === 0) {
          const c = rectPt(e);
          const p = resolve(c.cx, c.cy);
          if (p) {
            const max = modeOf(modeRef.current).points;
            setPoints((prev) => (prev.length >= max ? [p] : [...prev, p]));
            setHover(null);
          }
        }
        downId = -1;
      }
    };
    const onLeave = () => { if (active.size === 0) setHover(null); };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onFinish);
    canvas.addEventListener('pointercancel', onFinish);
    canvas.addEventListener('pointerleave', onLeave);
    return () => {
      canvas.style.cursor = prevCursor;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onFinish);
      canvas.removeEventListener('pointercancel', onFinish);
      canvas.removeEventListener('pointerleave', onLeave);
    };
  }, [measuring, loading, error]);

  // 拡大・移動(viewChanged)のたびに、現在の表示変換(xform)を取り込んで計測線を描き直す。
  // 点はワールド座標(dx,dy)で保持し、描画は xform で画素へ変換するので、計測位置が図面に
  // ぴったり貼り付いたまま追従する（ズレ防止）。
  useEffect(() => {
    if (!measuring || loading || error) return;
    const v = viewerRef.current;
    if (!v) return;
    const readXform = () => {
      const o = v.GetOrigin();
      const s0 = v.CanvasToSceneCoord(0, 0);
      const sx = v.CanvasToSceneCoord(1, 0);
      const sy = v.CanvasToSceneCoord(0, 1);
      setXform({ ox: o.x, oy: o.y, s0x: s0.x, s0y: s0.y, ex: (sx.x - s0.x) || 1, ey: (sy.y - s0.y) || 1 });
    };
    readXform(); // 計測開始時に一度取り込む
    let raf = 0;
    const onViewChanged = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(readXform);
    };
    v.Subscribe('viewChanged', onViewChanged);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      try { v.Unsubscribe('viewChanged', onViewChanged); } catch { /* ignore */ }
    };
  }, [measuring, loading, error]);

  // 計測の確定点＋プレビュー点を合わせた「実効的な点列」。ライブ表示に使う。
  const effPoints: MPoint[] = (() => {
    const max = modeOf(mode).points;
    if (points.length < max && hover) return [...points, hover];
    return points;
  })();

  const distance = effPoints.length !== 2 ? null
    : mode === 'dist' ? Math.hypot(effPoints[1].dx - effPoints[0].dx, effPoints[1].dy - effPoints[0].dy)
    : mode === 'horiz' ? Math.abs(effPoints[1].dx - effPoints[0].dx)
    : mode === 'vert' ? Math.abs(effPoints[1].dy - effPoints[0].dy)
    : null;
  // 横(ΔX)・縦(ΔY) の差。直角（水平・垂直）かが一目で分かるように表示する。
  const delta = mode === 'dist' && effPoints.length === 2
    ? { dx: Math.abs(effPoints[1].dx - effPoints[0].dx), dy: Math.abs(effPoints[1].dy - effPoints[0].dy) }
    : null;
  const liveKind = effPoints.length === 2 ? effPoints[1].kind : undefined;
  const slope = mode === 'slope' && effPoints.length === 2
    ? slopeOf({ x: effPoints[0].dx, y: effPoints[0].dy }, { x: effPoints[1].dx, y: effPoints[1].dy })
    : null;
  const circle = mode === 'radius' ? effPoints[0]?.circle ?? null : null;

  // 角度（2点目＝頂点としたときの内角, 0〜180°）
  const angle = (() => {
    if (mode !== 'angle' || effPoints.length < 3) return null;
    const [a, b, c] = effPoints;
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

        {/* 計測モードのプレビュー層。入力は透過（pointer-events:none）し、タップ/移動/拡大は
            dxf-viewer のキャンバスが直接受け取る（＝計測中もズーム・移動できる）。点を置く処理は
            上の useEffect がキャンバスに付けたリスナーで行う。 */}
        {measuring && !loading && !error && (
          <div className="absolute inset-0 pointer-events-none">
            <svg className="absolute inset-0 w-full h-full">
              {(() => {
                // 点はワールド座標(dx,dy)で保持。描画時に現在の表示倍率へ変換するので、
                // 拡大・移動しても計測線が図面にぴったり貼り付いたまま追従する。
                const sp = effPoints.map((p) => {
                  const q = project(p.dx, p.dy);
                  return { cx: q ? q.cx : p.cx, cy: q ? q.cy : p.cy, kind: p.kind };
                });
                const max = modeOf(mode).points;
                const cq = circle ? project(circle.x, circle.y) : null;
                const circlePx = circle && cq && xform ? { ...cq, r: circle.r / Math.abs(xform.ex) } : null;
                const anchorP = points.length > 0 && points.length < max ? points[points.length - 1] : null;
                const aq = anchorP ? project(anchorP.dx, anchorP.dy) : null;
                const anchor = anchorP ? (aq ?? { cx: anchorP.cx, cy: anchorP.cy }) : null;
                const aligned = liveKind === 'perp' || liveKind === 'ortho-h' || liveKind === 'ortho-v';
                const col = aligned ? '#16a34a' : '#2563eb';
                return (
                  <>
                    {/* 整列ガイド: 確定した直前の点を通る水平・垂直の補助線（直角が分かるように） */}
                    {anchor && (
                      <g stroke="#60a5fa" strokeWidth={1} strokeDasharray="4 5" opacity={0.6}>
                        <line x1={0} y1={anchor.cy} x2={99999} y2={anchor.cy} />
                        <line x1={anchor.cx} y1={0} x2={anchor.cx} y2={99999} />
                      </g>
                    )}

                    {/* 計測線（距離=2点 / 角度=頂点から両側）。整列・垂直時は緑で強調 */}
                    {mode === 'dist' && sp.length === 2 && (
                      <line x1={sp[0].cx} y1={sp[0].cy} x2={sp[1].cx} y2={sp[1].cy} stroke={col} strokeWidth={2} strokeDasharray="6 4" />
                    )}
                    {/* 水平・垂直: 測っている方向に寸法線、もう一方へは補助線 / 勾配: 三角形で傾きを示す */}
                    {(mode === 'horiz' || mode === 'vert' || mode === 'slope') && sp.length === 2 && (() => {
                      const corner = mode === 'vert' ? { cx: sp[0].cx, cy: sp[1].cy } : { cx: sp[1].cx, cy: sp[0].cy };
                      const isSlope = mode === 'slope';
                      return (
                        <g stroke="#2563eb" fill="none">
                          <line x1={sp[0].cx} y1={sp[0].cy} x2={corner.cx} y2={corner.cy} strokeWidth={isSlope ? 1 : 2} strokeDasharray={isSlope ? '3 4' : undefined} />
                          <line x1={corner.cx} y1={corner.cy} x2={sp[1].cx} y2={sp[1].cy} strokeWidth={1} strokeDasharray="3 4" />
                          {isSlope && <line x1={sp[0].cx} y1={sp[0].cy} x2={sp[1].cx} y2={sp[1].cy} strokeWidth={2} />}
                        </g>
                      );
                    })()}
                    {/* 半径・直径: 拾った円と、中心から線までの半径 */}
                    {circlePx && sp.length === 1 && (
                      <g stroke="#2563eb" strokeWidth={2} fill="none">
                        <circle cx={circlePx.cx} cy={circlePx.cy} r={circlePx.r} strokeDasharray="6 4" />
                        <line x1={circlePx.cx} y1={circlePx.cy} x2={sp[0].cx} y2={sp[0].cy} />
                        <path d={`M ${circlePx.cx - 6} ${circlePx.cy} h 12 M ${circlePx.cx} ${circlePx.cy - 6} v 12`} />
                      </g>
                    )}
                    {mode === 'angle' && sp.length >= 2 && (
                      <line x1={sp[1].cx} y1={sp[1].cy} x2={sp[0].cx} y2={sp[0].cy} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" />
                    )}
                    {mode === 'angle' && sp.length === 3 && (
                      <line x1={sp[1].cx} y1={sp[1].cy} x2={sp[2].cx} y2={sp[2].cy} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" />
                    )}

                    {/* スナップ記号: □端点・⊥垂線・×線上・○その他 */}
                    {sp.map((p, i) => {
                      const k = p.kind;
                      if (k === 'point') return <rect key={i} x={p.cx - 6} y={p.cy - 6} width={12} height={12} fill="none" stroke="#16a34a" strokeWidth={2} />;
                      if (k === 'perp') return <g key={i} stroke="#16a34a" strokeWidth={2} fill="none"><path d={`M ${p.cx - 8} ${p.cy - 8} L ${p.cx - 8} ${p.cy} L ${p.cx} ${p.cy}`} /><rect x={p.cx - 3} y={p.cy - 3} width={6} height={6} fill="#16a34a" stroke="none" /></g>;
                      if (k === 'online') return <g key={i} stroke="#16a34a" strokeWidth={2}><line x1={p.cx - 6} y1={p.cy - 6} x2={p.cx + 6} y2={p.cy + 6} /><line x1={p.cx - 6} y1={p.cy + 6} x2={p.cx + 6} y2={p.cy - 6} /></g>;
                      return <circle key={i} cx={p.cx} cy={p.cy} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />;
                    })}
                  </>
                );
              })()}
            </svg>
          </div>
        )}

        {/* 計測の情報バー（右サイド・縦）。数値が大きく常に同じ位置に出て見やすい。 */}
        {measuring && (
          <div className="absolute top-3 right-3 w-56 max-w-[72vw] bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-3 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500">計測</span>
              <button onClick={() => { setPoints([]); setHover(null); }} className="text-xs font-medium px-2 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">やり直す</button>
            </div>
            {/* 計測の種類 */}
            <div className="grid grid-cols-3 gap-1">
              {MODES.map((m) => (
                <button key={m.key} onClick={() => changeMode(m.key)} aria-pressed={mode === m.key}
                  className={`flex flex-col items-center gap-0.5 py-1.5 rounded-lg border text-[11px] font-medium ${mode === m.key ? 'text-white border-transparent' : 'text-gray-600 bg-white border-gray-300 hover:bg-gray-50'}`}
                  style={mode === m.key ? { background: 'var(--accent-blue)' } : undefined}>
                  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={m.icon} /></svg>
                  {m.label}
                </button>
              ))}
            </div>

            {distance !== null ? (
              <div className="flex flex-col gap-1.5">
                <BigValue label={mode === 'horiz' ? '水平距離' : mode === 'vert' ? '垂直距離' : '距離'} value={Math.round(distance).toLocaleString()} unit="mm" />
                {delta && (
                  <div className="flex gap-3 text-xs text-gray-600">
                    <span>横 <b className="text-gray-800">{Math.round(delta.dx).toLocaleString()}</b></span>
                    <span>縦 <b className="text-gray-800">{Math.round(delta.dy).toLocaleString()}</b></span>
                  </div>
                )}
                <div className="flex flex-wrap gap-1">
                  {liveKind === 'perp' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>⊥ 垂直</span>}
                  {liveKind === 'ortho-h' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>水平</span>}
                  {liveKind === 'ortho-v' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>垂直</span>}
                  {points.length === 2 && <span className="text-gray-400 text-[11px]">（参考値）</span>}
                </div>
              </div>
            ) : circle ? (
              <div className="flex flex-col gap-2">
                <BigValue label="半径" value={`R ${mm1(circle.r)}`} unit="mm" />
                <BigValue label="直径" value={`φ ${mm1(circle.r * 2)}`} unit="mm" />
              </div>
            ) : angle !== null ? (
              <div>
                <BigValue label="角度" value={angle.toFixed(1)} unit="°" />
                <div className="text-[11px] text-gray-400 mt-1">頂点＝2点目</div>
              </div>
            ) : slope ? (
              <div className="flex flex-col gap-1.5">
                <BigValue label="勾配（水平からの角度）" value={slope.deg.toFixed(2)} unit="°" />
                <div className="flex gap-3 text-xs text-gray-600">
                  <span>勾配 <b className="text-gray-800">{slope.percent === null ? '—（垂直）' : `${slope.percent.toFixed(2)}%`}</b></span>
                  <span>比 <b className="text-gray-800">{slope.ratio === null ? '水平' : `1:${Number(slope.ratio.toFixed(2)).toLocaleString()}`}</b></span>
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-500">{modeOf(mode).hints[points.length] ?? modeOf(mode).hints[0]}</div>
            )}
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
        指2本でピンチ拡大／1本で移動・PCはホイールで拡大{measuring ? '／計測中も拡大・移動できます：タップで点を置く・ドラッグで移動・ピンチ/ホイールで拡大（□端点・⊥垂線・×線上に吸着）' : ''}
      </div>
    </div>
  );
}
