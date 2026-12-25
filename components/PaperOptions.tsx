'use client';
import { PAPER_COLORS, PAPER_SIZES, RULINGS, type PaperColor, type Ruling, type SizeKey } from '@/lib/note';

// 新しいノート・ページ追加で使う、共通の用紙えらび（グッドノート風）。種類・サイズ・向き・色。

export interface PaperChoice { ruling: Ruling; size: SizeKey; wide: boolean; color: PaperColor }
export const defaultPaper: PaperChoice = { ruling: 'grid', size: 'a4', wide: false, color: 'white' };

const NAVY = '#0d2c66';
const pick = (on: boolean) => `rounded-md border px-2 py-1.5 text-xs ${on ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`;

export default function PaperOptions({ value, onChange }: { value: PaperChoice; onChange: (v: PaperChoice) => void }) {
  const set = (p: Partial<PaperChoice>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-2.5">
      <div>
        <div className="mb-1 text-xs font-medium text-gray-500">種類</div>
        <div className="grid grid-cols-3 gap-1">
          {RULINGS.map((r) => (
            <button key={r.k} type="button" onClick={() => set({ ruling: r.k })} className={pick(value.ruling === r.k)} style={value.ruling === r.k ? { background: NAVY } : undefined}>{r.name}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <label className="flex-1">
          <div className="mb-1 text-xs font-medium text-gray-500">サイズ</div>
          <select
            value={value.size} onChange={(e) => set({ size: e.target.value as SizeKey })}
            className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-700 focus:border-gray-400 focus:outline-none"
          >
            {PAPER_SIZES.map((s) => <option key={s.k} value={s.k}>{s.name}</option>)}
          </select>
        </label>
        <div className="flex-1">
          <div className="mb-1 text-xs font-medium text-gray-500">向き</div>
          <div className="flex gap-1">
            {[{ w: false, n: 'たて' }, { w: true, n: 'よこ' }].map((o) => (
              <button key={o.n} type="button" onClick={() => set({ wide: o.w })} className={`flex-1 ${pick(value.wide === o.w)}`} style={value.wide === o.w ? { background: NAVY } : undefined}>{o.n}</button>
            ))}
          </div>
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs font-medium text-gray-500">色</div>
        <div className="flex gap-2">
          {PAPER_COLORS.map((c) => (
            <button
              key={c.k} type="button" onClick={() => set({ color: c.k })}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs ${value.color === c.k ? 'border-gray-800 text-gray-800' : 'border-gray-300 text-gray-500'}`}
            >
              <span className="inline-block h-4 w-4 rounded border border-gray-300" style={{ background: c.bg }} />{c.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
