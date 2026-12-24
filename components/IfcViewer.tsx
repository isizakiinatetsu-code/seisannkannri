'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import Icon from '@/components/Icon';
import IfcFilterPanel from '@/components/IfcFilterPanel';
import { countOf, describePart, listProducts, visibleParts, type Filter, type PartInfo, type PartTable, type Product } from '@/lib/ifcParts';
import { boxesOfParts, boxOfParts, createPartState, createPicker, setShown, withPartState, PRODUCT_COLOR, SELECTED_COLOR } from '@/lib/ifcPick';
import { createGrid, GRID_LAYER, type GridData } from '@/lib/ifcGrid';
import { boxCorners, fitDistance, FIRST_VIEW } from '@/lib/fitView';
import { isCurrentModel, rebuildState, type ModelStatus, type RebuildState } from '@/lib/ifcModel';

// IFC（BIM 3Dモデル）をシステム内で3D表示する。
// 「事前変換したGLB」を読む（軽量・iPadでも数秒で開く）。まだ無ければサーバーの変換を待つ。
// IFCをブラウザで直接解析するのは、大きいモデルだと数分かかり落ちることもあるため、
// 利用者が自分で選んだときだけにする。
// 見た目は鋼材グレー＋面ごとの陰影。「色分け」でIFCに付いている色に切り替えられる。
// 部材をタップすると、名前・断面・寸法などを出し、その部材と同じ製品を光らせる。
// 「種類と台数」で柱・大梁などや工区を選ぶとその製品だけを、「この製品だけ表示」で1台だけを出す。

interface Props {
  url: string; // IFCの配信URL（フォールバック用）
  name: string;
  onClose: () => void;
  docId?: number; // 変換済みモデルの問い合わせ用
}

const ALL: Filter = { kind: null, area: null };
interface Solo { lo: number; hi: number; name: string }
// 読み込んだモデルへの操作（画面のボタンから使う）
interface Controls3d { show: (f: Filter, solo: Solo | null) => void; grid: (on: boolean) => void }

type DoneGroup = { color: number[]; positions: Float32Array; normals: Float32Array; indices: Uint32Array };

// flatShading: 法線を持たないGLBでも、鋼材の角がくっきり出る。
const steel = (p: THREE.MeshStandardMaterialParameters) =>
  new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.14, side: THREE.DoubleSide, flatShading: true, ...p });
const GREY = 0x939ba4;

// 1つの形状に「グレー」と「IFCの色」の両方の材質を用意し、切り替えはどちらを使うかだけにする。
interface Look { mesh: THREE.Mesh; grey: THREE.Material; color: THREE.Material }
function applyLook(looks: Look[], colored: boolean) {
  for (const l of looks) l.mesh.material = colored ? l.color : l.grey;
}

export default function IfcViewer({ url, name, onClose, docId }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<() => void>(() => {});
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const looksRef = useRef<Look[]>([]);
  const [colored, setColored] = useState(false);
  const coloredRef = useRef(false);
  // タップした部材。info=null は「このモデルには部材情報が無い」の案内
  const [picked, setPicked] = useState<{ info: PartInfo | null; product?: Solo } | null>(null);
  // 種類・工区の絞り込みと、1台だけの表示（solo が優先）
  const [products, setProducts] = useState<Product[]>([]);
  const [filter, setFilter] = useState<Filter>(ALL);
  const [solo, setSolo] = useState<Solo | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [hasGrid, setHasGrid] = useState(false);
  const [gridOn, setGridOn] = useState(true);
  const controls3dRef = useRef<Controls3d | null>(null);
  const tapRef = useRef<(x: number, y: number) => void>(() => {});
  const unselectRef = useRef<() => void>(() => {}); // 光っている部材を元に戻す

  // 表示ソース: 開くたびにサーバーへ問い合わせ、変換済みならGLBを読む。まだなら変換を待つ（ポーリング）。
  // 一覧が持っているパスは使わない。一覧を開いた後に作り直されると、古いモデルを開いてしまうため。
  const [glbUrl, setGlbUrl] = useState<string | null>(null);
  const [useFallback, setUseFallback] = useState(!docId);
  const [failed, setFailed] = useState(false);
  const [job, setJob] = useState<{ progress: number; waiting: number } | null>(null);
  const waiting = !glbUrl && !useFallback && !failed; // 変換中の待機表示
  // 旧版のモデルを開いている間は、サーバーでの作り直しの様子を案内する
  const [rebuild, setRebuild] = useState<RebuildState | null>(null);
  const oldModel = !!glbUrl && !isCurrentModel(glbUrl);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'parsing' | 'building' | 'done' | 'error'>('idle');

  // --- 変換が終わるのを待つ。中断されていた変換は、この問い合わせでサーバーが再開する ---
  useEffect(() => {
    if (!(waiting || oldModel) || !docId) return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/documents/${docId}/status`, { cache: 'no-store' });
        if (!res.ok || stop) return;
        const j = await res.json() as ModelStatus;
        if (stop) return;
        if (glbUrl) { setRebuild(rebuildState(glbUrl, j)); return; }
        if (j.model_status === 'ready' && j.model_path) setGlbUrl(j.model_path);
        else if (j.model_status === 'failed') setFailed(true);
        else setJob(j.progress === undefined ? null : { progress: j.progress, waiting: j.waiting ?? 0 });
      } catch { /* ネットワーク一時エラーは次回再試行 */ }
    };
    tick();
    const iv = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(iv); };
  }, [waiting, oldModel, glbUrl, docId]);

  async function retryConversion() {
    try {
      const res = await fetch(`/api/documents/${docId}/status`, { method: 'POST' });
      if (res.ok) { setJob(null); setFailed(false); setRebuild(null); }
    } catch { /* 失敗表示のまま。もう一度押せる */ }
  }

  function openRebuilt(path: string) {
    setPicked(null);
    setRebuild(null);
    setGlbUrl(path);
  }

  function closeInfo() {
    unselectRef.current();
    setPicked(null);
  }

  function changeView(f: Filter, s: Solo | null) {
    controls3dRef.current?.show(f, s);
    setFilter(f);
    setSolo(s);
    if (!s) setPicked(null); // 隠れた部材の情報を残さない
  }

  function toggleGrid() {
    controls3dRef.current?.grid(!gridOn);
    setGridOn(!gridOn);
  }

  function toggleColor() {
    coloredRef.current = !coloredRef.current;
    setColored(coloredRef.current);
    applyLook(looksRef.current, coloredRef.current);
  }

  // --- three.js の共通セットアップ。戻り値の add に Object3D を足して frame() で画角合わせ ---
  function initThree(host: HTMLDivElement) {
    const w = host.clientWidth || 800, h = host.clientHeight || 600;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2b3139);
    const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 1e7);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xeaf0f6, 0x4a5058, 2.4));
    const d1 = new THREE.DirectionalLight(0xffffff, 2.2); d1.position.set(0.6, 1, 0.5); scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xdfe6ef, 0.9); d2.position.set(-0.6, 0.4, -0.7); scene.add(d2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    const viewHelper = new ViewHelper(camera, renderer.domElement);
    const state = createPartState();
    const picker = createPicker(renderer, scene, camera, state);
    camera.layers.enable(GRID_LAYER);
    // 「タップ」だけを拾う。回転のドラッグや2本指の操作では部材を選ばない
    let down: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
      if (viewHelper.handleClick(e)) return; // 右下の軸
      const r = renderer.domElement.getBoundingClientRect();
      tapRef.current(e.clientX - r.left, e.clientY - r.top);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    // 画面に収める範囲。全体と、1台だけ表示しているときのその製品。
    interface Extent { center: THREE.Vector3; points: THREE.Vector3[] }
    let whole: Extent = { center: new THREE.Vector3(), points: [] };
    let focus: Extent | null = null;
    let grid: ReturnType<typeof createGrid> | null = null;
    const frame = (obj: THREE.Object3D, gridData?: GridData) => {
      const box = new THREE.Box3().setFromObject(obj);
      const center = box.getCenter(new THREE.Vector3());
      obj.position.sub(center); // 原点中心へ
      whole = { center: new THREE.Vector3(), points: boxCorners(box.translate(center.clone().negate())) };
      if (gridData) {
        grid = createGrid(gridData);
        obj.add(grid.group);
        grid.resize(host.clientHeight || h, camera.fov);
        whole.points.push(...grid.ends.map((p) => p.clone().sub(center)));
      }
      fit();
    };
    const focusOn = (box: THREE.Box3 | null) => {
      focus = box && !box.isEmpty() ? { center: box.getCenter(new THREE.Vector3()), points: boxCorners(box) } : null;
      fit();
    };
    const fit = () => {
      const { center, points } = focus ?? whole;
      const dist = fitDistance(points, center, camera.fov, camera.aspect) || 1;
      camera.near = Math.max(dist / 1000, 0.01);
      camera.far = dist * 1000;
      camera.updateProjectionMatrix();
      camera.position.copy(FIRST_VIEW).multiplyScalar(dist).add(center);
      controls.target.copy(center);
      controls.update();
    };
    fitRef.current = fit;

    const clock = new THREE.Clock();
    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const delta = clock.getDelta();
      if (viewHelper.animating) viewHelper.update(delta);
      controls.update();
      renderer.render(scene, camera);
      // 軸は建物の絵に重ねて描く。自動消去を切らないと、建物ごと消えて真っ黒になる。
      renderer.autoClear = false;
      viewHelper.render(renderer);
      renderer.autoClear = true;
    };
    animate();

    const resize = () => {
      const nw = host.clientWidth, nh = host.clientHeight;
      if (!nw || !nh) return;
      camera.aspect = nw / nh; camera.updateProjectionMatrix(); renderer.setSize(nw, nh);
      grid?.resize(nh, camera.fov);
    };
    const ro = new ResizeObserver(resize); ro.observe(host);

    const cleanup = () => {
      cancelAnimationFrame(raf);
      try { ro.disconnect(); } catch { /* ignore */ }
      tapRef.current = () => {};
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      picker.dispose();
      grid?.dispose();
      state.shown.value.dispose();
      try { viewHelper.dispose(); } catch { /* ignore */ }
      try { controls.dispose(); } catch { /* ignore */ }
      try { renderer.dispose(); renderer.domElement.remove(); } catch { /* ignore */ }
    };
    const showGrid = (on: boolean) => { if (grid) grid.group.visible = on; };
    return { scene, state, frame, focusOn, showGrid, cleanup, pick: picker.pick };
  }

  // --- GLB を読む（既定・軽量） ---
  useEffect(() => {
    if (!glbUrl) return;
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    setPhase('loading'); setError(null);
    const three = initThree(host);
    const disposables: THREE.BufferGeometry[] = [];
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      glbUrl,
      (gltf) => {
        if (disposed) return;
        const parts = gltf.scene.userData.parts as PartTable | undefined;
        const gridData = gltf.scene.userData.grid as GridData | undefined;
        const { state } = three;
        const grey = withPartState(steel({ color: GREY }), state);
        const colors = new Map<THREE.Material, THREE.Material>();
        const looks: Look[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const src = mesh.material as THREE.MeshStandardMaterial;
          let color = colors.get(src);
          if (!color) { color = withPartState(steel({ color: src.color, transparent: src.transparent, opacity: src.opacity }), state); colors.set(src, color); }
          looks.push({ mesh, grey, color });
          disposables.push(mesh.geometry as THREE.BufferGeometry);
        });
        looksRef.current = looks;
        applyLook(looks, coloredRef.current);
        three.scene.add(gltf.scene);
        three.frame(gltf.scene, gridData);
        const list = parts ? listProducts(parts, (ids) => boxesOfParts(gltf.scene, ids)) : [];
        let alone = false; // 1台だけ表示している間は、製品全体を黄色にしない
        const light = (sel: number, [lo, hi]: [number, number]) => {
          state.sel.value = sel; state.lo.value = lo; state.hi.value = hi;
        };
        unselectRef.current = () => light(-1, [0, -1]);
        tapRef.current = (x, y) => {
          if (!parts) { setPicked({ info: null }); return; }
          const i = three.pick(x, y);
          if (i === null) { light(-1, [0, -1]); setPicked(null); return; } // 何もない所をタップしたら解除
          const p = list.find((q) => i >= q.lo && i <= q.hi);
          light(i, p && !alone ? [p.lo, p.hi] : [0, -1]);
          const info = describePart(parts, i);
          const mark = info.sections.flatMap((x) => x.rows).find(([k]) => k === '製品符号')?.[1];
          setPicked({ info, product: p && { lo: p.lo, hi: p.hi, name: mark ? `製品 ${mark}` : '選んだ製品' } });
        };
        controls3dRef.current = {
          show: (f, s) => {
            const moved = alone || !!s;
            alone = !!s;
            light(-1, [0, -1]);
            if (!parts) return;
            const flags = s ? new Uint8Array(parts.p.length).fill(1, s.lo, s.hi + 1)
              : f.kind === null && f.area === null ? null : visibleParts(parts, list, f);
            setShown(state, flags);
            if (moved) three.focusOn(s && boxOfParts(gltf.scene, s.lo, s.hi)); // 絞り込みでは見ている向きを変えない
          },
          grid: three.showGrid,
        };
        setProducts(list);
        setFilter(ALL);
        setSolo(null);
        setHasGrid(!!gridData);
        setGridOn(true);
        setPhase('done');
      },
      undefined,
      (e) => { if (!disposed) { setError('3Dモデルの読み込みに失敗しました: ' + String(e).slice(0, 160)); setPhase('error'); } },
    );
    return () => {
      disposed = true;
      controls3dRef.current = null;
      three.cleanup();
      for (const g of disposables) { try { g.dispose(); } catch { /* ignore */ } }
    };
  }, [glbUrl]);

  // --- フォールバック: IFC を Worker で直接解析 ---
  useEffect(() => {
    if (!useFallback) return;
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    setPhase('loading'); setError(null);
    const worker = new Worker(new URL('../workers/ifcParse.worker.ts', import.meta.url));
    let three: ReturnType<typeof initThree> | null = null;
    const disposables: THREE.BufferGeometry[] = [];

    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = await res.arrayBuffer();
        if (disposed) return;
        setPhase('parsing');
        worker.postMessage({ buffer: buf }, [buf]);
      } catch (e) {
        if (!disposed) { setError('ファイルの取得に失敗しました: ' + String(e).slice(0, 160)); setPhase('error'); }
      }
    })();

    worker.onmessage = (ev: MessageEvent) => {
      if (disposed) return;
      const msg = ev.data as { type: string; pct?: number; groups?: DoneGroup[]; message?: string };
      if (msg.type === 'progress') setPct(msg.pct ?? 0);
      else if (msg.type === 'error') { setError(msg.message ?? '解析に失敗しました'); setPhase('error'); }
      else if (msg.type === 'done') {
        setPhase('building');
        try {
          three = initThree(host);
          const model = new THREE.Group();
          const grey = steel({ color: GREY });
          const looks: Look[] = [];
          for (const g of (msg.groups ?? [])) {
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
            geom.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
            geom.setIndex(new THREE.BufferAttribute(g.indices, 1));
            const [cr, cg, cb, ca] = g.color;
            const mesh = new THREE.Mesh(geom, grey);
            looks.push({ mesh, grey, color: steel({ color: new THREE.Color(cr, cg, cb), transparent: ca < 0.98, opacity: ca }) });
            model.add(mesh);
            disposables.push(geom);
          }
          looksRef.current = looks;
          applyLook(looks, coloredRef.current);
          // web-ifc は常に Y が上で出力するので、向きの補正は不要。
          three.scene.add(model);
          three.frame(model);
          tapRef.current = () => setPicked({ info: null });
          setPhase('done');
        } catch (e) {
          setError('3D表示の構築に失敗しました: ' + String(e).slice(0, 160)); setPhase('error');
        }
      }
    };

    return () => {
      disposed = true;
      try { worker.terminate(); } catch { /* ignore */ }
      three?.cleanup();
      for (const g of disposables) { try { g.dispose(); } catch { /* ignore */ } }
    };
  }, [useFallback, url]);

  const filtered = filter.kind !== null || filter.area !== null;
  const hasKinds = products.some((p) => p.kind);
  const chip = 'pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold shadow-lg';
  const btn = 'inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap flex-shrink-0';
  const busy = (glbUrl && phase !== 'done' && phase !== 'error') || (useFallback && (phase === 'loading' || phase === 'parsing' || phase === 'building'));

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg-app, #f3f4f6)' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <button onClick={onClose} className={btn}><Icon name="chevron-left" size={16} /> 戻る</button>
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <span className="text-[11px] text-gray-400 hidden sm:inline whitespace-nowrap">3Dモデル</span>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button className={btn} onClick={toggleColor} disabled={phase !== 'done'} aria-pressed={colored}>{colored ? 'グレー表示' : '色分け'}</button>
          <button className={btn} onClick={() => fitRef.current()} disabled={phase !== 'done'}>全体表示</button>
          <a href={url} download={name} className={btn} title="保存"><Icon name="download" size={15} /><span className="hidden sm:inline">保存</span></a>
        </div>
      </div>

      <div className="flex-1 relative min-h-0" style={{ background: '#2b3139' }}>
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />

        {/* 左上: 種類と台数・通り芯。何かを絞り込んでいる間は、その内容と戻すボタンを出す */}
        {phase === 'done' && glbUrl && (
          <div className="absolute left-2 top-2 sm:left-3 sm:top-3 max-h-[54%] sm:max-h-[calc(100%-24px)] max-w-[calc(100%-16px)] flex flex-col items-start gap-2 pointer-events-none">
            <div className="flex flex-wrap gap-2">
              {hasKinds && (
                <button className={`${chip} ${panelOpen ? 'text-white' : 'bg-white text-gray-700'}`} style={panelOpen ? { background: '#2563eb' } : undefined} aria-pressed={panelOpen} onClick={() => setPanelOpen(!panelOpen)}>
                  <Icon name="building" size={15} /> 種類と台数
                </button>
              )}
              {hasGrid && (
                <button className={`${chip} ${gridOn ? 'text-white' : 'bg-white text-gray-700'}`} style={gridOn ? { background: '#2563eb' } : undefined} aria-pressed={gridOn} onClick={toggleGrid}>
                  通り芯
                </button>
              )}
            </div>
            {(solo || filtered) && (
              <button className={`${chip} bg-amber-100 text-amber-900 text-left`} onClick={() => changeView(solo ? filter : ALL, null)}>
                {solo ? `${solo.name} だけを表示中`
                  : `${[filter.kind, filter.area === '' ? '工区なし' : filter.area && `工区 ${filter.area}`].filter(Boolean).join('・')}：${countOf(products, filter).toLocaleString('ja-JP')}台`}
                <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs underline"><Icon name="close" size={12} />戻す</span>
              </button>
            )}
            {oldModel && (
              <div className={`${chip} bg-white text-gray-700 font-normal flex-wrap`}>
                {rebuild?.kind === 'ready' ? <>新しい3Dモデルができました<button className={btn} onClick={() => openRebuilt(rebuild.path)}>新しいモデルを開く</button></>
                  : rebuild?.kind === 'stopped' ? <>新しい3Dモデルを作れませんでした<button className={btn} onClick={retryConversion}>もう一度作る</button></>
                    : <>通り芯つきのモデルを準備中{rebuild && `（${rebuild.waiting > 0 ? `あと${rebuild.waiting}件待ち` : `${rebuild.progress}%`}）`}</>}
              </div>
            )}
            {panelOpen && hasKinds && (
              // スマホでは下に部材情報が出ている間は引っ込める（両方出すとモデルが見えない）
              <div className={`pointer-events-auto min-h-0 ${picked ? 'hidden sm:flex' : 'flex'}`}>
                <IfcFilterPanel products={products} filter={filter} onChange={(f) => changeView(f, null)} onClose={() => setPanelOpen(false)} />
              </div>
            )}
          </div>
        )}

        {/* タップした部材の情報。スマホでは下、それ以外は右上（右下の軸128px角には重ねない） */}
        {picked && phase === 'done' && (
          <div className="absolute inset-x-2 bottom-2 max-h-[42%] sm:inset-x-auto sm:bottom-auto sm:top-3 sm:right-3 sm:w-64 sm:max-h-[calc(100%-160px)] overflow-y-auto bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-3 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold text-base leading-snug break-all">{picked.info ? picked.info.title : '部材情報がまだありません'}</span>
              <button onClick={closeInfo} aria-label="部材情報を閉じる" className="p-1 text-gray-400 hover:text-gray-700 flex-shrink-0"><Icon name="close" size={15} /></button>
            </div>
            {!picked.info && (
              <div className="text-xs text-gray-600">
                {useFallback ? 'この端末で直接開いたモデルでは、部材情報を表示できません。'
                  : '部材情報つきのモデルをサーバーで作っています。IFCの入れ直しは不要です。進み具合は左上に出ます。'}
              </div>
            )}
            {picked.product && !solo && (
              <button className={`${btn} justify-center font-bold`} onClick={() => changeView(filter, picked.product!)}>この製品だけ表示</button>
            )}
            {picked.info?.sections.map((sec) => (
              <div key={sec.title}>
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 mb-1">
                  {sec.title === '部材' && <span className="w-2.5 h-2.5 rounded-sm" style={{ background: SELECTED_COLOR }} />}
                  {sec.title === '製品' && <span className="w-2.5 h-2.5 rounded-sm" style={{ background: PRODUCT_COLOR }} />}
                  {sec.title}
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  {sec.rows.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-xs text-gray-500 leading-5">{k}</dt>
                      <dd className="font-medium break-all leading-5">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        )}

        {waiting && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-200 gap-3 px-6 text-center">
            <Icon name="spinner" size={28} className="animate-spin" />
            {!job ? <div className="text-sm">3Dモデルを読み込み中...</div> : (
              <>
                <div className="text-sm">{job.waiting > 0 ? `順番待ちです（あと${job.waiting}件）` : `3Dモデルを準備中… ${job.progress}%`}</div>
                <div className="w-64 h-2 rounded-full bg-gray-700 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${job.progress}%`, background: 'var(--accent-blue, #2563eb)', transition: 'width .2s' }} />
                </div>
                <div className="text-xs text-gray-400">準備は最初の1回だけです。閉じてもサーバーで続き、終われば次からすぐ開きます。</div>
              </>
            )}
          </div>
        )}

        {failed && !useFallback && !glbUrl && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-200 gap-3 px-6 text-center">
            <div className="text-sm">3Dモデルの準備に失敗しました。</div>
            <div className="flex gap-2">
              <button className={btn} onClick={retryConversion}>もう一度準備する</button>
              <button className={btn} onClick={() => setUseFallback(true)}>この端末で直接開く</button>
            </div>
            <div className="text-xs text-gray-400">直接開く場合は数分かかります（PC推奨）</div>
          </div>
        )}

        {busy && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-200 gap-3 px-6 text-center">
            <Icon name="spinner" size={28} className="animate-spin" />
            <div className="text-sm">
              {phase === 'loading' && '3Dモデルを読み込み中...'}
              {phase === 'parsing' && `3Dモデルを解析中... ${pct}%`}
              {phase === 'building' && '3D表示を作成中...'}
            </div>
            {useFallback && phase === 'parsing' && (
              <div className="w-64 h-2 rounded-full bg-gray-700 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--accent-blue, #2563eb)', transition: 'width .2s' }} />
              </div>
            )}
            {useFallback && <div className="text-xs text-gray-400">この端末で直接解析しています（PC推奨）</div>}
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-red-400 gap-2 text-sm px-4 text-center">
            表示できませんでした。「保存」でダウンロードし、3Dソフトで開いてください。
            <span className="text-xs text-gray-500 break-all">{error}</span>
          </div>
        )}
      </div>

      <div className="flex-shrink-0 text-center text-xs text-gray-400 py-1 bg-white border-t">
        部材をタップで名前・寸法／ドラッグで回転／ホイールで拡大・縮小／右ドラッグ（2本指）で移動／右下の軸（上=緑）をタップで真上・正面に整列
      </div>
    </div>
  );
}
