'use client';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '@/components/Icon';
import CadCheckNote from '@/components/CadCheckNote';
import CadLoupe, { type Aim } from '@/components/CadLoupe';
import { MeasureShape, PickedLine, SNAP_NAME, SnapMark } from '@/components/cadOverlay';
import type { CadInfo } from '@/lib/cadDrawing';
import { MODE_POINTS, angleOf, lengthOf, measureText, mm1, ratioText, slopeOf, type Measure, type MeasureMode } from '@/lib/cadMeasure';
import { isCrowded, placePoint, snapAt, snapIndexOf, undoPoint, type Snap, type SnapIndex } from '@/lib/cadSnap';
import { PAPER_COLOR, openView, toPx, toWorld, type CadView, type Px } from '@/lib/cadView';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { loadDrawing, type Step } from '@/lib/loadDrawing';

// DXFをシステム内で表示する。原本はサーバーで前もって読み取り・照合してあり(lib/loadDrawing.ts)、ここでは描くだけ。
// デザインはこのアプリの画像/PDFビューア(MediaViewer)と同じ作法に揃える。
// - 指のピンチで拡大、1本指のドラッグで移動。PCはホイールで拡大・ドラッグで移動。
// - 「計測」で 寸法・水平・垂直・半径/直径・角度・勾配 を測れる。押さえる所は拡大鏡で確かめられる。
// - 測った結果は「図面に残す」で保存でき、次に開いたときも表示される（本人だけに見える）。
// - 画面に描くのも、計測で吸い付くのも、原本と照合した同じ数字を使う。照合の結果は左下に出す。

interface Props {
  docId: number; // 残した計測の保存先
  url: string;
  name: string;
  onClose: () => void;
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
const never = () => () => {}; // 見え方の変化を追わないとき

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
  const [cad, setCad] = useState<{ view: CadView; index: SnapIndex; info: CadInfo } | null>(null); // 読み込みが終わった図面
  const [step, setStep] = useState<Step>({ kind: 'load' }); // 読み込みの途中の様子
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [mode, setMode] = useState<MeasureMode>('dist');
  const [points, setPoints] = useState<Snap[]>([]);
  const [hover, setHover] = useState<Hover | null>(null); // いま狙っている所
  const [loupeOn, setLoupeOn] = useDeviceSetting('cadLoupe', onUnlessOff);
  // 図面に残した計測（本人だけのもの）
  const [saved, setSaved] = useState<SavedMeasure[]>([]);
  const [savedError, setSavedError] = useState(false);
  const [showSaved, setShowSaved] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // ネイティブのcanvasリスナーから最新の確定点列/モードを参照するためのミラー（再アタッチ不要にする）
  const pointsRef = useRef<Snap[]>([]);
  const modeRef = useRef<MeasureMode>('dist');
  useEffect(() => { pointsRef.current = points; }, [points]);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  // 図面を読み込んで描く。描く部品(lib/cadView.ts)は、この枠の中に自分の canvas を置く
  useEffect(() => {
    const stop = new AbortController();
    let view: CadView | null = null;
    (async () => {
      try {
        const drawing = await loadDrawing(docId, url, { signal: stop.signal, retry: attempt > 0, say: setStep });
        if (stop.signal.aborted || !hostRef.current) return;
        view = openView(hostRef.current, drawing);
        setCad({ view, index: snapIndexOf(drawing), info: drawing.info });
      } catch (e) {
        if (!stop.signal.aborted) setError(e instanceof Error ? e.message : `${e}`);
      }
    })();
    return () => { stop.abort(); view?.close(); };
  }, [docId, url, attempt]);

  function openAgain() {
    setError(null); setStep({ kind: 'load' }); setAttempt((n) => n + 1);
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

  // 計測の操作。図面のキャンバスに直接リスナーを付け、拡大・移動はそのまま通す。
  // ・マウス … 動かすと吸い付く所が見え、クリックで決まる。ドラッグ=移動、ホイール=拡大
  // ・指・ペン … さっと押すとその場で決まる。押したまま止めると拡大鏡が出て、動かして合わせ、離すと決まる。
  //   すぐに動かせば図面の移動、2本指なら拡大
  useEffect(() => {
    if (!measuring || !cad) return;
    const { view, index } = cad, { canvas } = view;
    const at = (e: PointerEvent): Px => { const r = canvas.getBoundingClientRect(); return { cx: e.clientX - r.left, cy: e.clientY - r.top }; };
    const gap = (a: Px, b: Px) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
    const snapTo = (p: Px, px: number) => {
      const f = view.now(), tol = px / f.k;
      return { snap: snapAt(index, toWorld(f, p), tol, modeRef.current, pointsRef.current), tol };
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
    const release = () => { clearTimeout(timer); view.hold(false); press = null; };

    const onDown = (e: PointerEvent) => {
      down.add(e.pointerId);
      if (down.size > 1) { release(); hide(); return; } // 2本指は拡大。点は置かない
      const p = at(e), mouse = e.pointerType === 'mouse';
      if (mouse && e.button !== 0) return; // ホイールや右ボタンのドラッグは、図面の移動だけ
      clearTimeout(timer);
      press = { id: e.pointerId, start: p, now: p, t: e.timeStamp, aim: p, moved: false, aiming: false };
      if (mouse) return;
      show({ ...p, hand: p, touch: true }, false, TAP_PX);
      timer = window.setTimeout(() => {
        if (!press) return;
        press.aiming = true; press.aim = press.now; view.hold(true); // 狙っている間は、図面が指に付いて動かないようにする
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

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointerleave', onLeave);
    const unwatch = view.watch(onViewChanged);
    return () => {
      release();
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      unwatch();
    };
  }, [measuring, cad]);

  // 図面の上に描くもの（計測の線・印）の位置。点は図面座標のまま持ち、いまの見え方で画素に直す。
  // 図面を描き直すのと同じコマで更新されるので、動かしている間もずれない。
  const overlay = measuring || saved.length > 0; // 図面の上に何か描くか
  const xform = useSyncExternalStore(cad && overlay ? cad.view.watch : never, () => cad?.view.now() ?? null, () => null);

  // いま測っているもの（保存データと同じ形）。狙っている所も、置いたつもりで計算して見せる。
  const upp = xform ? 1 / xform.k : 0; // 画面の1pxあたりの図面の長さ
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
          <button className={btn} onClick={() => cad?.view.fit()}>全体表示</button>
          <a href={url} download={name} className={btn} title="保存"><Icon name="download" size={15} /><span className="hidden sm:inline">保存</span></a>
        </div>
      </div>

      <div className="flex-1 relative min-h-0" style={{ background: PAPER_COLOR }}>
        {/* この中に canvas ができる。サイズ確定のため absolute で親いっぱいに。 */}
        <div ref={hostRef} className="absolute inset-0 select-none" style={{ touchAction: 'none', WebkitTouchCallout: 'none', cursor: measuring ? 'crosshair' : 'grab' }} />

        {/* 計測モードのプレビュー層。入力は透過（pointer-events:none）し、タップ/移動/拡大は
            図面のキャンバスが直接受け取る（＝計測中もズーム・移動できる）。点を置く処理は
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
          <CadLoupe view={cad.view} index={cad.index} aim={hover.aim} area={hover.area} snap={snap} live={measureOf(mode, aimed)} liveColor={aligned && !done ? ALIGNED : LIVE} f={xform} />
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

        {cad && <CadCheckNote info={cad.info} hideOnPhone={measuring} />}

        {!cad && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-300 gap-2 px-6 text-center">
            <Icon name="spinner" size={24} className="animate-spin" />
            <div className="text-sm">{step.kind === 'load' ? '図面を読み込んでいます…' : step.kind === 'here' ? 'この端末で図面を読み取っています…' : `図面を準備しています…${step.waiting ? `（あと${step.waiting}件待ち）` : ''}`}</div>
            {step.kind !== 'load' && <div className="text-xs text-gray-400">{step.kind === 'wait' ? '準備は最初の1回だけです。次からはすぐ開きます。' : 'サーバーで準備できなかったため、少し時間がかかります。'}</div>}
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-red-400 gap-2 text-sm px-4 text-center">
            表示できませんでした。「保存」でCADソフトで開いてください。
            <span className="text-xs text-gray-500 break-all">{error}</span>
            <button className={btn} onClick={openAgain}><Icon name="refresh" size={15} /> もう一度</button>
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
