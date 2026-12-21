'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import Icon from '@/components/Icon';

// IFC（BIM 3Dモデル）をシステム内で3D表示する。
// 解析は Web Worker（workers/ifcParse.worker.ts）で行い、画面を止めずに進捗を出す。
// 大きいモデル（数十MB）は解析に数十秒かかるため PC 推奨。デザインはDXF/画像ビューアに揃える。

interface Props {
  url: string;
  name: string;
  onClose: () => void;
}

type DoneGroup = { color: number[]; positions: Float32Array; normals: Float32Array; indices: Uint32Array };

export default function IfcViewer({ url, name, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'parsing' | 'building' | 'done' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const fitRef = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    const worker = new Worker(new URL('../workers/ifcParse.worker.ts', import.meta.url));
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let viewHelper: ViewHelper | null = null;
    let gizmoCleanup: (() => void) | null = null;
    let raf = 0;
    let ro: ResizeObserver | null = null;
    const disposables: { geometry?: THREE.BufferGeometry; material?: THREE.Material }[] = [];

    // --- ファイルを取得して Worker へ渡す ---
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
      if (msg.type === 'progress') {
        setPct(msg.pct ?? 0);
      } else if (msg.type === 'error') {
        setError(msg.message ?? '解析に失敗しました'); setPhase('error');
      } else if (msg.type === 'done') {
        setPhase('building');
        try {
          buildScene(msg.groups ?? []);
          setPhase('done');
        } catch (e) {
          setError('3D表示の構築に失敗しました: ' + String(e).slice(0, 160)); setPhase('error');
        }
      }
    };

    function buildScene(groups: DoneGroup[]) {
      const host = hostRef.current;
      if (!host) return;
      const w = host.clientWidth || 800;
      const h = host.clientHeight || 600;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#1b1d22');

      const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 1e6);

      renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h);
      host.appendChild(renderer.domElement);

      // 照明（陰影が分かるように）
      scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.1));
      const dir = new THREE.DirectionalLight(0xffffff, 1.4);
      dir.position.set(1, 2, 1.5);
      scene.add(dir);
      const dir2 = new THREE.DirectionalLight(0xffffff, 0.5);
      dir2.position.set(-1, -0.5, -1);
      scene.add(dir2);

      // モデル（IFCはZ-up → three.jsのY-upへ -90°X回転）
      const model = new THREE.Group();
      model.rotation.x = -Math.PI / 2;

      for (const g of groups) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
        geom.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
        geom.setIndex(new THREE.BufferAttribute(g.indices, 1));
        const [r, gr, b, a] = g.color;
        const transparent = a < 0.98;
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(r, gr, b),
          metalness: 0.1,
          roughness: 0.75,
          side: THREE.DoubleSide,
          transparent,
          opacity: transparent ? a : 1,
          depthWrite: !transparent,
        });
        const mesh = new THREE.Mesh(geom, mat);
        model.add(mesh);
        disposables.push({ geometry: geom, material: mat });
      }
      scene.add(model);

      // 全体のバウンディングボックスで中心寄せ＆カメラ合わせ
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      model.position.sub(center); // 原点中心へ

      const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;

      // 床グリッド（向きの把握用・控えめ）
      const grid = new THREE.GridHelper(radius * 4, 20, 0x555a66, 0x33373f);
      (grid.material as THREE.Material).opacity = 0.35;
      (grid.material as THREE.Material).transparent = true;
      grid.position.y = -size.z * 0.5; // 回転後、元Z（高さ）が y になる
      scene.add(grid);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;

      // 画面右下に「向きを示す座標軸ジャイロ」を表示する。
      // 回しても上下(Y=緑)・方角(X=赤/Z=青)が分かり、各軸をタップすると真上・正面などに整列する。
      viewHelper = new ViewHelper(camera, renderer.domElement);
      const onGizmoClick = (e: PointerEvent) => { viewHelper?.handleClick(e); };
      renderer.domElement.addEventListener('pointerup', onGizmoClick);
      gizmoCleanup = () => renderer?.domElement.removeEventListener('pointerup', onGizmoClick);

      const fit = () => {
        const fov = (camera.fov * Math.PI) / 180;
        const dist = (radius / Math.sin(fov / 2)) * 1.25;
        camera.near = Math.max(dist / 1000, 0.01);
        camera.far = dist * 1000;
        camera.updateProjectionMatrix();
        const dirv = new THREE.Vector3(1, 0.7, 1).normalize();
        camera.position.copy(dirv.multiplyScalar(dist));
        controls!.target.set(0, 0, 0);
        controls!.update();
      };
      fit();
      fitRef.current = fit;

      const clock = new THREE.Clock();
      const animate = () => {
        raf = requestAnimationFrame(animate);
        const delta = clock.getDelta();
        if (viewHelper?.animating) viewHelper.update(delta); // 軸クリック時の整列アニメ
        controls!.update();
        renderer!.render(scene, camera);
        viewHelper?.render(renderer!); // 本体描画の後に隅のジャイロを重ねる
      };
      animate();

      const resize = () => {
        const nw = host.clientWidth, nh = host.clientHeight;
        if (!nw || !nh || !renderer) return;
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      };
      ro = new ResizeObserver(resize);
      ro.observe(host);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      try { worker.terminate(); } catch { /* ignore */ }
      try { ro?.disconnect(); } catch { /* ignore */ }
      try { gizmoCleanup?.(); } catch { /* ignore */ }
      try { viewHelper?.dispose(); } catch { /* ignore */ }
      try { controls?.dispose(); } catch { /* ignore */ }
      for (const d of disposables) { d.geometry?.dispose(); d.material?.dispose(); }
      if (renderer) {
        try { renderer.dispose(); } catch { /* ignore */ }
        try { renderer.domElement.remove(); } catch { /* ignore */ }
      }
    };
  }, [url]);

  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50';
  const busy = phase === 'loading' || phase === 'parsing' || phase === 'building';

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

      <div className="flex-1 relative min-h-0" style={{ background: '#1b1d22' }}>
        <div ref={hostRef} className="absolute inset-0" style={{ touchAction: 'none' }} />

        {busy && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-200 gap-3 px-6 text-center">
            <Icon name="spinner" size={28} className="animate-spin" />
            <div className="text-sm">
              {phase === 'loading' && 'ファイルを読み込み中...'}
              {phase === 'parsing' && `3Dモデルを解析中... ${pct}%`}
              {phase === 'building' && '3D表示を作成中...'}
            </div>
            {phase === 'parsing' && (
              <div className="w-64 h-2 rounded-full bg-gray-700 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--accent-blue, #2563eb)', transition: 'width .2s' }} />
              </div>
            )}
            <div className="text-xs text-gray-400">大きいモデルは数十秒かかります（PC推奨）</div>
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
