'use client';
import { useEffect, useRef, useState } from 'react';
import Icon, { type IconName } from '@/components/Icon';
import { COLUMN_SORTS, nextSort, type SortKey } from '@/lib/docSort';
import { extOf, kindLabel, pick, sizeLabel } from '@/lib/fileNames';
import { formatDateTimeJst } from '@/lib/format';
import { DONE_COLOR } from '@/lib/ifcPick';

// 資料・IFCの一覧。パソコンのフォルダ（エクスプローラー）と同じ並び・同じ操作にする。
// マウス: クリックで選ぶ（Ctrl・Shiftで複数）／ダブルクリックで開く／右クリックでメニュー
// キー: F2 名前の変更／Enter 開く／Delete 削除／Ctrl+A すべて選ぶ／↑↓
// 指・ペン: タップで開く。名前の変更などは、右端の「…」から

export interface Entry {
  id: string;
  type: 'folder' | 'file' | 'progress';
  name: string;
  at: string | null;
  size?: number | null; // ファイルの大きさ（byte）
  count?: number; // フォルダの中の資料の数
  by?: string | null; // 追加した人
  image?: string; // 写真なら、その場所
  model?: boolean; // 3Dモデル
  hint?: string; // マウスを載せたときの説明
  fixed?: boolean; // 名前の変更・削除ができない
}
export type FileView = 'detail' | 'icon';

const kindOf = (e: Entry) => (e.type === 'folder' ? 'ファイル フォルダー' : e.type === 'progress' ? '出来高' : kindLabel(e.name));
const amountOf = (e: Entry) => (e.type === 'folder' ? (e.count ? `${e.count.toLocaleString('ja-JP')}件` : '空') : sizeLabel(e.size));
const COLUMNS = [['name', '名前'], ['at', '更新日時'], ['kind', '種類'], ['size', 'サイズ']] as const;
const GRID = 'grid grid-cols-[minmax(0,1fr)_2.5rem] md:grid-cols-[minmax(0,1fr)_9.5rem_9rem_6rem_2.5rem] lg:grid-cols-[minmax(0,1fr)_9.5rem_9rem_6rem_8rem_2.5rem] items-center';

export default function FileList({ entries, view, sort, onSort, canEdit, checking, selected, onSelect, renaming, onRenaming, onRename, onOpen, onSave, onDelete }: {
  entries: Entry[];
  view: FileView;
  sort: SortKey;
  onSort: (key: SortKey) => void;
  canEdit: boolean;
  checking: boolean; // 「選択」中（指でも複数選べる）
  selected: ReadonlySet<string>;
  onSelect: (ids: Set<string>) => void;
  renaming: string | null; // 名前を打ち直しているもの
  onRenaming: (id: string | null) => void;
  onRename: (entry: Entry, name: string) => Promise<string | null>; // 変えられなければ理由を返す
  onOpen: (entry: Entry) => void;
  onSave: (entries: Entry[]) => void;
  onDelete: (entries: Entry[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mouse = useRef(true); // 直前に触れたのがマウスか
  const anchor = useRef<string | null>(null); // Shift の始まり
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const ids = entries.map((e) => e.id);
  const chosen = entries.filter((e) => selected.has(e.id));
  const select = (id: string, how = {}) => {
    onSelect(pick(ids, selected, anchor.current, id, how));
    if (!('shift' in how) || !how.shift) anchor.current = id;
  };
  const endRename = () => { onRenaming(null); box.current?.focus(); };

  function click(e: React.MouseEvent, entry: Entry) {
    if (renaming === entry.id) return;
    if (checking) { select(entry.id, { ctrl: true }); return; }
    if (!mouse.current) { onOpen(entry); return; }
    select(entry.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
  }
  function openMenu(entry: Entry, x: number, y: number) {
    if (!selected.has(entry.id)) select(entry.id);
    setMenu({ x, y });
  }
  function key(e: React.KeyboardEvent) {
    if (e.target !== e.currentTarget) return; // 名前を打っているとき・ボタンの上では何もしない
    const one = chosen.length === 1 ? chosen[0] : null;
    if (e.key === 'F2') { if (one && canEdit && !one.fixed) onRenaming(one.id); }
    else if (e.key === 'Enter') { if (one) onOpen(one); }
    else if (e.key === 'Delete') { if (canEdit && chosen.some((x) => !x.fixed)) onDelete(chosen); }
    else if (e.key === 'Escape') onSelect(new Set());
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) onSelect(new Set(ids));
    else if (/^Arrow/.test(e.key) && ids.length) {
      const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft', now = chosen.length ? ids.indexOf((back ? chosen[0] : chosen[chosen.length - 1]).id) : back ? ids.length : -1;
      const to = ids[Math.min(ids.length - 1, Math.max(0, now + (back ? -1 : 1)))];
      select(to);
      box.current?.querySelector(`[data-id="${CSS.escape(to)}"]`)?.scrollIntoView({ block: 'nearest' });
    } else return;
    e.preventDefault();
  }

  const row = (e: Entry) => ({
    'data-id': e.id,
    role: 'option',
    'aria-selected': selected.has(e.id),
    title: e.hint ?? e.name,
    onClick: (ev: React.MouseEvent) => click(ev, e),
    onDoubleClick: () => { if (mouse.current && !checking && renaming !== e.id) onOpen(e); },
    onContextMenu: (ev: React.MouseEvent) => { if (renaming === e.id) return; ev.preventDefault(); openMenu(e, ev.clientX, ev.clientY); },
  });
  const look = (e: Entry) => (selected.has(e.id) ? 'bg-blue-100 outline outline-1 -outline-offset-1 outline-blue-300' : 'hover:bg-blue-50');
  const name = (e: Entry, center = false) => (renaming === e.id
    ? <NameInput name={e.name} file={e.type === 'file'} center={center} onDone={(v) => onRename(e, v)} onEnd={endRename} />
    : <span className={center ? 'text-xs text-gray-800 text-center leading-tight line-clamp-3 break-all w-full' : 'block text-sm text-gray-900 truncate'}>{e.name}</span>);
  const check = (e: Entry) => checking && <input type="checkbox" readOnly tabIndex={-1} checked={selected.has(e.id)} className="w-4 h-4 flex-shrink-0 pointer-events-none" />;
  const more = (e: Entry) => (
    <button
      type="button" aria-label={`${e.name} のメニュー`}
      onClick={(ev) => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); openMenu(e, r.right, r.bottom); }}
      onDoubleClick={(ev) => ev.stopPropagation()}
      className="w-9 h-9 inline-flex items-center justify-center rounded text-gray-500 hover:bg-black/5"
    ><Icon name="more" size={16} /></button>
  );

  return (
    <div
      ref={box} tabIndex={0} role="listbox" aria-multiselectable aria-label="ファイルの一覧"
      onKeyDown={key}
      onPointerDownCapture={(e) => { mouse.current = e.pointerType === 'mouse'; }}
      onClick={(e) => { if (e.target === e.currentTarget && !checking) onSelect(new Set()); }}
      className="min-h-full outline-none select-none bg-white"
    >
      {view === 'detail' ? (
        <>
          <div className={`${GRID} hidden md:grid sticky top-0 z-10 bg-white border-b border-gray-200 text-xs text-gray-600`}>
            {COLUMNS.map(([col, label]) => {
              const at = (COLUMN_SORTS[col] as readonly SortKey[]).indexOf(sort), up = sort === 'old' || sort === col;
              return (
                <button key={col} type="button" onClick={() => onSort(nextSort(col, sort))} className={`h-8 px-3 flex items-center gap-1 border-r border-gray-200 hover:bg-blue-50 ${col === 'size' ? 'justify-end' : ''}`}>
                  {label}{at >= 0 && <span className="text-[9px] text-gray-500">{up ? '▲' : '▼'}</span>}
                </button>
              );
            })}
            <span className="hidden lg:flex h-8 px-3 items-center border-r border-gray-200">追加した人</span>
            <span />
          </div>
          {entries.map((e) => (
            <div key={e.id} {...row(e)} className={`${GRID} min-h-12 md:min-h-8 cursor-default border-b border-gray-100 md:border-0 text-xs text-gray-600 ${look(e)}`}>
              <div className="flex items-center gap-2 min-w-0 px-3 py-1">
                {check(e)}
                <Glyph entry={e} size={20} />
                <div className="min-w-0 flex-1">
                  {name(e)}
                  <span className="md:hidden block text-[11px] text-gray-500 truncate">{[formatDateTimeJst(e.at), e.type === 'folder' ? '' : kindOf(e), amountOf(e)].filter(Boolean).join('　')}</span>
                </div>
              </div>
              <span className="hidden md:block px-3 tabular-nums whitespace-nowrap">{formatDateTimeJst(e.at)}</span>
              <span className="hidden md:block px-3 truncate">{kindOf(e)}</span>
              <span className="hidden md:block px-3 text-right tabular-nums whitespace-nowrap">{amountOf(e)}</span>
              <span className="hidden lg:block px-3 truncate">{e.by}</span>
              <span className="md:[&>button]:h-8">{more(e)}</span>
            </div>
          ))}
        </>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1 p-3" onClick={(e) => { if (e.target === e.currentTarget && !checking) onSelect(new Set()); }}>
          {entries.map((e) => (
            <div key={e.id} {...row(e)} className={`relative flex flex-col items-center gap-1.5 p-2 pt-3 rounded cursor-default ${look(e)}`}>
              <div className="h-16 flex items-center justify-center">
                {e.image
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={e.image} alt="" loading="lazy" draggable={false} className="max-h-16 max-w-24 object-contain border border-gray-200" />
                  : <Glyph entry={e} size={60} />}
              </div>
              {name(e, true)}
              <span className="absolute left-1.5 top-1.5">{check(e)}</span>
              <span className="absolute right-0 top-0">{more(e)}</span>
            </div>
          ))}
        </div>
      )}
      {menu && chosen.length > 0 && (
        <Menu {...menu} entries={chosen} canEdit={canEdit} onClose={() => setMenu(null)}
          onOpen={() => onOpen(chosen[0])} onSave={() => onSave(chosen)} onDelete={() => onDelete(chosen)} onRename={() => onRenaming(chosen[0].id)} />
      )}
    </div>
  );
}

/** 名前の打ち直し。ファイルは拡張子の手前までを選んだ状態で始まる。Enter・ほかの所を押すと決定、Esc でやめる */
function NameInput({ name, file, center, onDone, onEnd }: { name: string; file: boolean; center: boolean; onDone: (name: string) => Promise<string | null>; onEnd: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [error, setError] = useState('');
  useEffect(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(0, name.length - (file ? extOf(name).length : 0));
  }, [name, file]);
  async function done() {
    const value = ref.current?.value.trim() ?? '';
    if (busy.current) return;
    if (!value || value === name) { busy.current = true; onEnd(); return; }
    busy.current = true;
    const why = await onDone(value);
    if (why) { busy.current = false; setError(why); ref.current?.focus(); } else onEnd();
  }
  return (
    <span className="relative block w-full">
      <input
        ref={ref} defaultValue={name} aria-label="新しい名前" spellCheck={false} autoComplete="off"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 変換の決定の Enter では閉じない
          if (e.key === 'Enter') { e.preventDefault(); done(); }
          if (e.key === 'Escape') { busy.current = true; onEnd(); }
        }}
        onBlur={() => { if (error) { busy.current = true; onEnd(); } else done(); }} onChange={() => setError('')}
        onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
        className={`w-full px-1 py-0.5 border border-blue-600 bg-white text-gray-900 text-base md:text-sm outline-none select-text ${center ? 'text-center' : ''}`}
      />
      {error && <span role="alert" className="absolute left-0 top-full z-20 mt-1 px-2 py-1 rounded border border-red-300 bg-red-50 text-red-700 text-xs whitespace-normal min-w-48 text-left">{error}</span>}
    </span>
  );
}

function Menu({ x, y, entries, canEdit, onClose, onOpen, onSave, onRename, onDelete }: {
  x: number; y: number; entries: Entry[]; canEdit: boolean; onClose: () => void;
  onOpen: () => void; onSave: () => void; onRename: () => void; onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const one = entries.length === 1, free = canEdit && entries.every((e) => !e.fixed);
  const items = ([
    one && ['document', '開く', onOpen, 'Enter'],
    entries.every((e) => e.type === 'file') && ['download', '保存', onSave, ''],
    one && free && ['edit', '名前の変更', onRename, 'F2'],
    free && ['trash', '削除', onDelete, 'Delete'],
  ] as (false | [IconName, string, () => void, string])[]).filter((i) => i !== false);
  useEffect(() => {
    // 画面からはみ出さない所に出す
    const el = ref.current!, r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px`;
    const away = (e: Event) => { if (!el.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('scroll', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [x, y, onClose]);
  return (
    <div ref={ref} role="menu" style={{ left: x, top: y }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      className="fixed z-40 min-w-52 py-1 rounded-lg border border-gray-200 bg-white shadow-xl text-sm text-gray-800">
      {!one && <div className="px-3 py-1 text-xs text-gray-500">{entries.length}個を選択中</div>}
      {items.map(([icon, label, act, hint]) => (
        <button key={label} type="button" role="menuitem" onClick={() => { onClose(); act(); }} className="w-full min-h-10 px-3 flex items-center gap-3 hover:bg-blue-50 text-left">
          <Icon name={icon} size={16} className="text-gray-500" /><span className="flex-1">{label}</span><span className="text-xs text-gray-400">{hint}</span>
        </button>
      ))}
    </div>
  );
}

export function FolderGlyph({ size = 48, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={(size * 40) / 48} viewBox="0 0 48 40" className={className} aria-hidden="true">
      <path d="M3 9a3 3 0 0 1 3-3h11.2a3 3 0 0 1 2.1.9L23 10h19a3 3 0 0 1 3 3v21a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9z" fill="#f4c33b" />
      <path d="M3 14h42v20a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V14z" fill="#f8d262" />
    </svg>
  );
}

// 種類が一目で分かるよう、紙の絵に種類の名前と色を付ける
const PAPER: Record<string, string> = { PDF: '#d64545', DXF: '#2563eb', JPG: '#0f8a7e', JPEG: '#0f8a7e', PNG: '#0f8a7e', WEBP: '#0f8a7e', IFC: '#0d2c66' };
function Glyph({ entry, size }: { entry: Entry; size: number }) {
  if (entry.type === 'folder') return <FolderGlyph size={size} className="flex-shrink-0" />;
  if (entry.type === 'progress') return <span className="flex-shrink-0 rounded flex items-center justify-center text-white" style={{ width: size, height: size, background: DONE_COLOR }}><Icon name="factory" size={size * 0.65} /></span>;
  const ext = extOf(entry.name).slice(1).toUpperCase();
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className="flex-shrink-0" aria-hidden="true">
      <path d="M10 3h20l9 9v33H10z" fill="#fff" stroke="#9aa3af" strokeWidth="2" strokeLinejoin="round" />
      <path d="M30 3v9h9" fill="#e5e7eb" stroke="#9aa3af" strokeWidth="2" strokeLinejoin="round" />
      <rect x="4" y="21" width="36" height="16" rx="2" fill={PAPER[ext] ?? '#6b7280'} />
      <text x="22" y="33" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff" fontFamily="sans-serif">{ext.slice(0, 4)}</text>
    </svg>
  );
}
