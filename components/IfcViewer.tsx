'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import Icon from '@/components/Icon';

// IFC（BIM 3Dモデル）をシステム内で3D表示する。
// 既定は「事前変換したGLB」を読む（軽量・iPadでも数秒で開く）。GLBが無い/失敗時のみ
// 従来の Web Worker によるIFC直接解析にフォールバックする。
// 見た目は鋼材グレー＋柔らかい陰影。向きは高さ軸を判定して「柱ベースが下」に補正する。

interface Props {
  url: string; // IFCの配信URL（フォールバック用）
  name: string;
  onClose: () => void;
  docId?: number; // 変換状況のポーリング用
  modelPath?: string | null; // 変換済みGLBの配信URL（/slips/doc_...glb）
  modelStatus?: string | null; // null | 'pending' | 'ready' | 'failed'
}

type DoneGroup = { color: number[]; positions: Float32Array; normals: Float32Array; indices: Uint32Array };

// 鋼材グレーの均一マテリアル（原色は使わない）
const greyMat = () => new THREE.MeshStandardMaterial({ color: 0x939ba4, roughness: 0.72, metalness: 0.14, side: THREE.DoubleSide });

// バウンディングボックスの最長軸を高さとみなし、+Y・ベース下向きへの回転をグループに適用する。
function orientGroupByBox(group: THREE.Object3D, box: THREE.Box3) {
  const size = box.getSize(new THREE.Vector3());
  const ext = [size.x, size.y, size.z];
  let up = 0; if (ext[1] > ext[up]) up = 1; if (ext[2] > ext[up]) up = 2;
  if (up === 2) group.rotation.x = -Math.PI / 2; // Z-up → +Y
  else if (up === 0) group.rotation.z = Math.PI / 2; // X-up → +Y
  // up===1 (Y-up) はそのまま
}

export default function IfcViewer({ url, name, onClose, docId, modelPath, modelStatus }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<() => void>(() => {});
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // 表示ソースの決定: ready なら GLB、pending は待機(ポーリング)、それ以外は IFC 直接解析。
  const [glbUrl, setGlbUrl] = useState<string | null>(modelStatus === 'ready' && modelPath ? modelPath : null);
  const [useFallback, setUseFallback] = useState<boolean>(modelStatus !== 'ready' && modelStatus !== 'pending');
  const waiting = !glbUrl && !useFallback; // 変換中の待機表示
  const [phase, setPhase] = useState<'idle' | 'loading' | 'parsing' | 'building' | 'done' | 'error'>('idle');

  // --- 変換中ならポーリングして ready を待つ ---
  useEffect(() => {
    if (glbUrl || useFallback || !docId) return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/documents/${docId}/status`);
        if (!res.ok) return;
        const j = await res.json() as { model_status?: string | null; model_path?: string | null };
        if (stop) return;
        if (j.model_status === 'ready' && j.model_path) setGlbUrl(j.model_path);
        else if (j.model_status === 'failed') setUseFallback(true);
      } catch { /* ネットワーク一時エラーは次回再試行 */ }
    };
    tick();
    const iv = setInterval(tick, 4000);
    return () => { stop = true; clearInterval(iv); };
  }, [glbUrl, useFallback, docId]);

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

    scene.add(new THREE.HemisphereLight(0xeaf0f6, 0x2d3138, 1.25));
    const d1 = new THREE.DirectionalLight(0xffffff, 0.55); d1.position.set(0.6, 1, 0.5); scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xdfe6ef, 0.28); d2.position.set(-0.6, 0.4, -0.7); scene.add(d2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    const viewHelper = new ViewHelper(camera, renderer.domElement);
    const onGizmoClick = (e: PointerEvent) => { viewHelper.handleClick(e); };
    renderer.domElement.addEventListener('pointerup', onGizmoClick);

    let radius = 1;
    const frame = (obj: THREE.Object3D) => {
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      obj.position.sub(center); // 原点中心へ
      radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
      fit();
    };
    const fit = () => {
      const fov = (camera.fov * Math.PI) / 180;
      const dist = (radius / Math.sin(fov / 2)) * 1.2;
      camera.near = Math.max(dist / 1000, 0.01);
      camera.far = dist * 1000;
      camera.updateProjectionMatrix();
      camera.position.copy(new THREE.Vector3(1, 0.7, 1).normalize().multiplyScalar(dist));
      controls.target.set(0, 0, 0);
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
      viewHelper.render(renderer);
    };
    animate();

    const resize = () => {
      const nw = host.clientWidth, nh = host.clientHeight;
      if (!nw || !nh) return;
      camera.aspect = nw / nh; camera.updateProjectionMatrix(); renderer.setSize(nw, nh);
    };
    const ro = new ResizeObserver(resize); ro.observe(host);

    const cleanup = () => {
      cancelAnimationFrame(raf);
      try { ro.disconnect(); } catch { /* ignore */ }
      try { renderer.domElement.removeEventListener('pointerup', onGizmoClick); } catch { /* ignore */ }
      try { viewHelper.dispose(); } catch { /* ignore */ }
      try { controls.dispose(); } catch { /* ignore */ }
      try { renderer.dispose(); renderer.domElement.remove(); } catch { /* ignore */ }
    };
    return { scene, frame, cleanup };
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
        const mat = greyMat();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) { mesh.material = mat; disposables.push(mesh.geometry as THREE.BufferGeometry); }
        });
        three.scene.add(gltf.scene);
        three.frame(gltf.scene);
        setPhase('done');
      },
      undefined,
      (e) => { if (!disposed) { setError('3Dモデルの読み込みに失敗しました: ' + String(e).slice(0, 160)); setPhase('error'); } },
    );
    return () => {
      disposed = true;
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
          const mat = greyMat();
          for (const g of (msg.groups ?? [])) {
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
            geom.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
            geom.setIndex(new THREE.BufferAttribute(g.indices, 1));
            model.add(new THREE.Mesh(geom, mat));
            disposables.push(geom);
          }
          // 向き補正（回転前のボックスで高さ軸を判定）
          orientGroupByBox(model, new THREE.Box3().setFromObject(model));
          three.scene.add(model);
          three.frame(model);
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

  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50';
  const busy = (glbUrl && phase !== 'done' && phase !== 'error') || (useFallback && (phase === 'loading' || phase === 'parsing' || phase === 'building'));

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg-app, #f3f4f6)' }}>
      <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex items-center gap-2">
        <Icon name="building" size={18} className="text-gray-500 flex-shrink-0" />
        <span className="font-bold text-sm text-gray-800 truncate">{name}</span>
        <span className="text-[11px] text-gray-400 hidden sm:inline">3Dモデル</span>
        <div className="ml-auto flex items-center gap-2">
          <button className={btn} onClick={() => fitRef.current()} disabled={phase !== 'done'}>全体表示</button>
          <a href={url} download={name} className={btn}><Icon name="download" size={15} /> 保存</a>
          <button onClick={onClose} className={btn}><Icon name="close" size={15} /> 閉じる</button>
        </div>
      </div>

      <div className="flex-1 relative min-h-0" style={{ background: '#2b3139' }}>
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />

        {waiting && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-200 gap-3 px-6 text-center">
            <Icon name="spinner" size={28} className="animate-spin" />
            <div className="text-sm">3Dモデルを準備中…（初回のみ・サーバーで変換しています）</div>
            <div className="text-xs text-gray-400">完了すると自動で表示されます。大きいモデルは数分かかります。</div>
            <button className={btn} onClick={() => setUseFallback(true)}>今すぐ表示（変換を待たず直接開く・重い）</button>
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
            {useFallback && <div className="text-xs text-gray-400">変換前のため直接解析中（PC推奨）</div>}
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
        ドラッグで回転／ホイールで拡大・縮小／右ドラッグ（2本指）で移動／右下の軸（上=緑）をタップで真上・正面に整列
      </div>
    </div>
  );
}
