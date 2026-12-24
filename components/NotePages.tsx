'use client';
import { useRef, useState } from 'react';
import Icon from './Icon';
import { RULINGS, type PageRow, type Ruling } from '@/lib/note';

// ノートのページ一覧。ページへ飛ぶ・足す・消す。
// 広い画面では横に並べ、スマホでは全面にかぶせる（NotebookEditor が出し分ける）。

const KIND: Record<string, string> = { grid: '方眼', ruled: '罫線', plain: '無地', pdf: 'PDF', photo: '写真' };

export default function NotePages({ pages, page, canEdit, onGo, onAdd, onAddFiles, onRemove, onClose }: {
  pages: PageRow[];
  page: number;
  canEdit: boolean;
  onGo: (i: number) => void;
  onAdd: (before: number | null, ruling: Ruling, wide: boolean) => void;
  onAddFiles: (before: number | null, files: File[]) => void;
  onRemove: (id: number) => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const here = pages[page];
  const [ruling, setRuling] = useState<Ruling>('grid');
  const [wide, setWide] = useState(here ? here.w > here.h : false);
  const [last, setLast] = useState(true); // 最後に足すか（false なら今のページの次）
  const files = useRef<HTMLInputElement>(null);

  const beforeId = () => (last ? null : (pages[page + 1]?.id ?? null));
  const add = () => { onAdd(beforeId(), ruling, wide); setAdding(false); };

  return (
    <div className="flex h-full w-full flex-col bg-white">
      <div className="flex flex-shrink-0 items-center justify-between border-b border-gray-200 px-3 py-2">
        <span className="font-bold text-gray-800">ページ</span>
        <button onClick={onClose} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100" aria-label="閉じる"><Icon name="close" size={18} /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <div className="grid grid-cols-2 gap-2">
          {pages.map((p, i) => (
            <div key={p.id} className="relative">
              <button
                onClick={() => onGo(i)}
                className={`flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 rounded-lg border bg-gray-50 text-xs ${i === page ? 'border-2' : 'border-gray-200'}`}
                style={i === page ? { borderColor: '#0d2c66' } : undefined}
              >
                <span className="text-lg font-bold text-gray-400">{i + 1}</span>
                <span className="text-gray-500">{KIND[p.kind] ?? p.kind}</span>
              </button>
              {canEdit && pages.length > 1 && (
                <button
                  onClick={() => onRemove(p.id)}
                  className="absolute right-1 top-1 rounded-md bg-white/90 p-0.5 text-gray-400 shadow-sm hover:text-red-600"
                  aria-label={`${i + 1}ページ目を消す`}
                ><Icon name="trash" size={14} /></button>
              )}
            </div>
          ))}
        </div>
      </div>

      {canEdit && (
        <div className="flex-shrink-0 border-t border-gray-200 p-2">
          {!adding ? (
            <button onClick={() => setAdding(true)} className="flex w-full items-center justify-center gap-1 rounded-lg py-2 text-sm font-medium text-white" style={{ background: '#0d2c66' }}>
              <Icon name="page-add" size={16} /> ページを足す
            </button>
          ) : (
            <div className="rounded-lg bg-gray-50 p-2">
              <div className="mb-2 flex gap-1">
                {RULINGS.map((r) => (
                  <button key={r.k} onClick={() => setRuling(r.k)} className={`flex-1 rounded-md border px-1 py-1.5 text-xs ${ruling === r.k ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`} style={ruling === r.k ? { background: '#0d2c66' } : undefined}>{r.name}</button>
                ))}
              </div>
              <div className="mb-2 flex gap-1">
                {[{ w: false, n: 'たて' }, { w: true, n: 'よこ' }].map((o) => (
                  <button key={o.n} onClick={() => setWide(o.w)} className={`flex-1 rounded-md border px-1 py-1.5 text-xs ${wide === o.w ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`} style={wide === o.w ? { background: '#0d2c66' } : undefined}>A4 {o.n}</button>
                ))}
              </div>
              <div className="mb-2 flex gap-1">
                {[{ v: true, n: '最後に' }, { v: false, n: '今の次に' }].map((o) => (
                  <button key={o.n} onClick={() => setLast(o.v)} className={`flex-1 rounded-md border px-1 py-1.5 text-xs ${last === o.v ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`} style={last === o.v ? { background: '#0d2c66' } : undefined}>{o.n}</button>
                ))}
              </div>
              <button
                onClick={() => files.current?.click()}
                className="mb-2 flex w-full items-center justify-center gap-1 rounded-md border border-gray-300 px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-100"
              ><Icon name="document" size={14} /> PDF・写真から取り込む</button>
              <input
                ref={files} type="file" accept="application/pdf,image/*" multiple hidden
                onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; if (list.length) { onAddFiles(beforeId(), list); setAdding(false); } }}
              />
              <div className="flex gap-1">
                <button onClick={() => setAdding(false)} className="flex-1 rounded-md px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-100">やめる</button>
                <button onClick={add} className="flex-1 rounded-md px-2 py-1.5 text-xs font-medium text-white" style={{ background: '#0d2c66' }}>白紙を足す</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
