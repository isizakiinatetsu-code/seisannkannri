'use client';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Icon, { type IconName } from '@/components/Icon';
import type { PenKind, ShapeKind, Stroke } from '@/lib/ink';
import { isLine, outlineOf, SHAPES } from '@/lib/inkShape';
import { ERASERS, lookOf, NOTES, PEN_NAME, PRESETS, TEXT_SIZES, toolLook, WIDTHS, withChange, type Change, type Pens, type Using } from '@/lib/pens';

// 書き込み画面の道具。上の段で道具を選び、その道具（か、選んだ物）の色・太さなどは、
// 広い画面では紙の左の縦の帯、せまい画面では次の段で選ぶ（GoodNotes と同じ並び）。

const PEN_ICON: Record<PenKind, IconName> = { ball: 'ballpen', pencil: 'pencil', marker: 'marker' };
const KINDS: PenKind[] = ['ball', 'pencil', 'marker'];
const none = () => {};

/** 道具の使い方の案内 */
export const TIPS: Partial<Record<Using, string>> = {
  lasso: '動かしたい物を、ぐるっと囲むか、押して選びます',
  shape: '引っぱると描けます。描いた後も、大きさ・向きを変えられます',
  text: '文字を入れたい所を押してください',
  note: '付箋を貼りたい所を押してください',
  stamp: '押したい場所を1回押してください',
  hand: '紙をつかんで動かせます。書くときは、ペンを選んでください',
};
/** 設定の無い道具。せまい画面では、空いている設定の段に案内を出す */
export const plainTool = (u: Using) => u === 'lasso' || u === 'stamp' || u === 'hand';

function Tool({ icon, name, on, color, disabled, onClick }: {
  icon: IconName; name: string; on?: boolean; color?: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={`flex flex-col items-center justify-center h-11 min-w-[44px] lg:min-w-[50px] px-0.5 rounded-lg flex-shrink-0 disabled:opacity-30 ${
        on ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500' : 'text-gray-600 hover:bg-gray-100'
      }`}
    >
      <Icon name={icon} size={21} />
      {color && <span className="h-[3px] w-5 rounded-full -mt-px" style={{ background: color }} />}
      <span className="text-[10px] lg:text-[11px] leading-[13px] whitespace-nowrap">{name}</span>
    </button>
  );
}
const Line = () => <span className="w-px h-7 bg-gray-200 mx-0.5 lg:mx-1 flex-shrink-0" />;

/** 入りきらない幅では横に送れる段。右に続きがあれば矢印を出し、端で切れている物を押したら真ん中に出す */
function Strip({ className, inside, name, children }: { className: string; inside: string; name?: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null), [more, setMore] = useState(false);
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    const look = () => setMore(r.scrollLeft + r.clientWidth < r.scrollWidth - 8);
    const size = new ResizeObserver(look), kids = new MutationObserver(look);
    size.observe(r);
    kids.observe(r, { childList: true, subtree: true });
    r.addEventListener('scroll', look, { passive: true });
    return () => { size.disconnect(); kids.disconnect(); r.removeEventListener('scroll', look); };
  }, []);
  function show(e: MouseEvent<HTMLDivElement>) {
    const r = e.currentTarget, b = (e.target as Element).closest('button')?.getBoundingClientRect(), box = r.getBoundingClientRect();
    if (b && (b.left < box.left || b.right > box.right - (more ? 32 : 0))) r.scrollBy({ left: (b.left + b.right - box.left - box.right) / 2, behavior: 'smooth' });
  }
  return (
    <div role={name && 'group'} aria-label={name} className={`relative ${className}`}>
      <div ref={row} onClick={show} className={`overflow-x-auto [scrollbar-width:none] ${inside}`}>{children}</div>
      {more && (
        <button
          type="button"
          aria-label="続きを見る"
          onClick={() => row.current?.scrollBy({ left: row.current.clientWidth - 80, behavior: 'smooth' })}
          className="absolute right-0 inset-y-0 w-9 grid items-center justify-end text-blue-700 bg-gradient-to-r from-transparent to-white to-50%"
        >
          <Icon name="chevron-right" size={20} />
        </button>
      )}
    </div>
  );
}

/** 道具の段。入りきらない幅では、道具だけが横に送れる（戻す・やり直すはいつも見える） */
export function PenTools({ using, pens, stamp, ruler, onUse, onRuler, onPhoto, undo, redo, zoom, onZoom }: {
  using: Using;
  pens: Pens;
  stamp: boolean;
  ruler: boolean;
  onUse: (using: Using, pen?: PenKind) => void;
  onRuler: () => void;
  onPhoto: () => void;
  undo: (() => void) | null;
  redo: (() => void) | null;
  zoom: number;
  /** 倍率。0 は最初の大きさに戻す */
  onZoom: (factor: number) => void;
}) {
  const small = 'h-9 min-w-9 px-1.5 rounded-lg text-sm text-gray-600 hover:bg-gray-100 tabular-nums';
  const tool = (u: Using, icon: IconName, name: string) => <Tool icon={icon} name={name} on={using === u} onClick={() => onUse(u)} />;
  return (
    <div role="toolbar" aria-label="書き込みの道具" className="flex items-center justify-center gap-0.5">
      <Strip className="min-w-0" inside="flex items-center gap-0.5 p-px">
        {KINDS.map((k) => (
          <Tool key={k} icon={PEN_ICON[k]} name={PEN_NAME[k]} color={pens[k].c} on={using === 'pen' && pens.pen === k} onClick={() => onUse('pen', k)} />
        ))}
        {tool('erase', 'eraser', '消しゴム')}
        {tool('lasso', 'lasso', '囲む')}
        <Line />
        {tool('shape', 'shapes', '図形')}
        {tool('text', 'text', '文字')}
        {tool('note', 'note', '付箋')}
        <Tool icon="photo" name="写真" onClick={onPhoto} />
        {stamp && tool('stamp', 'stamp', '石﨑印')}
        <Line />
        <Tool icon="ruler" name="定規" on={ruler} onClick={onRuler} />
        {tool('hand', 'hand', '動かす')}
      </Strip>
      <Line />
      <Tool icon="undo" name="戻す" disabled={!undo} onClick={undo ?? none} />
      <Tool icon="redo" name="やり直す" disabled={!redo} onClick={redo ?? none} />
      <div className="hidden min-[800px]:flex items-center flex-shrink-0">
        <Line />
        <button type="button" className={`${small} hidden lg:block`} onClick={() => onZoom(1 / 1.25)} aria-label="縮小">−</button>
        <button type="button" className={small} onClick={() => onZoom(0)} title="最初の大きさに戻す">{zoom}%</button>
        <button type="button" className={`${small} hidden lg:block`} onClick={() => onZoom(1.25)} aria-label="拡大">＋</button>
      </div>
    </div>
  );
}

const chip = (on: boolean) => `rounded-lg flex-shrink-0 ${on ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500' : 'text-gray-600 hover:bg-gray-100'}`;
const WORD = 'h-9 px-2 text-xs whitespace-nowrap';

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="flex items-center gap-1 flex-shrink-0 lg:grid lg:grid-cols-2 lg:justify-items-center">
      <span className="hidden sm:block text-[11px] text-gray-500 mr-1 lg:mr-0 lg:col-span-2 lg:justify-self-start lg:pl-1">{name}</span>
      {children}
    </div>
  );
}

function Swatch({ c, name, on, square, onClick }: { c: string; name: string; on: boolean; square?: boolean; onClick: () => void }) {
  const round = square ? 'rounded-lg' : 'rounded-full';
  return (
    <button type="button" aria-label={name} aria-pressed={on} title={name} onClick={onClick} className={`w-9 h-9 ${round} grid place-items-center border-2 flex-shrink-0 ${on ? 'border-blue-600' : 'border-transparent'}`}>
      <span className={`w-[26px] h-[26px] ${square ? 'rounded' : round} border border-black/15`} style={{ background: c }} />
    </button>
  );
}

/** 図形の見本。実際に描く形と同じ計算で作る */
function ShapeMark({ k }: { k: ShapeKind }) {
  const f: [number, number, number, number, number?] = isLine(k) ? [12, 12, 22, 0, -45] : k === 'rect' || k === 'cloud' ? [12, 12, 20, 15] : [12, 12, 18, 18];
  const d = outlineOf({ t: 'g', k, c: '', w: 0.2, f }).map((line) => `M${line.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}`).join('');
  return <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

/** 広い画面で、設定の帯が紙の左を隠す幅（下の lg:left-1 と lg:w-[86px]） */
export const optionsSide = () => (window.matchMedia('(min-width: 64rem)').matches ? 90 : 0);

/** 選んでいる道具か、選んだ物の、色・太さなど */
export function PenOptions({ using, pens, onPens, items, onStyle, finger, onFinger, onClear }: {
  using: Using;
  pens: Pens;
  onPens: (pens: Pens) => void;
  /** 選んだ物。選んでいなければ null */
  items: readonly Stroke[] | null;
  /** 選んだ物の色などを替える。picking は、色を選んでいる途中 */
  onStyle: (change: Change, picking: boolean) => void;
  finger: boolean;
  onFinger: (on: boolean) => void;
  onClear: (() => void) | null;
}) {
  const { inks, widths, notes, sizes, plain, now } = items ? lookOf(items) : toolLook(using, pens);
  const swatches = inks ? [...PRESETS[inks], ...pens.recent.map((c) => ({ c, name: '最近の色' }))] : [];
  const own = !!now.c && !swatches.some((s) => s.c === now.c), c = now.c ?? '#111111';
  const set = (change: Change, picking = false) => {
    if (items) onStyle(change, picking);
    const next = withChange(pens, using, change, !picking);
    if (next !== pens) onPens(next);
  };
  const toggle = (on: boolean, name: string, onClick: () => void, title?: string) => (
    <button type="button" aria-pressed={on} onClick={onClick} title={title} className={`${chip(on)} ${WORD}`}>{name}</button>
  );
  const some = inks || notes || sizes || !plainTool(using);
  // 広い画面では、出すものが無ければ帯ごとしまう（「囲む」には、指で使う端末だけ「指で書く」がある）
  const away = some ? '' : using === 'lasso' ? 'lg:hidden lg:any-pointer-coarse:flex' : 'lg:hidden';

  return (
    <Strip
      key={using} // 道具を替えたら、段の左端から見せる
      name="道具の設定"
      className={`z-10 flex-shrink-0 flex flex-col bg-white border-b border-gray-200
        lg:absolute lg:left-1 lg:top-2 lg:w-[86px] lg:max-h-[calc(100%-16px)] lg:border lg:rounded-xl lg:shadow-lg ${away}`}
      inside="min-h-[52px] px-2 flex items-center sm:justify-center-safe gap-2 sm:gap-4
        lg:min-h-0 lg:flex-col lg:items-stretch lg:justify-start lg:gap-2 lg:p-1.5 lg:overflow-y-auto"
    >
      {using === 'shape' && (
        <Group name="形">
          {SHAPES.map((s) => (
            <button key={s.k} type="button" aria-label={s.name} title={s.name} aria-pressed={s.k === pens.shape.k} onClick={() => onPens({ ...pens, shape: { ...pens.shape, k: s.k } })} className={`${chip(s.k === pens.shape.k)} w-9 h-9 grid place-items-center`}>
              <ShapeMark k={s.k} />
            </button>
          ))}
        </Group>
      )}

      {inks && (
        <Group name="色">
          {swatches.map((s) => <Swatch key={s.c} {...s} on={s.c === now.c} onClick={() => set({ c: s.c })} />)}
          <label className={`${chip(own)} relative h-9 px-1.5 inline-flex items-center gap-1 cursor-pointer lg:col-span-2 lg:h-auto lg:w-full lg:flex-col lg:py-1`} title="好きな色を自由に選ぶ">
            <span className="w-[22px] h-[22px] rounded-full grid place-items-center" style={{ background: 'conic-gradient(#f43f5e, #f59e0b, #84cc16, #06b6d4, #3b82f6, #a855f7, #f43f5e)' }}>
              <span className="w-3 h-3 rounded-full border-2 border-white" style={{ background: own ? c : '#ffffff' }} />
            </span>
            <span className="text-[11px] whitespace-nowrap">自由に選ぶ</span>
            <input
              type="color"
              aria-label="色を自由に選ぶ"
              value={c}
              onClick={() => onPens(withChange(pens, using, { c }))}
              onChange={(e) => set({ c: e.target.value }, true)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </label>
        </Group>
      )}

      {notes && (
        <Group name="付箋の色">
          {NOTES.map((s) => <Swatch key={s.c} {...s} square on={s.c === now.bg} onClick={() => set({ bg: s.c })} />)}
        </Group>
      )}

      {widths && (
        <Group name="太さ">
          {WIDTHS[widths].map((x) => (
            <button key={x.w} type="button" aria-pressed={x.w === now.w} onClick={() => set({ w: x.w })} className={`${chip(x.w === now.w)} w-9 h-10 flex flex-col items-center justify-end pb-0.5`}>
              <span className="flex-1 grid place-items-center">
                <span className="w-6 rounded-full" style={{ height: widths === 'marker' ? x.w * 0.4 : Math.max(1, x.w * 1.4), background: c }} />
              </span>
              <span className="text-[10px] leading-3">{x.name}</span>
            </button>
          ))}
        </Group>
      )}

      {sizes && (
        <Group name="文字の大きさ">
          {TEXT_SIZES.map((x) => (
            <button key={x.z} type="button" aria-pressed={x.z === now.z} onClick={() => set({ z: x.z })} className={`${chip(x.z === now.z)} w-9 h-10 flex flex-col items-center justify-end pb-0.5`}>
              <span className="flex-1 grid place-items-center leading-none" style={{ fontSize: 7 + x.z * 0.3 }} aria-hidden="true">あ</span>
              <span className="text-[10px] leading-3">{x.name}</span>
            </button>
          ))}
        </Group>
      )}
      {plain && (
        <div className="flex gap-1 flex-shrink-0 lg:flex-col">
          {toggle(!!now.b, '太字', () => set({ b: !now.b }))}
          {toggle(!!now.bg, '後ろを白く', () => set({ bg: now.bg ? null : '#ffffff' }), '図面の線と重なっても読めるように、文字の後ろを白くします')}
        </div>
      )}

      {using === 'erase' && (
        <>
          <Group name="大きさ">
            {ERASERS.map((x) => (
              <button key={x.w} type="button" aria-pressed={x.w === pens.erase} onClick={() => onPens({ ...pens, erase: x.w })} className={`${chip(x.w === pens.erase)} w-9 h-11 flex flex-col items-center justify-end pb-0.5`}>
                <span className="flex-1 grid place-items-center">
                  <span className="rounded-full border-2 border-gray-400 bg-white" style={{ width: 6 + x.w * 0.36, height: 6 + x.w * 0.36 }} />
                </span>
                <span className="text-[10px] leading-3">{x.name}</span>
              </button>
            ))}
          </Group>
          {toggle(pens.whole, '線ごと消す', () => onPens({ ...pens, whole: !pens.whole }), '触れた線を、1本まるごと消します')}
          <button type="button" disabled={!onClear} onClick={onClear ?? undefined} className={`${chip(false)} ${WORD} !text-red-600 disabled:opacity-30`}>全部消す</button>
        </>
      )}

      {!some && <p className="text-xs text-blue-700 px-1 lg:hidden">{items ? '大きさは四隅、向きは青い丸を引っぱって変えます' : TIPS[using]}</p>}
      {(using === 'pen' || using === 'erase' || using === 'lasso' || using === 'shape') && (
        <button type="button" aria-pressed={finger} onClick={() => onFinger(!finger)} className={`${chip(finger)} ${WORD} hidden any-pointer-coarse:block`}>指で書く</button>
      )}
    </Strip>
  );
}
