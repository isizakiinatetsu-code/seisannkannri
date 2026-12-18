'use client';
import { useEffect, useMemo, useState } from 'react';
import Icon from '@/components/Icon';

// 「資料」タブ。物件ごと＋全物件共通の資料（PDF / DXF / JPG）を置く場所。
// - 上部に「共通」＋資料のある物件のタブ。選ぶとその資料ボックスを表示。
// - JPG/PNG/PDF はアプリ内でプレビュー（新しいタブにしない）＋ダウンロード。
// - DXF はプレビューせずダウンロードのみ。

interface Doc {
  id: number;
  project_name: string | null;
  file_name: string;
  file_path: string;
  kind: string; // pdf | jpg | png | dxf
  uploaded_by: string | null;
  created_at: string;
}

const COMMON = '__common__'; // 共通タブのキー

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
  const [selected, setSelected] = useState<string>(COMMON);
  const [previewId, setPreviewId] = useState<number | null>(null);

  // 追加フォーム
  const [showAdd, setShowAdd] = useState(false);
  const [addCommon, setAddCommon] = useState(false);
  const [addProject, setAddProject] = useState('');
  const [uploading, setUploading] = useState(false);
  const [addError, setAddError] = useState('');

  async function load() {
    setLoading(true);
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

  // 資料のある物件（共通を除く）
  const projects = useMemo(() => {
    const s = new Set<string>();
    (docs ?? []).forEach(d => { if (d.project_name) s.add(d.project_name); });
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [docs]);

  // 物件名の候補（既存の予定＋既に資料のある物件）
  const suggestions = useMemo(() => {
    const s = new Set<string>([...projectSuggestions, ...projects]);
    return Array.from(s).filter(Boolean).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [projectSuggestions, projects]);

  const shown = useMemo(() => {
    const list = (docs ?? []).filter(d => selected === COMMON ? !d.project_name : d.project_name === selected);
    return list;
  }, [docs, selected]);

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    if (!addCommon && !addProject.trim()) { setAddError('物件を選ぶか「全物件共通」を選んでください'); return; }
    setAddError('');
    setUploading(true);
    let lastProject = '';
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
      lastProject = addCommon ? COMMON : addProject.trim();
      await load();
      setSelected(lastProject);
      setShowAdd(false);
      setAddProject('');
      setAddCommon(false);
    } catch (e) {
      setAddError(`${e instanceof Error ? e.message : e}`);
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(d: Doc) {
    if (!confirm(`「${d.file_name}」を削除しますか？`)) return;
    const res = await fetch(`/api/documents/${d.id}`, { method: 'DELETE' });
    if (res.ok) { setPreviewId(null); load(); }
    else alert('削除に失敗しました');
  }

  const tabBtn = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm font-bold whitespace-nowrap border ${active ? 'bg-blue-50 border-blue-500 text-blue-700' : 'bg-white border-gray-300 text-gray-600'}`;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* ヘッダー */}
      <div className="flex-shrink-0 px-4 py-2 bg-white border-b flex items-center gap-2 flex-wrap">
        <Icon name="inbox" size={18} className="text-gray-500" />
        <span className="font-bold text-gray-800 text-sm">資料</span>
        <span className="text-xs text-gray-400">物件ごと・全物件共通のPDF / DXF / 画像</span>
        {canEdit && (
          <button
            onClick={() => { setShowAdd(v => !v); setAddError(''); }}
            className="ml-auto inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg text-white font-bold"
            style={{ background: 'var(--accent-blue, #2563eb)' }}
          >
            <Icon name="plus" size={15} /> 資料を追加
          </button>
        )}
      </div>

      {/* 追加フォーム */}
      {showAdd && canEdit && (
        <div className="flex-shrink-0 px-4 py-3 bg-blue-50 border-b border-blue-200 flex flex-col gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1 text-sm font-medium text-gray-700">
              <input type="checkbox" checked={addCommon} onChange={e => setAddCommon(e.target.checked)} />
              全物件共通
            </label>
            {!addCommon && (
              <>
                <input
                  list="resource-projects"
                  value={addProject}
                  onChange={e => setAddProject(e.target.value)}
                  placeholder="物件名を選ぶ / 入力"
                  className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-gray-300 text-sm"
                />
                <datalist id="resource-projects">
                  {suggestions.map(p => <option key={p} value={p} />)}
                </datalist>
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

      {/* 物件タブ */}
      <div className="flex-shrink-0 px-4 py-2 bg-white border-b flex items-center gap-2 overflow-x-auto">
        <button onClick={() => { setSelected(COMMON); setPreviewId(null); }} className={tabBtn(selected === COMMON)}>共通</button>
        {projects.map(p => (
          <button key={p} onClick={() => { setSelected(p); setPreviewId(null); }} className={tabBtn(selected === p)} title={p}>
            {p}
          </button>
        ))}
      </div>

      {/* 資料ボックス */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {loading ? (
          <div className="text-gray-400 flex items-center gap-2 justify-center py-10"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>
        ) : error ? (
          <div className="text-red-600 text-center py-10 text-sm">読み込みに失敗しました。通信環境を確認してください。</div>
        ) : shown.length === 0 ? (
          <div className="text-gray-400 text-center py-10">
            <Icon name="inbox" size={40} className="mx-auto mb-2 text-gray-300" />
            <div className="text-sm">{selected === COMMON ? '共通の資料はまだありません' : 'この物件の資料はまだありません'}</div>
            {canEdit && <div className="text-xs mt-1">右上の「資料を追加」から登録できます</div>}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {shown.map(d => (
              <ResourceCard
                key={d.id}
                doc={d}
                canEdit={canEdit}
                isOpen={previewId === d.id}
                onToggle={() => setPreviewId(previewId === d.id ? null : d.id)}
                onDelete={() => handleDelete(d)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const isPreviewable = (kind: string) => kind === 'jpg' || kind === 'png' || kind === 'pdf';

function ResourceCard({
  doc, canEdit, isOpen, onToggle, onDelete,
}: {
  doc: Doc;
  canEdit: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const image = doc.kind === 'jpg' || doc.kind === 'png';
  const canPreview = isPreviewable(doc.kind);
  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden flex flex-col">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <Icon name="document" size={18} className="flex-shrink-0 text-gray-500" />
        <span className="flex-1 text-sm font-medium text-gray-800 truncate" title={doc.file_name}>{doc.file_name}</span>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 uppercase flex-shrink-0">{doc.kind}</span>
        {canEdit && (
          <button onClick={onDelete} title="削除" className="text-gray-400 hover:text-red-500 text-lg leading-none px-1 flex-shrink-0">×</button>
        )}
      </div>

      {/* サムネイル（画像のみ） */}
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={doc.file_path} alt={doc.file_name} loading="lazy" className="w-full h-28 object-cover bg-gray-50" />
      )}

      <div className="px-3 py-2 flex items-center gap-2 flex-wrap mt-auto">
        {canPreview && (
          <button onClick={onToggle} className="text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">
            {isOpen ? '閉じる' : 'ここで見る'}
          </button>
        )}
        <a
          href={doc.file_path}
          download={doc.file_name}
          className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-lg text-white"
          style={{ background: '#0d2c66' }}
        >
          <Icon name="download" size={13} /> ダウンロード
        </a>
        {!canPreview && <span className="text-[11px] text-gray-400">DXFはプレビュー不可</span>}
      </div>

      {/* プレビュー（アプリ内。新しいタブにしない） */}
      {isOpen && canPreview && (
        doc.kind === 'pdf' ? (
          <iframe src={doc.file_path} title={doc.file_name} className="w-full h-[70vh] border-t" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={doc.file_path} alt={doc.file_name} className="w-full max-h-[80vh] object-contain bg-gray-50 border-t" />
        )
      )}
    </div>
  );
}
