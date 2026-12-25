'use client';
import { useState } from 'react';
import Icon from '@/components/Icon';
import { checkText } from '@/lib/cadCheckText';
import type { CadInfo } from '@/lib/cadDrawing';

/** 図面の左下に出す、原本との照合の結果。押すと内訳が開く */
export default function CadCheckNote({ info, hideOnPhone }: { info: CadInfo; hideOnPhone: boolean }) {
  const [open, setOpen] = useState(false);
  const t = checkText(info);
  if (!t) return null;
  return (
    <div className={`absolute left-2 bottom-2 sm:left-3 sm:bottom-3 max-w-[calc(100%-1rem)] flex-col items-start gap-2 ${hideOnPhone ? 'hidden sm:flex' : 'flex'}`}>
      {open && (
        <div className="w-80 max-w-full bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-3 flex flex-col gap-2">
          <dl className="flex flex-col gap-1.5">
            {t.rows.map(([name, text]) => (
              <div key={name}>
                <dt className="text-[11px] text-gray-500">{name}</dt>
                <dd className="text-sm font-medium break-words">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[11px] text-gray-500 leading-relaxed border-t border-gray-200 pt-2">線・円・文字の位置と大きさは、取り込んだDXFの数字のままです。字の形と、点線の目の細かさはCADと違って見えることがあります。</p>
        </div>
      )}
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} title="取り込んだDXFと1つずつ照合した結果"
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold shadow" style={t.ok ? { background: '#dcfce7', color: '#15803d' } : { background: '#fef3c7', color: '#92400e' }}>
        <Icon name={t.ok ? 'check' : 'warning'} size={14} /> {t.title}
      </button>
    </div>
  );
}
