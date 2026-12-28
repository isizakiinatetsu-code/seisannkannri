import { angleTo, cos, into, outOf, r2, sin, type Frame, type P } from './frame.ts';

// 定規。紙の上に重ねて置き、縁に沿ってまっすぐな線を引く。指で動かし、2本の指か端をつかんで回す。

const THICK = 88, SNAP = 28, END = 44; // 幅、縁に沿わせる近さ、回すつまみの幅（画素）

/** p から書き始めた線を沿わせる縁。half は線の太さの半分。遠ければ null */
export function along(f: Frame, p: P, half: number, reach: number): ((q: P) => P) | null {
  const at = into(f, p), y = (at.y < 0 ? -1 : 1) * (f[3] / 2 + half);
  if (Math.abs(at.y) > f[3] / 2 + reach || Math.abs(at.x) > f[2] / 2 + reach) return null;
  return (q) => outOf(f, into(f, q).x, y);
}

/** 水平からの角度（右上がりが＋、0〜180度） */
export const angleText = (deg: number) => `${Math.round((((-deg % 180) + 180) % 180) * 10) / 10 % 180}°`;
/** 45度ごとの角度に近ければ、そろえる */
export const tidyAngle = (deg: number) => { const t = Math.round(deg / 45) * 45; return Math.abs(deg - t) < 1.5 ? t + 0 : deg; };
/** 次の 0・45・90・135 度 */
export const nextAngle = (deg: number) => -(Math.floor((((-deg % 180) + 180) % 180) / 45 + 1e-6) + 1) * 45 % 180;

export interface Mark { mm: number; at: number; long: boolean; label?: string }
/** 目盛り。px は紙の1mmが画面で何画素か */
export function marksOf(px: number, length: number): Mark[] {
  const step = [1, 5, 10, 50, 100].find((n) => n * px >= 4), text = [10, 50, 100, 500, 1000].find((n) => n * px >= 34);
  if (!px || !step || !text) return [];
  return Array.from({ length: Math.floor(length / (step * px)) + 1 }, (_, i) => {
    const mm = i * step;
    return { mm, at: mm * px, long: mm % (step * 5) === 0, ...(mm % text === 0 && { label: `${mm}` }) };
  });
}

export interface Ruler {
  show(on: boolean): void;
  /** 紙の1mmが画面で何画素か。紙の大きさが分からないとき（写真）は 0 */
  scale(px: number): void;
  /** 画面の位置 p から書き始めるときに沿わせる縁 */
  edge(p: P, half: number): ((q: P) => P) | null;
  /** ペンで書き始めた。手のひらで動いた分は元に戻し、書いている間は動かさない */
  freeze(): void;
  destroy(): void;
}

/** pen は、定規の上から書き始めたペンの受け取り先。busy は、ペンで書いている（書いた直後の）間 */
export function createRuler(parent: HTMLElement, pen: (e: PointerEvent) => void, busy: () => boolean): Ruler {
  const el = document.createElement('div'), canvas = document.createElement('canvas'), dial = document.createElement('button');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', '定規');
  el.style.cssText = `position:absolute;left:0;top:0;height:${THICK}px;display:none;z-index:4;touch-action:none;cursor:grab;border-radius:6px;`
    + 'background:rgba(203,213,225,0.55);border:1px solid rgba(71,85,105,0.75);box-sizing:border-box;box-shadow:0 3px 10px rgba(15,23,42,0.22)';
  canvas.style.cssText = 'position:absolute;inset:-1px;pointer-events:none';
  dial.type = 'button';
  dial.title = '押すと 0・45・90・135 度に替わります';
  dial.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:64px;height:34px;border-radius:17px;background:rgba(255,255,255,0.92);border:1px solid #94a3b8;font:600 14px sans-serif;color:#1e293b;touch-action:none;cursor:pointer';
  el.append(canvas, dial);
  parent.append(el);

  let f: Frame | null = null, px = 0, drawn = '';
  const fingers = new Map<number, P>();
  let start: { f: Frame; fingers: Map<number, P>; at: number; pivot: P | null; moved: boolean } | null = null;

  function draw() {
    if (!f) return;
    el.style.width = `${f[2]}px`;
    el.style.transform = `translate(${f[0] - f[2] / 2}px,${f[1] - f[3] / 2}px) rotate(${f[4] ?? 0}deg)`;
    dial.textContent = angleText(f[4] ?? 0);
    const key = `${f[2]} ${px}`;
    if (key === drawn) return;
    drawn = key;
    const ratio = Math.min(2, window.devicePixelRatio || 1), w = f[2], h = f[3];
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.strokeStyle = ctx.fillStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.beginPath();
    for (const m of marksOf(px, w - 24)) {
      const x = Math.round(12 + m.at) + 0.5, len = m.label ? 14 : m.long ? 10 : 6;
      ctx.moveTo(x, 0); ctx.lineTo(x, len);
      ctx.moveTo(x, h); ctx.lineTo(x, h - len);
      if (m.label) { ctx.fillText(m.label, x, 25); ctx.fillText(m.label, x, h - 17); }
    }
    ctx.stroke();
    // 両端の、回すつまみ
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (const x of [END / 2, w - END / 2]) { ctx.beginPath(); ctx.arc(x, h / 2, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  }

  /** 中心が画面の外へ出ないように置く */
  function put(x: number, y: number, deg: number) {
    if (!f) return;
    f = [Math.min(parent.clientWidth, Math.max(0, x)), Math.min(parent.clientHeight, Math.max(0, y)), f[2], f[3], tidyAngle(r2(deg))];
    draw();
  }
  const spot = (e: PointerEvent): P => { const r = parent.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const grab = (pivot: P | null) => { if (f) start = { f, fingers: new Map(fingers), at: performance.now(), pivot, moved: false }; };

  function down(e: PointerEvent) {
    if (e.pointerType === 'pen') { pen(e); return; }
    if (!f || busy() || Math.max(e.width, e.height) > 90) return;
    e.preventDefault();
    const p = spot(e), at = into(f, p);
    el.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, p);
    const end = fingers.size === 1 && Math.abs(at.x) > f[2] / 2 - END;
    grab(end ? outOf(f, (at.x > 0 ? -1 : 1) * (f[2] / 2 - END / 2), 0) : null);
  }
  function move(e: PointerEvent) {
    if (!start || !fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, spot(e));
    const now = [...fingers.values()], from = [...start.fingers.values()], [a, b] = now, [c, d] = from, s = start.f, turn = s[4] ?? 0;
    if (!start.moved && now.every((p, i) => Math.hypot(p.x - from[i].x, p.y - from[i].y) < 5)) return;
    start.moved = true;
    // 片方の端か2本の指の真ん中を中心に回す
    const by = start.pivot ? angleTo(start.pivot, a) - angleTo(start.pivot, c) : b ? angleTo(a, b) - angleTo(c, d) : 0;
    const old = start.pivot ?? (d ? { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 } : c), till = start.pivot ?? (b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a);
    const deg = tidyAngle(turn + by), k = deg - turn, x = s[0] - old.x, y = s[1] - old.y;
    put(till.x + cos(k) * x - sin(k) * y, till.y + sin(k) * x + cos(k) * y, deg);
  }
  function up(e: PointerEvent) {
    if (fingers.delete(e.pointerId)) { if (fingers.size) grab(null); else start = null; }
  }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('touchstart', (e) => { if (e.target !== dial) e.preventDefault(); }, { passive: false });
  dial.addEventListener('pointerdown', (e) => e.stopPropagation());
  dial.addEventListener('click', () => { if (f) put(f[0], f[1], nextAngle(f[4] ?? 0)); });

  return {
    show(on) {
      const w = parent.clientWidth, h = parent.clientHeight;
      f = !on ? null : f ?? [w / 2, h * 0.42, Math.min(900, Math.max(260, w * 0.78)), THICK];
      el.style.display = on ? 'block' : 'none';
      draw();
    },
    scale(next) { px = next; draw(); },
    edge: (p, half) => (f ? along(f, p, half, SNAP) : null),
    freeze() {
      if (start && performance.now() - start.at < 800) { f = start.f; draw(); }
      start = null;
      fingers.clear();
    },
    destroy() { el.remove(); },
  };
}
