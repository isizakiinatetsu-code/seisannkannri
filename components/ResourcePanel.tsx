'use client';
import { useEffect, useMemo, useState } from 'react';
import Icon from '@/components/Icon';
import MediaViewer from '@/components/MediaViewer';
import DxfCadViewer from '@/components/DxfCadViewer';

// 「資料」タブ。パソコンのファイル表示のように、まず物件（＋全物件共通）の
// 「フォルダ」が並び、フォルダを開くとその物件の関連資料が出てくる。
// - JPG/PNG/PDF はシステム内で開いて拡大(ズーム)して見られる（MediaViewer）。
// - DXF はプレビューせずダウンロードのみ（専用ビューアは今後対応）。
// - 選択/全選択で一括削除できる。

interface Doc {
  id: number;
  project_name: string | null;
  file_name: string;
  file_path: string;
  kind: string; // pdf | jpg | png | dxf
  uploaded_by: string | null;
  created_at: string;
}

const COMMON = '__common__'; // 共通フォルダのキー
const labelOf = (key: string) => (key === COMMON ? '全物件共通' : key);
const isPreviewable = (kind: string) => kind === 'jpg' || kind === 'png' || kind === 'pdf' || kind === 'dxf';

export default function ResourcePanel({
  canEdit,
  projectSuggestions,
}: {
  canEdit: boolean;
  projectSuggestions: string[];
}) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [openFolder, setOpenFolder] = useState<string | null>(null); // null=フォルダ一覧
  const [viewDoc, setViewDoc] = useState<Doc | null>(null);

  // 選択削除
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  // 追加フォーム
  const [showAdd, setShowAdd] = useState(false);
  const [addCommon, setAddCommon] = useState(false);
  const [addProject, setAddProject] = useState('');
  const [uploading, setUploading] = useState(false);
  const [addError, setAddError] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function load() {
    try {
      const res = await fetch('/api/documents', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && Array.isArray(data)) { setDocs(data); setError(false); }
      else setError(true);
    } catch { setError(true); }
    finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, []);

  const projects = useMemo(() => {
    const s = new Set<string>();
    (docs ?? []).forEach(d => { if (d.project_name) s.add(d.project_name); });
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [docs]);

  const suggestions = useMemo(() => {
    const s = new Set<string>([...projectSuggestions, ...projects]);
    return Array.from(s).filter(Boolean).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [projectSuggestions, projects]);

  const folders = useMemo(() => {
    const countFor = (key: string) =>
      (docs ?? []).filter(d => key === COMMON ? !d.project_name : d.project_name === key).length;
    return [
      { key: COMMON, count: countFor(COMMON) },
      ...projects.map(p => ({ key: p, count: countFor(p) })),
    ];
  }, [docs, projects]);

  const folderDocs = useMemo(() => {
    if (openFolder == null) return [];
    return (docs ?? []).filter(d => openFolder === COMMON ? !d.project_name : d.project_name === openFolder);
  }, [docs, openFolder]);

  function enterFolder(key: string) {
    setOpenFolder(key);
    setSelectMode(false);
    setSelected(new Set());
  }

  function openAdd() {
    if (openFolder === COMMON) { setAddCommon(true); setAddProject(''); }
    else if (openFolder) { setAddCommon(false); setAddProject(openFolder); }
    setAddError('');
    setShowAdd(v => !v);
  }

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    if (!addCommon && !addProject.trim()) { setAddError('物件を選ぶか「全物件共通」を選んでください'); return; }
    setAddError('');
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        if (!addCommon) fd.append('project_name', addProject.trim());
        const res = await fetch('/api/documents', { method: 'POST', body: fd });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d?.error || 'アップロードに失敗しました');
        }
      }
      const target = addCommon ? COMMON : addProject.trim();
      await load();
      setOpenFolder(target);
      setShowAdd(false);
      setAddProject('');
      setAddCommon(false);
    } catch (e) {
      setAddError(`${e instanceof Error ? e.message : e}`);
    } finally {
      setUploading(false);
    }
  }

  function toggleSelect(id: number) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  const allSelected = folderDocs.length > 0 && folderDocs.every(d => selected.has(d.id));
  function toggleSelectAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(folderDocs.map(d => d.id)));
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`選択した ${selected.size} 件の資料を削除しますか？`)) return;
    setDeleting(true);
    try {
      for (const id of Array.from(selected)) {
        await fetch(`/api/documents/${id}`, { method: 'DELETE' });
      }
      await load();
      setSelected(new Set());
      setSelectMode(false);
    } finally {
      setDeleting(false);
    }
  }

  async function deleteOne(d: Doc) {
    if (!confirm(`「${d.file_name}」を削除しますか？`)) return;
    const res = await fetch(`/api/documents/${d.id}`, { method: 'DELETE' });
    if (res.ok) load();
    else alert('削除に失敗しました');
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* ヘッダー（パンくず） */}
      <div className="flex-shrink-0 px-4 py-2 bg-white border-b flex items-center gap-2 flex-wrap">
        <button onClick={() => { setOpenFolder(null); setSelectMode(false); }} className="inline-flex items-center gap-1 font-bold text-gray-800 text-sm hover:text-blue-700">
          <Icon name="inbox" size={18} className="text-gray-500" /> 資料
        </button>
        {openFolder != null && (
          <>
            <span className="text-gray-300">/</span>
            <span className="inline-flex items-center gap-1 font-bold text-gray-800 text-sm"><FolderGlyph size={18} /> {labelOf(openFolder)}</span>
          </>
        )}
        {openFolder == null && <span className="text-xs text-gray-400">物件ごと・全物件共通のPDF / DXF / 画像</span>}
        {canEdit && (
          <button onClick={openAdd} className="ml-auto inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg text-white font-bold" style={{ background: 'var(--accent-blue, #2563eb)' }}>
            <Icon name="plus" size={15} /> 資料を追加
          </button>
        )}
      </div>

      {/* 追加フォーム */}
      {showAdd && canEdit && (
        <div className="flex-shrink-0 px-4 py-3 bg-blue-50 border-b border-blue-200 flex flex-col gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1 text-sm font-medium text-gray-700">
              <input type="checkbox" checked={addCommon} onChange={e => setAddCommon(e.target.checked)} /> 全物件共通
            </label>
            {!addCommon && (
              <>
                <input list="resource-projects" value={addProject} onChange={e => setAddProject(e.target.value)} placeholder="物件名を選ぶ / 入力" className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-gray-300 text-sm" />
                <datalist id="resource-projects">{suggestions.map(p => <option key={p} value={p} />)}</datalist>
              </>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1 text-sm font-bold text-white px-3 py-1.5 rounded-lg cursor-pointer" style={{ background: '#0d2c66' }}>
              <Icon name={uploading ? 'spinner' : 'paperclip'} size={15} className={uploading ? 'animate-spin' : ''} />
              {uploading ? 'アップロード中...' : 'ファイルを選ぶ（複数可）'}
              <input type="file" multiple accept=".pdf,.dxf,.jpg,.jpeg,.png,.webp" className="hidden" disabled={uploading} onChange={e => handleUpload(e.target.files)} />
            </label>
            <span className="text-xs text-gray-500">PDF / DXF / JPG / PNG（最大30MB）</span>
          </div>
          {addError && <div className="text-xs text-red-600">{addError}</div>}
        </div>
      )}

      {/* フォルダの中での選択ツールバー */}
      {openFolder != null && folderDocs.length > 0 && canEdit && (
        <div className="flex-shrink-0 px-4 py-1.5 bg-gray-50 border-b flex items-center gap-2 flex-wrap text-sm">
          {!selectMode ? (
            <button onClick={() => setSelectMode(true)} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-gray-300 text-gray-700 bg-white">選択</button>
          ) : (
            <>
              <button onClick={toggleSelectAll} className="px-3 py-1 rounded-lg border border-gray-300 text-gray-700 bg-white">{allSelected ? '全解除' : '全選択'}</button>
              <span className="text-xs text-gray-500">{selected.size} 件選択中</span>
              <button onClick={deleteSelected} disabled={selected.size === 0 || deleting} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-white font-bold disabled:opacity-40" style={{ background: 'var(--danger, #dc2626)' }}>
                <Icon name={deleting ? 'spinner' : 'close'} size={14} className={deleting ? 'animate-spin' : ''} /> {deleting ? '削除中...' : '削除'}
              </button>
              <button onClick={() => { setSelectMode(false); setSelected(new Set()); }} className="px-3 py-1 rounded-lg border border-gray-300 text-gray-600 bg-white">やめる</button>
            </>
          )}
        </div>
      )}

      {/* 本体 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {loading ? (
          <div className="text-gray-400 flex items-center gap-2 justify-center py-10"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>
        ) : error ? (
          <div className="text-red-600 text-center py-10 text-sm">読み込みに失敗しました。通信環境を確認してください。</div>
        ) : openFolder == null ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-x-3 gap-y-5">
            {folders.map(f => (
              <button key={f.key} onClick={() => enterFolder(f.key)} className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-blue-50 focus:bg-blue-50 transition-colors" title={labelOf(f.key)}>
                <div className="relative">
                  <FolderGlyph size={56} />
                  {f.count > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">{f.count}</span>}
                </div>
                <span className="text-xs text-gray-700 text-center leading-tight line-clamp-2 break-all w-full">{labelOf(f.key)}</span>
              </button>
            ))}
          </div>
        ) : folderDocs.length === 0 ? (
          <div className="text-gray-400 text-center py-10">
            <FolderGlyph size={48} className="mx-auto mb-2 opacity-60" />
            <div className="text-sm">このフォルダに資料はまだありません</div>
            {canEdit && <div className="text-xs mt-1">右上の「資料を追加」から登録できます</div>}
            <button onClick={() => setOpenFolder(null)} className="mt-3 text-xs font-bold text-blue-600 hover:underline">← フォルダ一覧に戻る</button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {folderDocs.map(d => (
              <ResourceCard
                key={d.id}
                doc={d}
                canEdit={canEdit}
                selectMode={selectMode}
                checked={selected.has(d.id)}
                onToggleSelect={() => toggleSelect(d.id)}
                onView={() => setViewDoc(d)}
                onDelete={() => deleteOne(d)}
              />
            ))}
          </div>
        )}
      </div>

      {viewDoc && (
        viewDoc.kind === 'dxf' ? (
          <DxfCadViewer url={viewDoc.file_path} name={viewDoc.file_name} onClose={() => setViewDoc(null)} />
        ) : (
          <MediaViewer url={viewDoc.file_path} name={viewDoc.file_name} isPdf={viewDoc.kind === 'pdf'} onClose={() => setViewDoc(null)} />
        )
      )}
    </div>
  );
}

function FolderGlyph({ size = 48, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={(size * 40) / 48} viewBox="0 0 48 40" className={className} aria-hidden="true">
      <path d="M3 9a3 3 0 0 1 3-3h11.2a3 3 0 0 1 2.1.9L23 10h19a3 3 0 0 1 3 3v21a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9z" fill="#f4c33b" />
      <path d="M3 14h42v20a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V14z" fill="#f8d262" />
    </svg>
  );
}

function ResourceCard({
  doc, canEdit, selectMode, checked, onToggleSelect, onView, onDelete,
}: {
  doc: Doc;
  canEdit: boolean;
  selectMode: boolean;
  checked: boolean;
  onToggleSelect: () => void;
  onView: () => void;
  onDelete: () => void;
}) {
  const image = doc.kind === 'jpg' || doc.kind === 'png';
  const canPreview = isPreviewable(doc.kind);
  return (
    <div className={`bg-white border rounded-xl overflow-hidden flex flex-col ${checked ? 'border-blue-500 ring-2 ring-blue-200' : 'border-gray-200'}`}>
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        {selectMode && (
          <input type="checkbox" checked={checked} onChange={onToggleSelect} className="w-4 h-4 flex-shrink-0" />
        )}
        <Icon name="document" size={18} className="flex-shrink-0 text-gray-500" />
        <span className="flex-1 text-sm font-medium text-gray-800 truncate" title={doc.file_name}>{doc.file_name}</span>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 uppercase flex-shrink-0">{doc.kind}</span>
        {canEdit && !selectMode && (
          <button onClick={onDelete} title="削除" className="text-gray-400 hover:text-red-500 text-lg leading-none px-1 flex-shrink-0">×</button>
        )}
      </div>

      {image && (
        <button type="button" onClick={selectMode ? onToggleSelect : onView} className="block w-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={doc.file_path} alt={doc.file_name} loading="lazy" className="w-full h-28 object-cover bg-gray-50" />
        </button>
      )}

      <div className="px-3 py-2 flex items-center gap-2 flex-wrap mt-auto">
        {canPreview && !selectMode && (
          <button onClick={onView} className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-lg text-white" style={{ background: '#0d2c66' }}>
            <Icon name="search" size={13} /> 開く（拡大）
          </button>
        )}
        <a href={doc.file_path} download={doc.file_name} className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">
          <Icon name="download" size={13} /> 保存
        </a>
        {!canPreview && <span className="text-[11px] text-gray-400">DXFは保存して開いてください</span>}
      </div>
    </div>
  );
}
