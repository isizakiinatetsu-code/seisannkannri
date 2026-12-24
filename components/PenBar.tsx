'use client';
import Icon, { type IconName } from '@/components/Icon';
import type { PenKind } from '@/lib/ink';
import { ERASERS, PEN_NAME, PRESETS, WIDTHS, withColor, type Pens } from '@/lib/pens';

// 書き込み画面の道具。上の段で道具を選び、その道具の色・太さは、
// 広い画面では紙の左の縦の帯、せまい画面では次の段で選ぶ（GoodNotes と同じ並び）。

export type Using = 'pen' | 'erase' | 'stamp' | 'hand';

const PEN_ICON: Record<PenKind, IconName> = { ball: 'ballpen', pencil: 'pencil', marker: 'marker' };
const KINDS: PenKind[] = ['ball', 'pencil', 'marker'];

function Tool({ icon, name, on, color, disabled, onClick }: {
  icon: IconName; name: string; on?: boolean; color?: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={name}
      aria-pressed={on}
      title={name}
      className={`flex flex-col items-center justify-center h-11 w-10 sm:w-auto sm:min-w-[52px] sm:px-1.5 rounded-lg flex-shrink-0 disabled:opacity-30 ${
        on ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500' : 'text-gray-600 hover:bg-gray-100'
      }`}
    >
      <Icon name={icon} size={21} />
      {color && <span className="h-[3px] w-5 rounded-full -mt-px" style={{ background: color }} />}
      <span className="hidden sm:block text-[11px] leading-[14px] whitespace-nowrap">{name}</span>
    </button>
  );
}

/** 道具の段 */
export function PenTools({ using, pens, stamp, onUse, undo, redo, zoom, onZoom }: {
  using: Using;
  pens: Pens;
  stamp: boolean;
  onUse: (using: Using, pen?: PenKind) => void;
  undo: (() => void) | null;
  redo: (() => void) | null;
  zoom: number;
  /** 倍率。0 は最初の大きさに戻す */
  onZoom: (factor: number) => void;
}) {
  const none = () => {};
  const small = 'h-9 px-2.5 rounded-lg text-sm text-gray-600 hover:bg-gray-100 tabular-nums';
  return (
    <div role="toolbar" aria-label="書き込みの道具" className="flex items-center justify-between sm:justify-center gap-0.5 sm:gap-1">
      {KINDS.map((k) => (
        <Tool key={k} icon={PEN_ICON[k]} name={PEN_NAME[k]} color={pens[k].c} on={using === 'pen' && pens.pen === k} onClick={() => onUse('pen', k)} />
      ))}
      <Tool icon="eraser" name="消しゴム" on={using === 'erase'} onClick={() => onUse('erase')} />
      {stamp && <Tool icon="stamp" name="石﨑印" on={using === 'stamp'} onClick={() => onUse('stamp')} />}
      <Tool icon="hand" name="動かす" on={using === 'hand'} onClick={() => onUse('hand')} />
      <span className="w-px h-7 bg-gray-200 mx-0.5 sm:mx-1.5 flex-shrink-0" />
      <Tool icon="undo" name="戻す" disabled={!undo} onClick={undo ?? none} />
      <Tool icon="redo" name="やり直す" disabled={!redo} onClick={redo ?? none} />
      <span className="hidden sm:block w-px h-7 bg-gray-200 mx-1.5 flex-shrink-0" />
      <div className="hidden sm:flex items-center flex-shrink-0">
        <button type="button" className={`${small} hidden lg:block`} onClick={() => onZoom(1 / 1.25)} aria-label="縮小">−</button>
        <button type="button" className={small} onClick={() => onZoom(0)} title="最初の大きさに戻す">{zoom}%</button>
        <button type="button" className={`${small} hidden lg:block`} onClick={() => onZoom(1.25)} aria-label="拡大">＋</button>
      </div>
    </div>
  );
}

const GROUP = 'flex items-center gap-1 flex-shrink-0 lg:grid lg:grid-cols-2 lg:justify-items-center lg:gap-y-1.5';
const HEAD = 'hidden sm:block text-[11px] text-gray-500 mr-1 lg:mr-0 lg:col-span-2 lg:justify-self-start lg:pl-1';
const chip = (on: boolean) => `rounded-lg flex-shrink-0 ${on ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500' : 'text-gray-600 hover:bg-gray-100'}`;

/** 選んでいる道具の、色・太さなど */
export function PenOptions({ using, pens, onPens, finger, onFinger, onClear }: {
  using: Using;
  pens: Pens;
  onPens: (pens: Pens) => void;
  finger: boolean;
  onFinger: (on: boolean) => void;
  onClear: (() => void) | null;
}) {
  const kind = pens.pen, { c, w } = pens[kind];
  const swatches = [...PRESETS[kind], ...pens.recent.map((r) => ({ c: r, name: '最近の色' }))];
  const own = !swatches.some((s) => s.c === c);
  const byFinger = (
    <button type="button" aria-pressed={finger} onClick={() => onFinger(!finger)} className={`${chip(finger)} hidden any-pointer-coarse:block h-9 px-2 text-xs whitespace-nowrap`}>
      指で書く
    </button>
  );

  return (
    <div
      role="group"
      aria-label="道具の設定"
      className="relative z-10 flex-shrink-0 min-h-[52px] bg-white border-b border-gray-200 px-2 flex items-center sm:justify-center gap-2 sm:gap-4 overflow-x-auto
        lg:absolute lg:left-1 lg:top-2 lg:w-[86px] lg:min-h-0 lg:flex-col lg:items-stretch lg:gap-2.5 lg:p-1.5 lg:border lg:rounded-xl lg:shadow-lg"
    >
      {using === 'pen' && (
        <>
          <div className={GROUP}>
            <span className={HEAD}>色</span>
            {swatches.map((s) => (
              <button
                key={s.c}
                type="button"
                aria-label={s.name}
                aria-pressed={s.c === c}
                title={s.name}
                onClick={() => onPens(withColor(pens, s.c))}
                className={`w-9 h-9 rounded-full grid place-items-center border-2 flex-shrink-0 ${s.c === c ? 'border-blue-600' : 'border-transparent'}`}
              >
                <span className="w-[26px] h-[26px] rounded-full border border-black/15" style={{ background: s.c }} />
              </button>
            ))}
            <label className={`${chip(own)} relative h-9 px-1.5 inline-flex items-center gap-1 cursor-pointer lg:col-span-2 lg:h-auto lg:w-full lg:flex-col lg:py-1`} title="好きな色を自由に選ぶ">
              <span className="w-[22px] h-[22px] rounded-full grid place-items-center" style={{ background: 'conic-gradient(#f43f5e, #f59e0b, #84cc16, #06b6d4, #3b82f6, #a855f7, #f43f5e)' }}>
                <span className="w-3 h-3 rounded-full border-2 border-white" style={{ background: own ? c : '#ffffff' }} />
              </span>
              <span className="text-[11px] whitespace-nowrap">自由に選ぶ</span>
              <input
                type="color"
                aria-label="色を自由に選ぶ"
                value={c}
                onClick={() => onPens(withColor(pens, c))}
                onChange={(e) => onPens(withColor(pens, e.target.value, false))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </label>
          </div>
          <div className={GROUP}>
            <span className={HEAD}>太さ</span>
            {WIDTHS[kind].map((x) => (
              <button
                key={x.w}
                type="button"
                aria-pressed={x.w === w}
                onClick={() => onPens({ ...pens, [kind]: { c, w: x.w } })}
                className={`${chip(x.w === w)} w-9 h-10 flex flex-col items-center justify-end pb-0.5`}
              >
                <span className="flex-1 grid place-items-center">
                  <span className="w-6 rounded-full" style={{ height: kind === 'marker' ? x.w * 0.4 : Math.max(1, x.w * 1.4), background: c }} />
                </span>
                <span className="text-[10px] leading-3">{x.name}</span>
              </button>
            ))}
          </div>
          {byFinger}
        </>
      )}

      {using === 'erase' && (
        <>
          <div className={GROUP}>
            <span className={HEAD}>大きさ</span>
            {ERASERS.map((x) => (
              <button key={x.w} type="button" aria-pressed={x.w === pens.erase} onClick={() => onPens({ ...pens, erase: x.w })} className={`${chip(x.w === pens.erase)} w-9 h-11 flex flex-col items-center justify-end pb-0.5`}>
                <span className="flex-1 grid place-items-center">
                  <span className="rounded-full border-2 border-gray-400 bg-white" style={{ width: 6 + x.w * 0.36, height: 6 + x.w * 0.36 }} />
                </span>
                <span className="text-[10px] leading-3">{x.name}</span>
              </button>
            ))}
          </div>
          <button type="button" aria-pressed={pens.whole} onClick={() => onPens({ ...pens, whole: !pens.whole })} title="触れた線を、1本まるごと消します" className={`${chip(pens.whole)} h-9 px-2 text-xs whitespace-nowrap`}>
            線ごと消す
          </button>
          <button type="button" disabled={!onClear} onClick={onClear ?? undefined} className={`${chip(false)} h-9 px-2 text-xs whitespace-nowrap !text-red-600 disabled:opacity-30`}>
            全部消す
          </button>
          {byFinger}
        </>
      )}

      {using === 'stamp' && <p className="text-xs text-blue-700 px-1">押したい場所を1回タップしてください</p>}
      {using === 'hand' && <p className="text-xs text-gray-500 px-1">紙をつかんで動かせます。書くときは、ペンを選んでください</p>}
    </div>
  );
}
