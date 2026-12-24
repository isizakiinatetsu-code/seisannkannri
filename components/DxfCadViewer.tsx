'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DxfViewer as DxfViewerType } from 'dxf-viewer';
import Icon from '@/components/Icon';
import CadLoupe, { type Aim } from '@/components/CadLoupe';
import { MeasureShape, PickedLine, SNAP_NAME, SnapMark, toPx, type Px, type XForm } from '@/components/cadOverlay';
import { MODE_POINTS, angleOf, lengthOf, measureText, mm1, ratioText, slopeOf, type Measure, type MeasureMode } from '@/lib/cadMeasure';
import { buildSnapIndex, isCrowded, placePoint, snapAt, undoPoint, type Snap, type SnapIndex } from '@/lib/cadSnap';
import { useDeviceSetting } from '@/lib/deviceSetting';

// DXFを本物のCADビューア（dxf-viewer / WebGL）でシステム内表示する。
// デザインはこのアプリの画像/PDFビューア(MediaViewer)と同じ作法に揃える。
// - 指のピンチで拡大、1本指のドラッグで移動。PCはホイールで拡大・ドラッグで移動。
// - 「計測」で 寸法・水平・垂直・半径/直径・角度・勾配 を測れる。押さえる所は拡大鏡で確かめられる。
// - 測った結果は「図面に残す」で保存でき、次に開いたときも表示される（本人だけに見える）。
// - 文字・寸法は日本語対応フォント(IPAexゴシック)で表示。文字コードは自動判定。

interface Props {
  docId: number; // 残した計測の保存先
  url: string;
  name: string;
  onClose: () => void;
}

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

// 計測の種類。hints=次に何を押すかの案内（置いた点数の順）、icon=24x24の線画
const MODES: { key: MeasureMode; label: string; hints: string[]; icon: string }[] = [
  { key: 'dist', label: '寸法', hints: ['1点目：端点・交点や、線の上を押す', '2点目を押す（線の途中なら垂直に測ります）'], icon: 'M4 5v14M20 5v14M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3' },
  { key: 'horiz', label: '水平', hints: ['1点目を押す', '2点目を押す（横方向の距離）'], icon: 'M4 4v9M20 9v4M4 18h16M7 15l-3 3 3 3M17 15l3 3-3 3' },
  { key: 'vert', label: '垂直', hints: ['1点目を押す', '2点目を押す（縦方向の距離）'], icon: 'M4 4h9M9 20h4M18 4v16M15 7l3-3 3 3M15 17l3 3 3-3' },
  { key: 'radius', label: '半径・直径', hints: ['円・円弧の線を押す'], icon: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 12l5.6-5.6M10 12h4M12 10v4' },
  { key: 'angle', label: '角度', hints: ['1本目の線を押す', '2本目の線か、角の頂点を押す', 'もう一方の線を押す'], icon: 'M15 4L4 19h16M9 12.2a9 9 0 0 1 4 6.8' },
  { key: 'slope', label: '勾配', hints: ['傾いた線を押す（端点を押すと2点で測ります）', '2点目を押す'], icon: 'M3 19h18V8zM17 19v-4h4' },
];
const modeOf = (m: MeasureMode) => MODES.find((x) => x.key === m)!;

interface SavedMeasure { id: string; data: Measure } // id は bigint なので文字列で届く
const LIVE = '#60a5fa', ALIGNED = '#4ade80', SAVED = '#f59e0b', SELECTED = '#fb7185';

// 吸い付く範囲(px)。指でさっと押すときは広く、狙って合わせるときは狭く
const AIM_PX = 12, TAP_PX = 20;
const HOLD_MS = 160; // 指をこの時間止めると、拡大鏡で狙うモードになる
interface Hover { snap: Snap | null; aim: Aim; loupe: boolean; area: { w: number; h: number } }
/** 押したぶんを計測1件の形にする */
const measureOf = (mode: MeasureMode, points: Snap[]): Measure => {
  const c = mode === 'radius' ? points[0]?.circle : undefined;
  return { mode, points: points.map(({ x, y }) => ({ x, y })), circle: c && { x: c.x, y: c.y, r: c.r } };
};
const onUnlessOff = (v: unknown) => v !== false;

function ModeIcon({ mode, size }: { mode: MeasureMode; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" aria-hidden="true">
      <path d={modeOf(mode).icon} />
    </svg>
  );
}

function BigValue({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="leading-none"><b className="text-3xl" style={{ color: 'var(--accent-blue)' }}>{value}</b><span className="text-sm text-gray-500 ml-1">{unit}</span></div>
    </div>
  );
}

export default function DxfCadViewer({ docId, url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [cad, setCad] = useState<{ viewer: DxfViewerType; index: SnapIndex } | null>(null); // 読み込みが終わった図面
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [mode, setMode] = useState<MeasureMode>('dist');
  const [points, setPoints] = useState<Snap[]>([]);
  const [hover, setHover] = useState<Hover | null>(null); // いま狙っている所
  const [loupeOn, setLoupeOn] = useDeviceSetting('cadLoupe', onUnlessOff);
  // 現在の表示(拡大・移動)を表すアフィン変換。viewChanged のたびに更新し、描画はこれだけを使う
  // （描画中にビューアのrefを読まないため、ワールド→画素の変換をstateに持たせる）。
  const [xform, setXform] = useState<XForm | null>(null);
  // 図面に残した計測（本人だけのもの）
  const [saved, setSaved] = useState<SavedMeasure[]>([]);
  const [savedError, setSavedError] = useState(false);
  const [showSaved, setShowSaved] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loading = !cad && !error;
  // ネイティブのcanvasリスナーから最新の確定点列/モードを参照するためのミラー（再アタッチ不要にする）
  const pointsRef = useRef<Snap[]>([]);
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
        // 文字・寸法を表示するため日本語対応フォントを読み込む。失敗しても図形は出す。
        try {
          await viewer.Load({ url: loadUrl, fonts: ['/fonts/ipaexg.ttf'] });
        } catch {
          if (!alive) { viewer.Destroy(); return; }
          await viewer.Load({ url: loadUrl, fonts: null });
        }
        if (!alive) { viewer.Destroy(); return; }
        // 計測で吸い付く相手を集める（失敗しても、押した所そのままで測れるようにする）
        let index: SnapIndex;
        try { index = buildSnapIndex(viewer.GetDxf()); } catch { index = buildSnapIndex(null); }
        setCad({ viewer, index });
      } catch (e) {
        if (alive) setError(`${e}`);
      } finally {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      }
    })();
    return () => {
      alive = false;
      if (viewer) { try { viewer.Destroy(); } catch { /* ignore */ } }
    };
  }, [url]);

  function fitView() {
    if (!cad) return;
    const v = cad.viewer;
    const b = v.GetBounds();
    const o = v.GetOrigin();
    if (b) v.FitView(b.minX - o.x, b.maxX - o.x, b.minY - o.y, b.maxY - o.y);
  }

  // 残した計測を読み込む
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/documents/${docId}/measures`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json() as { measures: SavedMeasure[] };
        // 読み込み中に残した分があれば、それも残す
        if (alive) setSaved((prev) => [...d.measures, ...prev.filter((x) => !d.measures.some((y) => y.id === x.id))]);
      } catch { if (alive) setSavedError(true); }
    })();
    return () => { alive = false; };
  }, [docId]);

  async function keepMeasure(m: Measure) {
    setSaving(true);
    try {
      const res = await fetch(`/api/documents/${docId}/measures`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m),
      });
      const d = await res.json().catch(() => ({})) as { measure?: SavedMeasure; error?: string };
      if (!res.ok || !d.measure) { alert(d.error ?? '計測を残せませんでした'); return; }
      const added = d.measure;
      setSaved((prev) => [...prev, added]);
      setShowSaved(true);
      setPoints([]); setHover(null); // 続けて次を測れるようにする
    } catch {
      alert('計測を残せませんでした。通信環境を確認してください。');
    } finally { setSaving(false); }
  }

  async function removeMeasure(id: string) {
    try {
      const res = await fetch(`/api/documents/${docId}/measures?measure=${id}`, { method: 'DELETE' });
      if (!res.ok) { alert('計測を消せませんでした'); return; }
      setSaved((prev) => prev.filter((x) => x.id !== id));
    } catch {
      alert('計測を消せませんでした。通信環境を確認してください。');
    }
  }

  function toggleMeasure() {
    setPoints([]); setHover(null);
    setMeasuring((m) => !m);
  }
  function changeMode(m: MeasureMode) {
    setMode(m);
    setPoints([]); setHover(null);
  }

  // キーボード: Esc=測りかけを消す（無ければ計測を終える）、Backspace=1つ戻す
  const started = points.length > 0;
  useEffect(() => {
    if (!measuring) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Backspace') setPoints(undoPoint);
      else if (e.key === 'Escape') { setHover(null); if (started) setPoints([]); else setMeasuring(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [measuring, started]);

  // 計測の操作。dxf-viewer のキャンバスに直接リスナーを付け、拡大・移動はそのまま通す。
  // ・マウス … 動かすと吸い付く所が見え、クリックで決まる。ドラッグ=移動、ホイール=拡大
  // ・指・ペン … さっと押すとその場で決まる。押したまま止めると拡大鏡が出て、動かして合わせ、離すと決まる。
  //   すぐに動かせば図面の移動、2本指なら拡大
  useEffect(() => {
    if (!measuring || !cad) return;
    const { viewer, index } = cad;
    const canvas = viewer.GetCanvas();
    // 狙っている間だけ、図面が指に付いて動かないようにする（公開されていない部品なので型を補う）
    const { controls } = viewer as unknown as { controls: { enabled: boolean } };
    const at = (e: PointerEvent): Px => { const r = canvas.getBoundingClientRect(); return { cx: e.clientX - r.left, cy: e.clientY - r.top }; };
    const gap = (a: Px, b: Px) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
    const snapTo = (p: Px, px: number) => {
      const o = viewer.GetOrigin(), s = viewer.CanvasToSceneCoord(p.cx, p.cy);
      const tol = px * (Math.abs(viewer.CanvasToSceneCoord(p.cx + 1, p.cy).x - s.x) || 1);
      return { snap: snapAt(index, { x: s.x + o.x, y: s.y + o.y }, tol, modeRef.current, pointsRef.current), tol };
    };

    let raf = 0, next: { aim: Aim; loupe: boolean; px: number } | null = null;
    const show = (aim: Aim, loupe: boolean, px = AIM_PX) => {
      next = { aim, loupe, px };
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        if (next) setHover({ snap: snapTo(next.aim, next.px).snap, aim: next.aim, loupe: next.loupe, area: { w: canvas.clientWidth, h: canvas.clientHeight } });
      });
    };
    const hide = () => { next = null; setHover(null); };

    const down = new Set<number>();
    let press: { id: number; start: Px; now: Px; t: number; aim: Px; moved: boolean; aiming: boolean } | null = null;
    let timer = 0, last = { p: { cx: 0, cy: 0 }, t: 0 }, near = false;
    const release = () => { clearTimeout(timer); controls.enabled = true; press = null; };

    const onDown = (e: PointerEvent) => {
      down.add(e.pointerId);
      if (down.size > 1) { release(); hide(); return; } // 2本指は拡大。点は置かない
      const p = at(e), mouse = e.pointerType === 'mouse';
      clearTimeout(timer);
      press = { id: e.pointerId, start: p, now: p, t: e.timeStamp, aim: p, moved: false, aiming: false };
      if (mouse) return;
      show({ ...p, hand: p, touch: true }, false, TAP_PX);
      timer = window.setTimeout(() => {
        if (!press) return;
        press.aiming = true; press.aim = press.now; controls.enabled = false;
        show({ ...press.aim, hand: press.now, touch: true }, true);
      }, HOLD_MS);
    };
    const onMove = (e: PointerEvent) => {
      const p = at(e);
      if (e.pointerType === 'mouse') {
        if (press && e.buttons === 0) { down.clear(); release(); } // 図面の外でボタンを離した
        if (press && (press.moved ||= gap(p, press.start) > 6)) { hide(); return; }
        // 拡大鏡は、大きく動かしている間は出さず、ゆっくりになるか止まったら出す
        const speed = gap(p, last.p) / Math.max(1, e.timeStamp - last.t);
        near = speed < (near ? 1.2 : 0.4);
        last = { p, t: e.timeStamp };
        const aim = { ...p, hand: p, touch: false };
        show(aim, near);
        clearTimeout(timer);
        if (!near) timer = window.setTimeout(() => { near = true; show(aim, true); }, 120);
        return;
      }
      if (!press || press.id !== e.pointerId) return;
      if (press.aiming) {
        // ゆっくり動かすほど狙いの動きを細かくする（最小1/4）。指の太さより細かく合わせられる
        const gain = Math.min(1, Math.max(0.25, gap(p, press.now) / Math.max(1, e.timeStamp - press.t) / 0.5));
        const keep = (v: number, max: number) => Math.max(0, Math.min(max, v));
        press.aim = { cx: keep(press.aim.cx + (p.cx - press.now.cx) * gain, canvas.clientWidth), cy: keep(press.aim.cy + (p.cy - press.now.cy) * gain, canvas.clientHeight) };
        press.now = p; press.t = e.timeStamp;
        show({ ...press.aim, hand: p, touch: true }, true);
      } else if (!press.moved) {
        press.now = p; press.t = e.timeStamp;
        if (gap(p, press.start) > 10) { press.moved = true; clearTimeout(timer); hide(); } // 図面の移動
      }
    };
    const onUp = (e: PointerEvent) => {
      down.delete(e.pointerId);
      if (!press || press.id !== e.pointerId) return;
      const { moved, aiming, aim } = press;
      release();
      if (moved) return;
      const { snap, tol } = snapTo(aiming ? aim : at(e), aiming || e.pointerType === 'mouse' ? AIM_PX : TAP_PX);
      if (snap) setPoints((prev) => placePoint(prev, snap, modeRef.current, tol));
      hide();
    };
    const onCancel = (e: PointerEvent) => { down.delete(e.pointerId); release(); hide(); };
    const onLeave = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !press) { clearTimeout(timer); near = false; hide(); } };
    const onViewChanged = () => { if (next && !press) show(next.aim, next.loupe, next.px); }; // ホイールで拡大したとき

    const cursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointerleave', onLeave);
    viewer.Subscribe('viewChanged', onViewChanged);
    return () => {
      release();
      cancelAnimationFrame(raf);
      canvas.style.cursor = cursor;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      try { viewer.Unsubscribe('viewChanged', onViewChanged); } catch { /* 閉じたあと */ }
    };
  }, [measuring, cad]);

  // 拡大・移動(viewChanged)のたびに、現在の表示変換(xform)を取り込んで計測線を描き直す。
  // 点は図面座標で保持し、描画は xform で画素へ変換するので、計測位置が図面に
  // ぴったり貼り付いたまま追従する（ズレ防止）。
  const overlay = measuring || saved.length > 0; // 図面の上に何か描くか
  useEffect(() => {
    if (!overlay || !cad) return;
    const v = cad.viewer;
    const readXform = () => {
      const o = v.GetOrigin();
      const s0 = v.CanvasToSceneCoord(0, 0);
      const sx = v.CanvasToSceneCoord(1, 0);
      const sy = v.CanvasToSceneCoord(0, 1);
      setXform({ ox: o.x, oy: o.y, s0x: s0.x, s0y: s0.y, ex: (sx.x - s0.x) || 1, ey: (sy.y - s0.y) || 1 });
    };
    readXform(); // 描き始めに一度取り込む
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
  }, [overlay, cad]);

  // いま測っているもの（保存データと同じ形）。狙っている所も、置いたつもりで計算して見せる。
  const upp = xform ? Math.abs(xform.ex) : 0; // 画面の1pxあたりの図面の長さ
  const done = points.length === MODE_POINTS[mode]; // 必要な点が全部置かれた
  const snap = hover?.snap ?? null;
  const aimed = snap ? placePoint(points, snap, mode, AIM_PX * upp) : points;
  const shown = done ? points : aimed;
  const live = measureOf(mode, shown);
  const [p0, p1] = live.points;
  const distance = lengthOf(live);
  // 横(ΔX)・縦(ΔY) の差。直角（水平・垂直）かが一目で分かるように表示する。
  const delta = mode === 'dist' && p0 && p1 ? { dx: Math.abs(p1.x - p0.x), dy: Math.abs(p1.y - p0.y) } : null;
  const liveKind = mode === 'dist' && shown.length === 2 ? shown[1].kind : undefined;
  const aligned = liveKind === 'perp' || liveKind === 'ortho-h' || liveKind === 'ortho-v';
  // 押し分けにくいほど線が混み合っていたら、拡大するよう案内する
  const target = snap ?? points.findLast((p) => !p.auto) ?? null;
  const crowded = useMemo(() => !!cad && !!target && upp > 0 && isCrowded(cad.index, target, 5 * upp), [cad, target, upp]);
  const slope = mode === 'slope' && p0 && p1 ? slopeOf(p0, p1) : null;
  const circle = live.circle;
  const angle = angleOf(live);

  // このアプリのビューア(MediaViewer)と同じボタン作法（白ヘッダー＋淡いボタン）
  const btnBase = 'inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 rounded-lg border text-sm whitespace-nowrap';
  const btn = `${btnBase} border-gray-300 bg-white text-gray-700 hover:bg-gray-50`;
  const btnOn = `${btnBase} text-white font-medium`;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg-app, #f3f4f6)' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <button onClick={onClose} className={`${btn} flex-shrink-0`}><Icon name="chevron-left" size={15} /> 戻る</button>
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <span className="text-[11px] text-gray-400 hidden sm:inline">CAD図面</span>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button onClick={toggleMeasure} className={measuring ? btnOn : btn} style={measuring ? { background: 'var(--accent-blue)', borderColor: 'transparent' } : undefined}>
            <Icon name="tag" size={15} /> 計測
          </button>
          <button className={btn} onClick={fitView}>全体表示</button>
          <a href={url} download={name} className={btn} title="保存"><Icon name="download" size={15} /><span className="hidden sm:inline">保存</span></a>
        </div>
      </div>

      <div className="flex-1 relative min-h-0" style={{ background: '#111317' }}>
        {/* dxf-viewer がこの中に canvas を作る。サイズ確定のため absolute で親いっぱいに。 */}
        <div ref={hostRef} className="absolute inset-0 select-none" style={{ touchAction: 'none', WebkitTouchCallout: 'none' }} />

        {/* 計測モードのプレビュー層。入力は透過（pointer-events:none）し、タップ/移動/拡大は
            dxf-viewer のキャンバスが直接受け取る（＝計測中もズーム・移動できる）。点を置く処理は
            上の useEffect がキャンバスに付けたリスナーで行う。 */}
        {overlay && xform && cad && (
          <div className="absolute inset-0 pointer-events-none">
            <svg className="absolute inset-0 w-full h-full">
              {/* 残した計測。一覧で選んだものは色を変えて手前に描く */}
              {showSaved && [...saved].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId)).map((x) => (
                <MeasureShape key={x.id} m={x.data} f={xform} color={x.id === selectedId ? SELECTED : SAVED} label={x.id === selectedId ? 'always' : 'fit'} />
              ))}
              {measuring && (() => {
                const anchor = !done && points.length > 0 && (mode === 'dist' || mode === 'horiz' || mode === 'vert') ? toPx(xform, points[points.length - 1]) : null;
                const pressed = points.filter((p) => !p.auto);
                return (
                  <>
                    {/* 整列ガイド: 直前の点を通る水平・垂直の補助線（直角が分かるように） */}
                    {anchor && (
                      <g stroke="#60a5fa" strokeWidth={1} strokeDasharray="4 5" opacity={0.6}>
                        <line x1={0} y1={anchor.cy} x2={99999} y2={anchor.cy} />
                        <line x1={anchor.cx} y1={0} x2={anchor.cx} y2={99999} />
                      </g>
                    )}
                    {snap && <PickedLine s={snap} f={xform} />}
                    {/* 計測線。整列・垂直時は緑で強調 */}
                    <MeasureShape m={live} f={xform} color={aligned ? ALIGNED : LIVE} />
                    {shown.filter((p) => p.kind === 'corner').map((p) => <SnapMark key="corner" kind="corner" at={toPx(xform, p)} faint />)}
                    {pressed.map((p, i) => <SnapMark key={i} kind={p.kind} at={toPx(xform, p)} label={MODE_POINTS[mode] > 1 ? `${i + 1}` : undefined} />)}
                    {snap && <SnapMark kind={snap.kind} at={toPx(xform, snap)} label={hover?.loupe && loupeOn ? undefined : SNAP_NAME[snap.kind]} />}
                  </>
                );
              })()}
            </svg>
          </div>
        )}

        {/* 拡大鏡。押さえようとしている所を大きく見せる */}
        {measuring && cad && xform && hover?.loupe && loupeOn && (
          <CadLoupe viewer={cad.viewer} index={cad.index} aim={hover.aim} area={hover.area} snap={snap} live={measureOf(mode, aimed)} liveColor={aligned && !done ? ALIGNED : LIVE} f={xform} />
        )}

        {/* 計測の情報バー（右上・縦。スマホは図面を隠さないよう下に横長）。数値が常に同じ位置に出て見やすい。 */}
        {measuring && (
          <div className="absolute inset-x-2 bottom-2 max-h-[45%] sm:inset-x-auto sm:bottom-auto sm:top-3 sm:right-3 sm:w-56 sm:max-h-[calc(100%-1.5rem)] overflow-y-auto bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-2.5 sm:p-3 flex flex-col gap-2 sm:gap-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer py-1" title="押さえようとしている所を拡大して見せます">
                <input type="checkbox" checked={loupeOn} onChange={(e) => setLoupeOn(e.target.checked)} className="w-4 h-4" />
                拡大鏡
              </label>
              <span className="flex gap-1">
                <button onClick={() => setPoints(undoPoint)} disabled={!started} className="text-xs font-medium px-2 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40">1つ戻す</button>
                <button onClick={() => { setPoints([]); setHover(null); }} disabled={!started} className="text-xs font-medium px-2 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40">やり直す</button>
              </span>
            </div>
            {/* 計測の種類 */}
            <div className="grid grid-cols-6 sm:grid-cols-3 gap-1">
              {MODES.map((m) => (
                <button key={m.key} onClick={() => changeMode(m.key)} aria-pressed={mode === m.key}
                  className={`flex flex-col items-center gap-0.5 py-1.5 rounded-lg border text-[10px] sm:text-[11px] whitespace-nowrap font-medium ${mode === m.key ? 'text-white border-transparent' : 'text-gray-600 bg-white border-gray-300 hover:bg-gray-50'}`}
                  style={mode === m.key ? { background: 'var(--accent-blue)' } : undefined}>
                  <ModeIcon mode={m.key} size={22} />
                  {m.label}
                </button>
              ))}
            </div>

            {/* 次にすること（CADのコマンド案内と同じ役目） */}
            {!done && <div className="text-xs font-bold leading-snug" style={{ color: 'var(--accent-blue)' }}>{modeOf(mode).hints[points.length]}</div>}

            {distance !== null ? (
              <div className="flex sm:flex-col items-end sm:items-start flex-wrap gap-x-4 gap-y-1.5">
                <BigValue label={mode === 'horiz' ? '水平距離' : mode === 'vert' ? '垂直距離' : '距離'} value={mm1(distance)} unit="mm" />
                {delta && (
                  <div className="flex gap-3 text-xs text-gray-600">
                    <span>横 <b className="text-gray-800">{mm1(delta.dx)}</b></span>
                    <span>縦 <b className="text-gray-800">{mm1(delta.dy)}</b></span>
                  </div>
                )}
                <div className="flex flex-wrap gap-1">
                  {liveKind === 'perp' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>⊥ 垂直</span>}
                  {liveKind === 'ortho-h' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>水平</span>}
                  {liveKind === 'ortho-v' && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#dcfce7', color: '#15803d' }}>垂直</span>}
                  {done && <span className="text-gray-400 text-[11px]">（参考値）</span>}
                </div>
              </div>
            ) : circle ? (
              <div className="flex sm:flex-col gap-x-6 gap-y-2">
                <BigValue label="半径" value={`R ${mm1(circle.r)}`} unit="mm" />
                <BigValue label="直径" value={`φ ${mm1(circle.r * 2)}`} unit="mm" />
              </div>
            ) : angle !== null ? (
              <BigValue label="角度" value={angle.toFixed(1)} unit="°" />
            ) : slope ? (
              <div className="flex sm:flex-col items-end sm:items-start flex-wrap gap-x-4 gap-y-1.5">
                <BigValue label="勾配（水平からの角度）" value={slope.deg.toFixed(2)} unit="°" />
                <div className="flex gap-3 text-xs text-gray-600">
                  <span>勾配 <b className="text-gray-800">{slope.percent === null ? '—（垂直）' : `${slope.percent.toFixed(2)}%`}</b></span>
                  <span>比 <b className="text-gray-800">{slope.ratio === null ? '水平' : ratioText(slope.ratio)}</b></span>
                </div>
              </div>
            ) : null}

            {crowded && <div className="text-[11px] leading-snug rounded-lg px-2 py-1.5" style={{ background: '#fef3c7', color: '#92400e' }}>線が混み合っています。図面を拡大すると正確に押さえられます。</div>}

            {done && (
              <button onClick={() => keepMeasure(live)} disabled={saving} className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-50" style={{ background: 'var(--accent-blue)' }}>
                <Icon name={saving ? 'spinner' : 'pin'} size={15} className={saving ? 'animate-spin' : ''} /> 図面に残す
              </button>
            )}

            {/* 残した計測の一覧（本人だけに見える） */}
            {savedError && <div className="text-[11px] text-red-600">残した計測を読み込めませんでした。開き直してください。</div>}
            {saved.length > 0 && (
              <div className="border-t border-gray-200 pt-2 flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-500">残した計測（{saved.length}）</span>
                  <button onClick={() => setShowSaved((v) => !v)} className="text-xs font-medium px-2 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">{showSaved ? '隠す' : '表示'}</button>
                </div>
                {showSaved && (
                  <ul className="max-h-40 overflow-y-auto flex flex-col">
                    {saved.map((x) => (
                      <li key={x.id} className={`flex items-center rounded-lg ${x.id === selectedId ? 'bg-rose-50' : ''}`}>
                        <button onClick={() => setSelectedId((v) => (v === x.id ? null : x.id))} aria-pressed={x.id === selectedId} title="図面上の位置を示す" className="flex-1 min-w-0 flex items-center gap-1.5 px-1 py-1.5 text-left text-xs text-gray-700">
                          <ModeIcon mode={x.data.mode} size={16} />
                          <span className="truncate">{measureText(x.data)}</span>
                        </button>
                        <button onClick={() => removeMeasure(x.id)} title="この計測を消す" aria-label={`${measureText(x.data)} を消す`} className="px-2 py-1.5 text-gray-400 hover:text-red-500"><Icon name="close" size={13} /></button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="text-[11px] text-gray-400">自分だけに見えます</div>
              </div>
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
        {measuring
          ? <>指：長押しで拡大鏡。動かして合わせ、離すと決まります<span className="hidden sm:inline">（すぐ離してもOK）／マウス：クリックで決定・ドラッグで移動・ホイールで拡大</span></>
          : '指2本でピンチ拡大／1本で移動・PCはホイールで拡大'}
      </div>
    </div>
  );
}
