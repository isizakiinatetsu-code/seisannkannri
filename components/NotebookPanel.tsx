'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import NotebookEditor from './NotebookEditor';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { paperSize, type NotebookRow } from '@/lib/note';
import { dxfToPage } from '@/lib/noteFromDxf';
import { importFiles } from '@/lib/noteImport';
import PaperOptions, { defaultPaper, type PaperChoice } from './PaperOptions';

// 資料のDXF（ノートの下絵にできるもの）
interface DxfDoc { id: number; project_name: string | null; file_name: string; file_path: string }

// 「ノート」タブ。GoodNotesのように、白紙から書き始められる単体のノート。
// 見えるのは本人だけ（サーバー側が持ち主のIDで絞る）。閲覧だけの人も自分のノートは作れる。
// 複数のノートを上のタブで切り替えられる（開いたノートは生かしたまま隠し、押すと切り替わる）。

const TABS_MAX = 6; // 同時に開けるノートの数（増えすぎると重いので、古いものから閉じる）
const fmtDate = (s: string) => {
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' });
};

// 端末に覚えておく「開いているノート」。おかしい値は捨てる
const okNotes = (saved: unknown): { open: number[]; active: number | null } => {
  const s = saved as { open?: unknown; active?: unknown } | null;
  const open = Array.isArray(s?.open) ? s!.open.filter((x): x is number => Number.isInteger(x)).slice(0, TABS_MAX) : [];
  const active = typeof s?.active === 'number' && open.includes(s.active) ? s.active : null;
  return { open, active };
};

export default function NotebookPanel({ onBack }: { onBack: () => void }) { // onBack: 【戻る】で前に見ていたタブへ
  const [rows, setRows] = useState<NotebookRow[] | null>(null);
  const [err, setErr] = useState('');
  const [making, setMaking] = useState(false);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [notes, setNotes] = useDeviceSetting('openNotes', okNotes);
  const { open, active } = notes;
  const [titles, setTitles] = useState<Record<number, string>>({}); // 開いているノートの今の名前（タブに出す）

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

  // 消えたノートが開いたままなら、タブから外す（setNotes は端末設定の書き込みで、Reactのstate更新ではない）
  useEffect(() => {
    if (!rows) return;
    const ids = new Set(rows.map((r) => r.id));
    if (open.some((x) => !ids.has(x))) setNotes({ open: open.filter((x) => ids.has(x)), active: active != null && ids.has(active) ? active : null });
  }, [rows, open, active, setNotes]);

  const enter = (id: number) => setNotes({ open: open.includes(id) ? open : [...open, id].slice(-TABS_MAX), active: id });
  const pick = (id: number) => setNotes({ open, active: id });
  const home = () => { setNotes({ open, active: null }); void load(); }; // 表紙サムネが変わっているかもしれないので読み直す
  const closeTab = (id: number) => { const next = open.filter((x) => x !== id); setNotes({ open: next, active: active === id ? (next.at(-1) ?? null) : active }); void load(); };
  const label = (id: number) => titles[id] ?? rows?.find((r) => r.id === id)?.title ?? '無題';

  const post = async (title: string, pages: object[], files: File[] = []) => {
    const body = new FormData();
    body.set('title', title.trim() || 'ノート');
    body.set('pages', JSON.stringify(pages));
    for (const f of files) body.append('file', f);
    const res = await fetch('/api/notebooks', { method: 'POST', body });
    if (!res.ok) { setErr('ノートを作れませんでした'); return; }
    const { id } = await res.json();
    setMaking(false);
    await load();
    enter(id);
  };
  const create = (title: string, choice: PaperChoice) => { const { w, h } = paperSize(choice.size, choice.wide); return post(title, [{ kind: choice.ruling, w, h, color: choice.color }]); };
  const createFrom = async (title: string, list: File[]) => { const { pages, files } = await importFiles(list); await post(title, pages, files); };
  const createFromDxf = async (title: string, doc: DxfDoc) => { const { pages, files } = await dxfToPage(doc.id, doc.file_path); await post(title, pages, files); };

  const rename = async (row: NotebookRow) => {
    const title = window.prompt('ノートの名前', row.title || '')?.trim();
    setMenuFor(null);
    if (title == null || title === (row.title || '')) return;
    const res = await fetch(`/api/notebooks/${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
    if (res.ok) { setTitles((m) => ({ ...m, [row.id]: title })); await load(); } else setErr('名前を変えられませんでした');
  };
  const remove = async (row: NotebookRow) => {
    setMenuFor(null);
    if (!window.confirm(`「${row.title || '無題'}」を消します。取り消せません。よろしいですか？`)) return;
    const res = await fetch(`/api/notebooks/${row.id}`, { method: 'DELETE' });
    if (res.ok) { setNotes({ open: open.filter((x) => x !== row.id), active: active === row.id ? null : active }); await load(); } else setErr('消せませんでした');
  };

  const back = <button onClick={onBack} className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg border border-gray-300 bg-white py-1.5 pl-2 pr-3 text-sm text-gray-700 hover:bg-gray-50"><Icon name="chevron-left" size={16} /> 戻る</button>;
  const list = (
    <>
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <div className="flex items-center gap-2">
          {open.length === 0 && back}
          <h2 className="font-bold text-gray-800">ノート</h2>
        </div>
        <button onClick={() => setMaking(true)} className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: '#0d2c66' }}>
          <Icon name="plus" size={16} /> 新しいノート
        </button>
      </div>
      {err && <div className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}
      {rows == null ? (
        <div className="flex flex-1 items-center justify-center text-gray-400"><Icon name="spinner" size={32} className="animate-spin" /></div>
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
              <button onClick={() => enter(row.id)} className="block w-full overflow-hidden rounded-xl border border-gray-200 bg-white text-left shadow-sm transition-shadow hover:shadow-md">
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
              <button onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === row.id ? null : row.id); }} className="absolute right-1.5 top-1.5 rounded-lg bg-white/90 p-1 text-gray-500 shadow-sm hover:bg-white" aria-label="メニュー">
                <Icon name="more" size={18} />
              </button>
              {menuFor === row.id && (
                <div className="absolute right-1.5 top-9 z-10 w-28 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => rename(row)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"><Icon name="edit" size={16} /> 名前を変える</button>
                  <button onClick={() => remove(row)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"><Icon name="trash" size={16} /> 消す</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );

  return (
    <>
      {open.length === 0 ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto" onClick={() => setMenuFor(null)}>{list}</div>
      ) : (
        <div className="fixed inset-0 z-[60] flex flex-col bg-[#e5e9ef]">
          <div className="flex flex-shrink-0 items-center gap-1 overflow-x-auto border-b border-gray-200 bg-white px-2 py-1.5">
            {back}
            <button onClick={home} className={`flex flex-shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm ${active == null ? 'text-white' : 'text-gray-600 hover:bg-gray-100'}`} style={active == null ? { background: '#0d2c66' } : undefined}>
              <Icon name="home" size={16} /> 一覧
            </button>
            {open.map((id) => (
              <div key={id} className={`flex flex-shrink-0 items-center rounded-lg ${id === active ? 'bg-gray-100' : ''}`}>
                <button onClick={() => pick(id)} className={`max-w-[9rem] truncate py-1.5 pl-2.5 pr-1 text-sm ${id === active ? 'font-bold text-gray-800' : 'text-gray-500 hover:text-gray-800'}`} title={label(id)}>{label(id)}</button>
                <button onClick={() => closeTab(id)} className="rounded p-1 text-gray-400 hover:text-gray-700" aria-label={`${label(id)}を閉じる`}><Icon name="close" size={14} /></button>
              </div>
            ))}
          </div>
          <div className="relative min-h-0 flex-1">
            <div className={`absolute inset-0 overflow-y-auto bg-white ${active == null ? '' : 'hidden'}`} onClick={() => setMenuFor(null)}>{list}</div>
            {open.map((id) => <NotebookEditor key={id} id={id} visible={id === active} onBack={home} onTitle={(t) => setTitles((m) => (m[id] === t ? m : { ...m, [id]: t }))} />)}
          </div>
        </div>
      )}
      {making && <CreateForm onClose={() => setMaking(false)} onCreate={create} onCreateFiles={createFrom} onCreateDxf={createFromDxf} />}
    </>
  );
}

// 新しいノートを作る小さな窓（名前・用紙・向き）。または、PDF・写真や、資料のDXFを選んで、その中身から作る。
function CreateForm({ onClose, onCreate, onCreateFiles, onCreateDxf }: { onClose: () => void; onCreate: (title: string, choice: PaperChoice) => Promise<void>; onCreateFiles: (title: string, files: File[]) => Promise<void>; onCreateDxf: (title: string, doc: DxfDoc) => Promise<void> }) {
  const [title, setTitle] = useState('ノート');
  const [paper, setPaper] = useState<PaperChoice>(defaultPaper);
  const [busy, setBusy] = useState('');
  const [pickDxf, setPickDxf] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const go = async () => { setBusy('作成中…'); try { await onCreate(title, paper); } finally { setBusy(''); } };
  const fromFiles = async (list: File[]) => {
    if (!list.length) return;
    setBusy('取り込んでいます…');
    try { await onCreateFiles(title, list); } catch (e) { alert(e instanceof Error ? e.message : '取り込めませんでした'); } finally { setBusy(''); }
  };
  const fromDxf = async (doc: DxfDoc) => {
    setPickDxf(false);
    setBusy('図面を取り込んでいます…');
    try { await onCreateDxf(title, doc); } catch (e) { alert(e instanceof Error ? e.message : '取り込めませんでした'); } finally { setBusy(''); }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-4 font-bold text-gray-800">新しいノート</h3>

        <label className="mb-1 block text-xs font-medium text-gray-500">名前</label>
        <input
          value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
          className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-gray-400 focus:outline-none"
        />

        <div className="mb-5"><PaperOptions value={paper} onChange={setPaper} /></div>

        <button
          onClick={() => files.current?.click()} disabled={!!busy}
          className="mb-2 flex w-full items-center justify-center gap-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-60"
        ><Icon name="document" size={16} /> PDF・写真から作る</button>
        <input
          ref={files} type="file" accept="application/pdf,image/*" multiple hidden
          onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; void fromFiles(list); }}
        />
        <button
          onClick={() => setPickDxf(true)} disabled={!!busy}
          className="mb-3 flex w-full items-center justify-center gap-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-60"
        ><Icon name="shapes" size={16} /> 資料のDXF図面から作る</button>

        <div className="flex items-center justify-end gap-2">
          {busy && <span className="mr-auto inline-flex items-center gap-1 text-xs text-gray-500"><Icon name="spinner" size={14} className="animate-spin" /> {busy}</span>}
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">やめる</button>
          <button onClick={go} disabled={!!busy} className="rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ background: '#0d2c66' }}>
            {busy === '作成中…' ? '作成中…' : '白紙で作る'}
          </button>
        </div>
      </div>
      {pickDxf && <DxfPicker onClose={() => setPickDxf(false)} onPick={(d) => void fromDxf(d)} />}
    </div>
  );
}

// 資料の中からDXF図面を選ぶ窓。選ぶと、その図面を下絵にしたノートを作る。
function DxfPicker({ onClose, onPick }: { onClose: () => void; onPick: (doc: DxfDoc) => void }) {
  const [docs, setDocs] = useState<DxfDoc[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch('/api/documents', { cache: 'no-store' });
        if (!res.ok) throw new Error();
        const all = (await res.json()) as { id: number; project_name: string | null; file_name: string; file_path: string; kind: string }[];
        if (live) setDocs(all.filter((d) => d.kind === 'dxf').map(({ id, project_name, file_name, file_path }) => ({ id, project_name, file_name, file_path })));
      } catch { if (live) { setErr('資料を読み込めませんでした'); setDocs([]); } }
    })();
    return () => { live = false; };
  }, []);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[80vh] w-full max-w-sm flex-col rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-1 font-bold text-gray-800">資料のDXF図面を選ぶ</h3>
        <p className="mb-3 text-xs text-gray-500">選んだ図面を下絵にして、上に手書きできます。</p>
        {err && <div className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {docs == null ? (
            <div className="flex items-center justify-center py-8 text-gray-400"><Icon name="spinner" size={28} className="animate-spin" /></div>
          ) : docs.length === 0 ? (
            <div className="py-8 text-center text-sm text-gray-400">{err ? '' : '資料にDXF図面がありません'}</div>
          ) : (
            <ul className="space-y-1">
              {docs.map((d) => (
                <li key={d.id}>
                  <button onClick={() => onPick(d)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-gray-50">
                    <Icon name="shapes" size={18} className="flex-shrink-0 text-gray-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-gray-800">{d.file_name}</span>
                      <span className="block truncate text-xs text-gray-400">{d.project_name || '全物件共通'}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="mt-3 flex justify-end">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">やめる</button>
        </div>
      </div>
    </div>
  );
}
