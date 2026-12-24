import { measureText, type Measure, type Pt } from '@/lib/cadMeasure';
import type { Snap, SnapKind } from '@/lib/cadSnap';

// 図面の上に重ねて描くもの（計測の線・吸い付いた所の印）。図面全体と拡大鏡の両方で使う。

/** 図面座標 → 画面の画素(CSS px)の変換。ex・ey は1pxあたりの図面座標 */
export interface XForm { ox: number; oy: number; s0x: number; s0y: number; ex: number; ey: number }
export interface Px { cx: number; cy: number }
export const toPx = (f: XForm, p: Pt): Px => ({ cx: (p.x - f.ox - f.s0x) / f.ex, cy: (p.y - f.oy - f.s0y) / f.ey });
export const toWorld = (f: XForm, p: Px): Pt => ({ x: f.ox + f.s0x + p.cx * f.ex, y: f.oy + f.s0y + p.cy * f.ey });

export const SNAP_NAME: Record<SnapKind, string> = {
  end: '端点', cross: '交点', center: '中心', point: '点', perp: '垂線', online: '線上',
  'ortho-h': '水平', 'ortho-v': '垂直', corner: '交点', free: '吸い付きなし',
};
// 印の形はCADソフトの慣習に合わせる（□端点 ×交点 ○中心 ⊥垂線 砂時計=線上）
const MARK: Record<SnapKind, string> = {
  end: 'M-7-7H7V7H-7Z', cross: 'M-7-7L7 7M7-7L-7 7', corner: 'M-7-7L7 7M7-7L-7 7',
  center: 'M-7 0A7 7 0 1 0 7 0A7 7 0 1 0-7 0M-3 0H3M0-3V3', point: 'M-6 0A6 6 0 1 0 6 0A6 6 0 1 0-6 0M-1 0H1',
  perp: 'M-7-7V7H7M-7 0H0V7', online: 'M-6-7H6L-6 7H6Z',
  'ortho-h': 'M-9 0H9M0-3V3', 'ortho-v': 'M0-9V9M-3 0H3', free: 'M-4 0A4 4 0 1 0 4 0A4 4 0 1 0-4 0',
};
export const SNAP_COLOR = '#4ade80', FREE_COLOR = '#93c5fd';

/** 吸い付いた所の印。黒い縁取りで、どんな色の線の上でも見えるようにする */
export function SnapMark({ kind, at, faint, label }: { kind: SnapKind; at: Px; faint?: boolean; label?: string }) {
  const color = kind === 'free' ? FREE_COLOR : SNAP_COLOR;
  return (
    <g transform={`translate(${at.cx} ${at.cy})${faint ? ' scale(.6)' : ''}`} fill="none" strokeLinejoin="round" strokeLinecap="round" opacity={faint ? 0.55 : 1}>
      <path d={MARK[kind]} stroke="#000" strokeWidth={5} opacity={0.65} />
      <path d={MARK[kind]} stroke={color} strokeWidth={2.2} />
      {label && <text x={12} y={-11} fontSize={13} fontWeight={700} fill="#fff" stroke="#000" strokeWidth={4} style={{ paintOrder: 'stroke' }}>{label}</text>}
    </g>
  );
}

/** 吸い付いている線・円を明るくなぞる（どの線を選んだのかが分かるように） */
export function PickedLine({ s, f }: { s: Snap; f: XForm }) {
  const style = { stroke: '#22d3ee', strokeWidth: 3, opacity: 0.75, fill: 'none' };
  if (s.circle) {
    const c = toPx(f, s.circle);
    return <circle cx={c.cx} cy={c.cy} r={s.circle.r / Math.abs(f.ex)} {...style} />;
  }
  if (!s.line) return null;
  const a = toPx(f, { x: s.line.x1, y: s.line.y1 }), b = toPx(f, { x: s.line.x2, y: s.line.y2 });
  return <line x1={a.cx} y1={a.cy} x2={b.cx} y2={b.cy} {...style} />;
}

// 計測1件の線を描く。測っている途中（点が足りない）でも、置いた分だけ描く。
export function MeasureShape({ m, f, color, label }: { m: Measure; f: XForm; color: string; label?: 'always' | 'fit' }) {
  const p = m.points.map((q) => toPx(f, q));
  const line = (a: Px, b: Px, width: number, dash?: string) => (
    <line x1={a.cx} y1={a.cy} x2={b.cx} y2={b.cy} strokeWidth={width} strokeDasharray={dash} />
  );
  const mid = (a: Px, b: Px): Px => ({ cx: (a.cx + b.cx) / 2, cy: (a.cy + b.cy) / 2 });
  let shape: React.ReactNode = null;
  let at: Px | null = null; // 数値を出す位置
  let size = 0; // 画面上の大きさ(px)
  if (m.mode === 'radius') {
    if (m.circle && p[0]) {
      const c = toPx(f, m.circle), rad = m.circle.r / Math.abs(f.ex);
      shape = (
        <>
          <circle cx={c.cx} cy={c.cy} r={rad} strokeWidth={2} strokeDasharray="6 4" />
          {line(c, p[0], 2)}
          <path d={`M ${c.cx - 6} ${c.cy} h 12 M ${c.cx} ${c.cy - 6} v 12`} strokeWidth={2} />
        </>
      );
      at = mid(c, p[0]); size = rad * 2;
    }
  } else if (p.length >= 2) {
    const [a, b, c] = p;
    size = Math.hypot(b.cx - a.cx, b.cy - a.cy);
    at = mid(a, b);
    if (m.mode === 'dist') shape = line(a, b, 2, '6 4');
    else if (m.mode === 'angle') {
      shape = <>{line(b, a, 2, '6 4')}{c && line(b, c, 2, '6 4')}</>;
      at = b;
    } else {
      // 水平・垂直: 測った方向に寸法線、もう一方へは補助線 / 勾配: 三角形で傾きを示す
      const corner = m.mode === 'vert' ? { cx: a.cx, cy: b.cy } : { cx: b.cx, cy: a.cy };
      const isSlope = m.mode === 'slope';
      shape = <>{line(a, corner, isSlope ? 1 : 2, isSlope ? '3 4' : undefined)}{line(corner, b, 1, '3 4')}{isSlope && line(a, b, 2)}</>;
      if (!isSlope) at = mid(a, corner);
    }
  }
  if (!shape) return null;
  // 縮小表示で文字だけが重なって読めなくなるのを防ぐため、小さすぎるものは文字を出さない
  const text = label && (label === 'always' || size >= 24) ? measureText(m) : '';
  return (
    <>
      <g stroke={color} fill="none">{shape}</g>
      {text && at && (
        <text x={at.cx + 6} y={at.cy - 6} fill={color} fontSize={13} fontWeight={700} stroke="#111317" strokeWidth={4} style={{ paintOrder: 'stroke' }}>{text}</text>
      )}
    </>
  );
}
