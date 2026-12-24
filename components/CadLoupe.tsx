'use client';
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { DxfViewer } from 'dxf-viewer';
import { measureText, type Measure } from '@/lib/cadMeasure';
import { nearbyMarks, type Snap, type SnapIndex } from '@/lib/cadSnap';
import { MeasureShape, PickedLine, SNAP_COLOR, SNAP_NAME, SnapMark, toPx, toWorld, type Px, type XForm } from '@/components/cadOverlay';

// 計測で押さえようとしている所を丸く拡大して見せる「拡大鏡」。
// 画面の写しを引き伸ばすのではなく、その部分だけを細かく描き直すので、線がぼやけない。

const SIZE = 172, ZOOM = 4, GAP = 8;
const PANEL = 236; // 右上の計測パネルの幅。広い画面では、その下に拡大鏡を重ねない

/** aim=狙っている所、hand=指・カーソルの位置（拡大鏡が隠れない場所に置くため）、touch=指で操作しているか */
export interface Aim extends Px { hand: Px; touch: boolean }

interface Props {
  viewer: DxfViewer;
  index: SnapIndex;
  aim: Aim;
  snap: Snap | null;
  live: Measure;
  liveColor: string;
  f: XForm;
  area: { w: number; h: number };
}

function drawZoomed(viewer: DxfViewer, out: HTMLCanvasElement, at: Px) {
  const renderer = viewer.GetRenderer(), ctx = out.getContext('2d');
  if (!renderer || !ctx) return;
  const canvas = viewer.GetCanvas(), w = canvas.clientWidth, h = canvas.clientHeight;
  const px = Math.round(SIZE * renderer.getPixelRatio()), part = SIZE / ZOOM;
  if (out.width !== px) out.width = out.height = px;
  const camera = viewer.GetCamera().clone();
  camera.setViewOffset(w, h, at.cx - part / 2, at.cy - part / 2, part, part);
  // 図面と同じ描画面の左下に拡大した絵を描いて写し取り、すぐ元の絵に戻す。
  // ひと続きの処理の中で終わるので、途中の絵が画面に出ることはない。
  renderer.setViewport(0, 0, SIZE, SIZE);
  renderer.render(viewer.GetScene(), camera);
  ctx.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, px, px);
  renderer.setViewport(0, 0, w, h);
  viewer.Render();
}

/** 指やカーソルで隠れない場所を選ぶ */
function placeOf({ hand, touch }: Aim, whole: { w: number; h: number }) {
  const area = { w: whole.w > 700 ? whole.w - PANEL : whole.w, h: whole.h };
  const clamp = (v: number, max: number) => Math.max(GAP, Math.min(max - SIZE - GAP, v));
  if (!touch) {
    const right = hand.cx + 26 + SIZE + GAP <= area.w, above = hand.cy - 26 - SIZE >= GAP;
    return { left: clamp(right ? hand.cx + 26 : hand.cx - 26 - SIZE, area.w), top: clamp(above ? hand.cy - 26 - SIZE : hand.cy + 26, area.h) };
  }
  if (hand.cy - 56 - SIZE >= GAP && hand.cx < area.w) return { left: clamp(hand.cx - SIZE / 2, area.w), top: hand.cy - 56 - SIZE };
  const left = hand.cx - 64 - SIZE >= GAP; // 上に出せないときは横へ。左手側を優先（右手の人は右下が隠れる）
  return { left: clamp(left ? hand.cx - 64 - SIZE : hand.cx + 64, area.w), top: clamp(hand.cy - SIZE / 2, area.h) };
}

export default function CadLoupe({ viewer, index, aim, snap, live, liveColor, f, area }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { cx, cy } = aim;
  useLayoutEffect(() => { if (canvasRef.current) drawZoomed(viewer, canvasRef.current, { cx, cy }); }, [viewer, cx, cy, f]);

  const part = SIZE / ZOOM;
  const zf: XForm = { ...f, ex: f.ex / ZOOM, ey: f.ey / ZOOM, s0x: f.s0x + (cx - part / 2) * f.ex, s0y: f.s0y + (cy - part / 2) * f.ey };
  const marks = useMemo(() => nearbyMarks(index, toWorld(f, { cx, cy }), (part / 2) * Math.abs(f.ex)), [index, f, cx, cy, part]);
  const picked = snap && snap.kind !== 'free';
  const value = live.points.length > 1 || live.circle ? measureText(live) : '';
  const c = SIZE / 2;

  return (
    <div className="absolute z-10 pointer-events-none rounded-full overflow-hidden" style={{ ...placeOf(aim, area), width: SIZE, height: SIZE, background: '#111317', boxShadow: '0 0 0 3px #fff, 0 10px 28px rgba(0,0,0,.55)' }}>
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
      <svg className="absolute inset-0 w-full h-full">
        {snap && <PickedLine s={snap} f={zf} />}
        <MeasureShape m={live} f={zf} color={liveColor} />
        {/* 中心の十字。真ん中は空けて、狙っている所が見えるようにする */}
        <path d={`M${c - 34} ${c}H${c - 8}M${c + 8} ${c}H${c + 34}M${c} ${c - 34}V${c - 8}M${c} ${c + 8}V${c + 34}`} stroke="#fff" strokeWidth={1.2} opacity={0.8} />
        {marks.filter((m) => !picked || m.x !== snap.x || m.y !== snap.y).map((m, i) => <SnapMark key={i} kind={m.kind} at={toPx(zf, m)} faint />)}
        {snap && <SnapMark kind={snap.kind} at={toPx(zf, snap)} />}
      </svg>
      <div className="absolute bottom-3 inset-x-0 flex flex-col items-center gap-0.5 leading-none">
        {value && <span className="text-[13px] font-bold text-white px-1.5 py-0.5 rounded" style={{ background: 'rgba(0,0,0,.7)' }}>{value}</span>}
        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={picked ? { background: SNAP_COLOR, color: '#052e16' } : { background: 'rgba(0,0,0,.7)', color: '#d1d5db' }}>{SNAP_NAME[snap?.kind ?? 'free']}</span>
      </div>
    </div>
  );
}
