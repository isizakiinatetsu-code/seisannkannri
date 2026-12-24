'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import NotebookEditor from './NotebookEditor';
import { RULINGS, sizeOfPaper, type NotebookRow, type Ruling } from '@/lib/note';
import { importFiles } from '@/lib/noteImport';

// 「ノート」タブ。GoodNotesのように、白紙から書き始められる単体のノート。
// 見えるのは本人だけ（サーバー側が持ち主のIDで絞る）。閲覧だけの人も自分のノートは作れる。
// ここは一覧と、作る・名前・消す。開いて書く画面（NotebookEditor）は次の段で入れる。

const fmtDate = (s: string) => {
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' });
};

export default function NotebookPanel() {
  const [rows, setRows] = useState<NotebookRow[] | null>(null);
  const [err, setErr] = useState('');
  const [making, setMaking] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/notebooks');
      if (!res.ok) throw new Error();
      setRows(await res.json());
      setErr('');
    } catch { setErr('ノートの一覧を読み込めませんでした'); setRows([]); }
  }, []);
  // load 内の setState はすべて await の後（非同期）だが、ルールが load を追って警告するため無効化
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const post = useCallback(async (title: string, pages: object[], files: File[] = []) => {
    const body = new FormData();
    body.set('title', title.trim() || 'ノート');
    body.set('pages', JSON.stringify(pages));
    for (const f of files) body.append('file', f);
    const res = await fetch('/api/notebooks', { method: 'POST', body });
    if (!res.ok) { setErr('ノートを作れませんでした'); return; }
    const { id } = await res.json();
    setMaking(false);
    await load();
    setOpen(id);
  }, [load]);

  const create = useCallback((title: string, ruling: Ruling, wide: boolean) => {
    const { w, h } = sizeOfPaper(wide);
    return post(title, [{ kind: ruling, w, h }]);
  }, [post]);

  const createFrom = useCallback(async (title: string, list: File[]) => {
    const { pages, files } = await importFiles(list);
    await post(title, pages, files);
  }, [post]);

  const rename = useCallback(async (row: NotebookRow) => {
    const title = window.prompt('ノートの名前', row.title || '')?.trim();
    setMenuFor(null);
    if (title == null || title === (row.title || '')) return;
    const res = await fetch(`/api/notebooks/${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
    if (res.ok) await load(); else setErr('名前を変えられませんでした');
  }, [load]);

  const remove = useCallback(async (row: NotebookRow) => {
    setMenuFor(null);
    if (!window.confirm(`「${row.title || '無題'}」を消します。取り消せません。よろしいですか？`)) return;
    const res = await fetch(`/api/notebooks/${row.id}`, { method: 'DELETE' });
    if (res.ok) await load(); else setErr('消せませんでした');
  }, [load]);

  // 開いて書く画面。閉じるときに一覧を読み直す（ページ数・表紙・名前が変わっているため）
  if (open != null) return <NotebookEditor id={open} onClose={() => { setOpen(null); void load(); }} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto" onClick={() => setMenuFor(null)}>
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h2 className="font-bold text-gray-800">ノート</h2>
        <button
          onClick={() => setMaking(true)}
          className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-white"
          style={{ background: '#0d2c66' }}
        >
          <Icon name="plus" size={16} /> 新しいノート
        </button>
      </div>

      {err && <div className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}

      {rows == null ? (
        <div className="flex flex-1 items-center justify-center text-gray-400">
          <Icon name="spinner" size={32} className="animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-gray-400">
          <Icon name="notebook" size={48} className="text-gray-300" />
          <div className="text-sm">まだノートがありません</div>
          <div className="text-xs">右上の「新しいノート」から作れます</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {rows.map((row) => (
            <div key={row.id} className="relative">
              <button
                onClick={() => setOpen(row.id)}
                className="block w-full overflow-hidden rounded-xl border border-gray-200 bg-white text-left shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="flex aspect-[3/4] items-center justify-center bg-gray-50">
                  {row.cover
                    // eslint-disable-next-line @next/next/no-img-element -- 表紙は本人だけに届く data:URL。next/image は data URL に不向き
                    ? <img src={row.cover} alt="" className="h-full w-full object-cover" />
                    : <Icon name="notebook" size={40} className="text-gray-300" />}
                </div>
                <div className="px-2.5 py-2">
                  <div className="truncate text-sm font-medium text-gray-800">{row.title || '無題'}</div>
                  <div className="mt-0.5 text-xs text-gray-400">{row.pages}ページ・{fmtDate(row.updated_at)}</div>
                </div>
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === row.id ? null : row.id); }}
                className="absolute right-1.5 top-1.5 rounded-lg bg-white/90 p-1 text-gray-500 shadow-sm hover:bg-white"
                aria-label="メニュー"
              >
                <Icon name="more" size={18} />
              </button>
              {menuFor === row.id && (
                <div className="absolute right-1.5 top-9 z-10 w-28 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => rename(row)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50">
                    <Icon name="edit" size={16} /> 名前を変える
                  </button>
                  <button onClick={() => remove(row)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50">
                    <Icon name="trash" size={16} /> 消す
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {making && <CreateForm onClose={() => setMaking(false)} onCreate={create} onCreateFiles={createFrom} />}
    </div>
  );
}

// 新しいノートを作る小さな窓（名前・用紙・向き）。または、PDF・写真を選んで、その中身から作る。
function CreateForm({ onClose, onCreate, onCreateFiles }: { onClose: () => void; onCreate: (title: string, ruling: Ruling, wide: boolean) => Promise<void>; onCreateFiles: (title: string, files: File[]) => Promise<void> }) {
  const [title, setTitle] = useState('ノート');
  const [ruling, setRuling] = useState<Ruling>('grid');
  const [wide, setWide] = useState(false);
  const [busy, setBusy] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const go = async () => { setBusy('作成中…'); try { await onCreate(title, ruling, wide); } finally { setBusy(''); } };
  const fromFiles = async (list: File[]) => {
    if (!list.length) return;
    setBusy('取り込んでいます…');
    try { await onCreateFiles(title, list); } catch (e) { alert(e instanceof Error ? e.message : '取り込めませんでした'); } finally { setBusy(''); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-4 font-bold text-gray-800">新しいノート</h3>

        <label className="mb-1 block text-xs font-medium text-gray-500">名前</label>
        <input
          value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
          className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-gray-400 focus:outline-none"
        />

        <label className="mb-1 block text-xs font-medium text-gray-500">用紙</label>
        <div className="mb-4 flex gap-2">
          {RULINGS.map((r) => (
            <button
              key={r.k} onClick={() => setRuling(r.k)}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm ${ruling === r.k ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`}
              style={ruling === r.k ? { background: '#0d2c66' } : undefined}
            >{r.name}</button>
          ))}
        </div>

        <label className="mb-1 block text-xs font-medium text-gray-500">向き</label>
        <div className="mb-5 flex gap-2">
          {[{ w: false, n: 'たて' }, { w: true, n: 'よこ' }].map((o) => (
            <button
              key={o.n} onClick={() => setWide(o.w)}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm ${wide === o.w ? 'border-transparent text-white' : 'border-gray-300 text-gray-600'}`}
              style={wide === o.w ? { background: '#0d2c66' } : undefined}
            >A4 {o.n}</button>
          ))}
        </div>

        <button
          onClick={() => files.current?.click()} disabled={!!busy}
          className="mb-3 flex w-full items-center justify-center gap-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-60"
        ><Icon name="document" size={16} /> PDF・写真から作る</button>
        <input
          ref={files} type="file" accept="application/pdf,image/*" multiple hidden
          onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; void fromFiles(list); }}
        />

        <div className="flex items-center justify-end gap-2">
          {busy && <span className="mr-auto inline-flex items-center gap-1 text-xs text-gray-500"><Icon name="spinner" size={14} className="animate-spin" /> {busy}</span>}
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">やめる</button>
          <button onClick={go} disabled={!!busy} className="rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ background: '#0d2c66' }}>
            {busy === '作成中…' ? '作成中…' : '白紙で作る'}
          </button>
        </div>
      </div>
    </div>
  );
}
