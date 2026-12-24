'use client';
import { useEffect, useMemo, useState } from 'react';
import Icon from '@/components/Icon';
import MediaViewer from '@/components/MediaViewer';
import DxfCadViewer from '@/components/DxfCadViewer';
import IfcViewer from '@/components/IfcViewer';
import DocumentAnnotator from '@/components/DocumentAnnotator';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { SORTS, latest, sortItems, sortKeyOr, type SortKey } from '@/lib/docSort';
import { formatDateTimeJst } from '@/lib/format';
import { DONE_COLOR } from '@/lib/ifcPick';

// 「資料」タブ。パソコンのファイル表示のように、まず物件（＋全物件共通）の
// 「フォルダ」が並び、フォルダを開くとその物件の関連資料が出てくる。
// さらにフォルダの中に「小分類フォルダ（入れ子）」を作って整理できる。
// - JPG/PNG/PDF/DXF はシステム内で開いて拡大(ズーム)して見られる。
// - 選択/全選択で一括削除できる。
// - 追加した日時をファイル・フォルダの下に出し、並び順を選べる（選んだ順は端末ごとに覚える）。

interface Doc {
  id: number;
  project_name: string | null;
  file_name: string;
  file_path: string;
  kind: string; // pdf | jpg | png | dxf
  subfolder: string | null; // '' = フォルダ直下
  uploaded_by: string | null;
  created_at: string;
}
interface Folder {
  id: number;
  project_name: string | null;
  path: string;
  created_at: string;
}

const COMMON = '__common__'; // 共通フォルダのキー
const labelOf = (key: string) => (key === COMMON ? '全物件共通' : key);
const isPreviewable = (kind: string) => kind === 'jpg' || kind === 'png' || kind === 'pdf' || kind === 'dxf' || kind === 'ifc';
const newestOf = (docs: Doc[]) => docs.reduce<Doc | null>((a, d) => (!a || d.created_at > a.created_at ? d : a), null);
const sameProj = (a: string | null, b: string | null) => (a ?? '') === (b ?? '');
// 物件の一覧は名前で探すので名前順、フォルダの中は新しい物が分かるよう新しい順を最初の並びにする
const rootSortOf = sortKeyOr('name');
const fileSortOf = sortKeyOr('new');

// このパネルは「資料(docs)」と「IFC(ifc)」の両方で使う。scope で扱うファイル種別を切り替える。
const SCOPE = {
  docs: {
    rootLabel: '資料',
    rootHint: '物件ごと・全物件共通のPDF / DXF / 画像',
    accept: '.pdf,.dxf,.jpg,.jpeg,.png,.webp',
    uploadHint: 'PDF / DXF / JPG / PNG（最大30MB）',
    rootIcon: 'inbox' as const,
    multi: true,
    match: (kind: string) => kind !== 'ifc',
  },
  ifc: {
    rootLabel: 'IFC（3Dモデル）',
    rootHint: '物件ごと・全物件共通のIFC（BIM 3Dモデル）',
    accept: '.ifc',
    uploadHint: 'IFC（最大300MB）',
    rootIcon: 'building' as const,
    multi: false,
    match: (kind: string) => kind === 'ifc',
  },
};

export default function ResourcePanel({
  canEdit,
  projectSuggestions,
  scope = 'docs',
  onBack,
}: {
  canEdit: boolean;
  projectSuggestions: string[];
  scope?: 'docs' | 'ifc';
  onBack: () => void; // 一番上の階層で【戻る】を押したとき（前に見ていたタブへ）
}) {
  const cfg = SCOPE[scope];
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [openFolder, setOpenFolder] = useState<string | null>(null); // null=物件フォルダ一覧
  const [subPath, setSubPath] = useState(''); // フォルダ内のパス（'' = 直下）
  const [rootSort, setRootSort] = useDeviceSetting('docRootSort', rootSortOf);
  const [fileSort, setFileSort] = useDeviceSetting('docSort', fileSortOf);
  const [viewDoc, setViewDoc] = useState<Doc | null>(null);
  const [progressDoc, setProgressDoc] = useState<Doc | null>(null); // 【出来高】で開いているIFC
  const [annotateDoc, setAnnotateDoc] = useState<Doc | null>(null); // 資料への「自分用の書き込み」中の資料

  // 選択削除
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);

  // 追加フォーム（物件フォルダ一覧から追加するとき用の物件選択）
  const [showAdd, setShowAdd] = useState(false);
  const [addCommon, setAddCommon] = useState(false);
  const [addProject, setAddProject] = useState('');
  const [uploading, setUploading] = useState(false);
  const [addError, setAddError] = useState('');

  // 新しい小分類フォルダ
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState('');

  // ドラッグ＆ドロップ
  const [dragOver, setDragOver] = useState(false);

  // 資料タブを開いている間は、ファイルを画面外へドロップしても
  // ブラウザがそのファイルを開いて画面が飛ばないようにする（既定動作を抑止）。
  useEffect(() => {
    const prevent = (e: DragEvent) => { e.preventDefault(); };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  async function load(): Promise<Doc[] | null> {
    try {
      const [dRes, fRes] = await Promise.all([
        fetch('/api/documents', { cache: 'no-store' }),
        fetch(`/api/document-folders?scope=${scope}`, { cache: 'no-store' }),
      ]);
      const dData = await dRes.json();
      const fData = await fRes.json().catch(() => []);
      if (dRes.ok && Array.isArray(dData)) {
        setDocs(dData);
        setFolders(Array.isArray(fData) ? fData : []);
        setError(false);
        return dData;
      }
      setError(true);
    } catch { setError(true); }
    finally { setLoading(false); }
    return null;
  }
  // このパネルは scope（資料/IFC）ごとに別インスタンスで、scope は固定。初回マウント時に読み込む。
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  // このパネルの対象（資料 or IFC）のファイルだけに絞る
  const scopedDocs = useMemo(() => (docs ?? []).filter(d => cfg.match(d.kind)), [docs, cfg]);

  const projects = useMemo(() => {
    const s = new Set<string>();
    scopedDocs.forEach(d => { if (d.project_name) s.add(d.project_name); });
    folders.forEach(f => { if (f.project_name) s.add(f.project_name); });
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [scopedDocs, folders]);

  const suggestions = useMemo(() => {
    const s = new Set<string>([...projectSuggestions, ...projects]);
    return Array.from(s).filter(Boolean).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [projectSuggestions, projects]);

  // 物件フォルダ一覧（COMMON + 各物件）
  const projectFolders = useMemo(() => {
    const summary = (key: string) => {
      const name = key === COMMON ? null : key;
      const inside = scopedDocs.filter(d => sameProj(d.project_name, name));
      const made = folders.filter(f => sameProj(f.project_name, name));
      return { key, count: inside.length, at: latest(inside.map(d => d.created_at)) ?? latest(made.map(f => f.created_at)) };
    };
    return [summary(COMMON), ...sortItems(projects.map(summary), rootSort, f => ({ name: f.key, at: f.at }))];
  }, [scopedDocs, folders, projects, rootSort]);

  const proj = openFolder === COMMON ? null : openFolder; // 現在の物件（null=共通）

  const docsInScope = useMemo(
    () => openFolder == null ? [] : scopedDocs.filter(d => sameProj(d.project_name, proj)),
    [scopedDocs, openFolder, proj],
  );

  // 現在パスの小分類フォルダ（直下の子）と、その中の資料
  const { childFolders, currentFiles } = useMemo(() => {
    if (openFolder == null) return { childFolders: [] as { name: string; full: string; count: number; at: string | null }[], currentFiles: [] as Doc[] };
    const foldersInScope = folders.filter(f => sameProj(f.project_name, proj));
    const allPaths = new Set<string>();
    const addWithAncestors = (p: string) => {
      const segs = p.split('/');
      for (let i = 1; i <= segs.length; i++) allPaths.add(segs.slice(0, i).join('/'));
    };
    foldersInScope.forEach(f => { if (f.path) addWithAncestors(f.path); });
    docsInScope.forEach(d => { if (d.subfolder) addWithAncestors(d.subfolder); });

    const prefix = subPath ? subPath + '/' : '';
    const childMap = new Map<string, string>(); // name -> full
    allPaths.forEach(p => {
      if (prefix && !p.startsWith(prefix)) return;
      const rest = p.slice(prefix.length);
      if (!rest) return;
      const name = rest.split('/')[0];
      childMap.set(name, prefix + name);
    });
    const childFolders = Array.from(childMap.entries()).map(([name, full]) => {
      const under = (path: string | null) => (path ?? '') === full || (path ?? '').startsWith(full + '/');
      const inside = docsInScope.filter(d => under(d.subfolder));
      const made = foldersInScope.filter(f => under(f.path));
      return { name, full, count: inside.length, at: latest(inside.map(d => d.created_at)) ?? latest(made.map(f => f.created_at)) };
    });

    const currentFiles = docsInScope.filter(d => (d.subfolder ?? '') === subPath);
    return {
      childFolders: sortItems(childFolders, fileSort, f => f),
      currentFiles: sortItems(currentFiles, fileSort, d => ({ name: d.file_name, at: d.created_at, kind: d.kind })),
    };
  }, [folders, docsInScope, openFolder, proj, subPath, fileSort]);

  // 【出来高】: 物件フォルダにIFCがあれば自動で1つ出る。いつも、いちばん新しく追加されたIFCを使う
  const newest = scope === 'ifc' && subPath === '' ? newestOf(docsInScope) : null;
  async function openProgress() {
    // ほかの人が追加した分も含めるため、開くときに一覧を取り直す
    const fresh = await load();
    setProgressDoc(newestOf((fresh ?? []).filter(d => cfg.match(d.kind) && sameProj(d.project_name, proj))) ?? newest);
  }

  const crumbs = subPath ? subPath.split('/') : [];

  function enterProject(key: string) {
    setOpenFolder(key); setSubPath(''); setSelectMode(false); setSelected(new Set());
    setShowAdd(false); setShowNewFolder(false);
  }
  function goSub(name: string) {
    setSubPath(p => (p ? p + '/' : '') + name);
    setSelectMode(false); setSelected(new Set()); setShowAdd(false); setShowNewFolder(false);
  }
  function gotoCrumb(index: number) {
    setSubPath(crumbs.slice(0, index + 1).join('/'));
    setSelectMode(false); setSelected(new Set()); setShowAdd(false); setShowNewFolder(false);
  }
  function goRoot() { setOpenFolder(null); setSubPath(''); setSelectMode(false); setSelected(new Set()); setShowAdd(false); setShowNewFolder(false); }
  function goFolderTop() { setSubPath(''); setSelectMode(false); setSelected(new Set()); setShowAdd(false); setShowNewFolder(false); }

  // 【戻る】: フォルダの中なら1つ上へ、一番上なら前に見ていたタブへ
  function goUp() {
    if (openFolder == null) onBack();
    else if (!subPath) goRoot();
    else if (crumbs.length === 1) goFolderTop();
    else gotoCrumb(crumbs.length - 2);
  }

  function openAdd() {
    if (openFolder === COMMON) { setAddCommon(true); setAddProject(''); }
    else if (openFolder) { setAddCommon(false); setAddProject(openFolder); }
    setAddError('');
    setShowAdd(v => !v);
  }

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    // アップロード先の物件・サブフォルダを決める
    let projectName: string | null;
    let sub = '';
    if (openFolder != null) { projectName = proj; sub = subPath; }
    else {
      if (!addCommon && !addProject.trim()) { setAddError('物件を選ぶか「全物件共通」を選んでください'); return; }
      projectName = addCommon ? null : addProject.trim();
    }
    setAddError('');
    setUploading(true);
    try {
      // 1枚が失敗しても残りは続ける。どのファイルが何MBで失敗したかを後でまとめて表示。
      let ok = 0;
      const failed: string[] = [];
      for (const file of Array.from(files)) {
        try {
          const fd = new FormData();
          fd.append('file', file);
          if (projectName) fd.append('project_name', projectName);
          if (sub) fd.append('subfolder', sub);
          const res = await fetch('/api/documents', { method: 'POST', body: fd });
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            throw new Error(d?.error || `HTTP ${res.status}`);
          }
          ok++;
        } catch {
          failed.push(`${file.name}（${(file.size / 1024 / 1024).toFixed(1)}MB）`);
        }
      }
      await load();
      if (ok > 0 && openFolder == null) setOpenFolder(projectName == null ? COMMON : projectName);
      if (failed.length === 0) {
        setShowAdd(false); setAddProject(''); setAddCommon(false);
      } else {
        // 失敗分は画面に残して知らせる（大きいファイルはサイズ上限に当たっている可能性）。
        setAddError(`${ok}件を追加しました。${failed.length}件が失敗: ${failed.join('、')}`);
      }
    } finally {
      setUploading(false);
    }
  }

  async function createFolder() {
    const name = newFolderName.trim();
    if (!name) { setFolderError('フォルダ名を入力してください'); return; }
    setCreatingFolder(true); setFolderError('');
    try {
      // トップ階層は「大分類フォルダ（物件など）」をファイルなしで作成
      const body = openFolder == null
        ? { top: true, name, scope }
        : { project_name: proj ?? '', parent: subPath, name, scope };
      const res = await fetch('/api/document-folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d?.error || '作成に失敗しました'); }
      await load();
      setNewFolderName(''); setShowNewFolder(false);
    } catch (e) {
      setFolderError(`${e instanceof Error ? e.message : e}`);
    } finally {
      setCreatingFolder(false);
    }
  }

  // 大分類フォルダ（物件）ごと削除
  async function deleteProject(key: string) {
    if (key === COMMON) return;
    if (!confirm(`フォルダ「${key}」を中の資料ごと削除しますか？（元に戻せません）`)) return;
    const res = await fetch('/api/document-folders', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_name: key, path: '', scope }),
    });
    if (res.ok) load();
    else alert('フォルダの削除に失敗しました');
  }

  async function deleteFolder(full: string, name: string) {
    if (!confirm(`フォルダ「${name}」を中の資料ごと削除しますか？（元に戻せません）`)) return;
    const res = await fetch('/api/document-folders', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_name: proj ?? '', path: full, scope }),
    });
    if (res.ok) load();
    else alert('フォルダの削除に失敗しました');
  }

  // ドラッグ＆ドロップでアップロード
  // 【出来高】を開いている間のドロップは製作台帳なので、ここでは受け取らない（資料として登録しない）
  function onDragOverRoot(e: React.DragEvent) {
    if (!canEdit || progressDoc) return;
    if (Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      setDragOver(true);
    }
  }
  function onDragLeaveRoot(e: React.DragEvent) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
  }
  function onDropRoot(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (!canEdit || progressDoc) return;
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;
    if (openFolder == null) {
      alert('先にフォルダを開いてから、その中へドロップしてください。');
      return;
    }
    handleUpload(files);
  }

  function toggleSelect(id: number) {
    setSelected(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  const allSelected = currentFiles.length > 0 && currentFiles.every(d => selected.has(d.id));
  function toggleSelectAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(currentFiles.map(d => d.id)));
  }
  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`選択した ${selected.size} 件の資料を削除しますか？`)) return;
    setDeleting(true);
    try {
      for (const id of Array.from(selected)) await fetch(`/api/documents/${id}`, { method: 'DELETE' });
      await load(); setSelected(new Set()); setSelectMode(false);
    } finally { setDeleting(false); }
  }
  async function deleteOne(d: Doc) {
    if (!confirm(`「${d.file_name}」を削除しますか？`)) return;
    const res = await fetch(`/api/documents/${d.id}`, { method: 'DELETE' });
    if (res.ok) load(); else alert('削除に失敗しました');
  }

  const empty = openFolder != null && childFolders.length === 0 && currentFiles.length === 0;

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden relative"
      onDragOver={onDragOverRoot}
      onDragLeave={onDragLeaveRoot}
      onDrop={onDropRoot}
    >
      {/* ドラッグ中のドロップ案内 */}
      {dragOver && canEdit && (
        <div className="absolute inset-0 z-30 bg-blue-600/10 border-4 border-dashed border-blue-400 rounded-xl flex items-center justify-center pointer-events-none">
          <div className="bg-white rounded-xl shadow-lg px-5 py-3 text-sm font-bold text-blue-700 flex items-center gap-2">
            <Icon name="paperclip" size={16} />
            {openFolder == null ? 'フォルダを開いてからドロップしてください' : `ここにドロップして追加（${labelOf(openFolder)}${subPath ? ` / ${subPath}` : ''}）`}
          </div>
        </div>
      )}
      {/* ヘッダー（戻る・パンくず） */}
      <div className="flex-shrink-0 px-4 py-2 bg-white border-b flex items-center gap-1.5 flex-wrap">
        <button onClick={goUp} className="inline-flex items-center gap-1 -ml-1.5 mr-1.5 pl-2 pr-3 py-1.5 rounded-lg border border-gray-300 text-sm text-gray-700 bg-white hover:bg-gray-50 whitespace-nowrap">
          <Icon name="chevron-left" size={16} /> 戻る
        </button>
        <button onClick={goRoot} className="inline-flex items-center gap-1 font-bold text-gray-800 text-sm hover:text-blue-700">
          <Icon name={cfg.rootIcon} size={18} className="text-gray-500" /> {cfg.rootLabel}
        </button>
        {openFolder != null && (
          <>
            <span className="text-gray-300">/</span>
            <button onClick={goFolderTop} className="inline-flex items-center gap-1 font-bold text-gray-800 text-sm hover:text-blue-700"><FolderGlyph size={16} /> {labelOf(openFolder)}</button>
          </>
        )}
        {crumbs.map((seg, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            <span className="text-gray-300">/</span>
            <button onClick={() => gotoCrumb(i)} className="font-bold text-gray-800 text-sm hover:text-blue-700">{seg}</button>
          </span>
        ))}
        {openFolder == null && <span className="text-xs text-gray-400 ml-1">{cfg.rootHint}</span>}

        {canEdit && (
          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => { setShowNewFolder(v => !v); setFolderError(''); setNewFolderName(''); }} className="inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-50">
              <FolderGlyph size={15} /> 新しいフォルダ
            </button>
            <button onClick={openAdd} className="inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg text-white font-bold" style={{ background: 'var(--accent-blue, #2563eb)' }}>
              <Icon name="plus" size={15} /> 資料を追加
            </button>
          </div>
        )}
      </div>

      {/* 新しいフォルダ入力 */}
      {showNewFolder && canEdit && (
        <div className="flex-shrink-0 px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center gap-2 flex-wrap">
          <FolderGlyph size={18} />
          <span className="text-sm text-gray-600">
            {openFolder == null ? '大分類フォルダ（物件など）を作成:' : `${labelOf(openFolder)}${subPath ? ` / ${subPath}` : ''} の中に作成:`}
          </span>
          <input autoFocus value={newFolderName} onChange={e => setNewFolderName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') createFolder(); }}
            list={openFolder == null ? 'resource-projects-nf' : undefined}
            placeholder={openFolder == null ? '物件名を選ぶ / 自由に入力' : 'フォルダ名（例: 一般図）'} className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-gray-300 text-sm" />
          {openFolder == null && <datalist id="resource-projects-nf">{suggestions.map(p => <option key={p} value={p} />)}</datalist>}
          <button onClick={createFolder} disabled={creatingFolder} className="inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg text-white font-bold disabled:opacity-50" style={{ background: '#0d2c66' }}>
            <Icon name={creatingFolder ? 'spinner' : 'check'} size={15} className={creatingFolder ? 'animate-spin' : ''} /> 作成
          </button>
          <button onClick={() => { setShowNewFolder(false); setNewFolderName(''); }} className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600">やめる</button>
          {folderError && <div className="w-full text-xs text-red-600">{folderError}</div>}
        </div>
      )}

      {/* 追加フォーム */}
      {showAdd && canEdit && (
        <div className="flex-shrink-0 px-4 py-3 bg-blue-50 border-b border-blue-200 flex flex-col gap-2">
          {openFolder == null ? (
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
          ) : (
            <div className="text-sm text-gray-600">追加先: <b>{labelOf(openFolder)}{subPath ? ` / ${subPath}` : ''}</b></div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1 text-sm font-bold text-white px-3 py-1.5 rounded-lg cursor-pointer" style={{ background: '#0d2c66' }}>
              <Icon name={uploading ? 'spinner' : 'paperclip'} size={15} className={uploading ? 'animate-spin' : ''} />
              {uploading ? 'アップロード中...' : (cfg.multi ? 'ファイルを選ぶ（複数可）' : 'ファイルを選ぶ')}
              <input type="file" multiple={cfg.multi} accept={cfg.accept} className="hidden" disabled={uploading} onChange={e => handleUpload(e.target.files)} />
            </label>
            <span className="text-xs text-gray-500">{cfg.uploadHint}</span>
          </div>
          {addError && <div className="text-xs text-red-600">{addError}</div>}
        </div>
      )}

      {/* 選択（フォルダの中だけ）と並び順 */}
      {!loading && !error && !empty && (
        <div className="flex-shrink-0 px-4 py-1.5 bg-gray-50 border-b flex items-center gap-2 flex-wrap text-sm">
          {scope === 'docs' && openFolder == null && <span className="text-xs text-gray-500">日時は、中に最後に追加された日時です</span>}
          {canEdit && currentFiles.length > 0 && (!selectMode ? (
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
          ))}
          <SortSelect
            value={openFolder == null ? rootSort : fileSort}
            onChange={openFolder == null ? setRootSort : setFileSort}
            withKind={openFolder != null}
          />
        </div>
      )}

      {/* 本体 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {loading ? (
          <div className="text-gray-400 flex items-center gap-2 justify-center py-10"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>
        ) : error ? (
          <div className="text-red-600 text-center py-10 text-sm">読み込みに失敗しました。通信環境を確認してください。</div>
        ) : openFolder == null ? (
          // 物件フォルダ一覧
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-x-3 gap-y-5">
            {projectFolders.map(f => (
              <div key={f.key} className="relative group">
                <button onClick={() => enterProject(f.key)} className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-blue-50 focus:bg-blue-50 w-full transition-colors" title={labelOf(f.key)}>
                  <div className="relative">
                    <FolderGlyph size={56} />
                    {f.count > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">{f.count}</span>}
                  </div>
                  <span className="text-xs text-gray-700 text-center leading-tight line-clamp-2 break-all w-full">{labelOf(f.key)}</span>
                  <AddedAt at={f.at} />
                </button>
                {canEdit && f.key !== COMMON && (
                  <button onClick={() => deleteProject(f.key)} title="フォルダを削除" className="absolute right-0 top-0 w-5 h-5 rounded-full bg-white border border-gray-300 text-gray-400 hover:text-red-500 text-xs leading-none opacity-0 group-hover:opacity-100">×</button>
                )}
              </div>
            ))}
          </div>
        ) : (
          // フォルダの中（小分類フォルダ＋資料）
          <div className="flex flex-col gap-4">
            {newest && (
              <button onClick={openProgress} className="flex items-center gap-3 p-3 rounded-xl border border-gray-200 bg-white hover:bg-blue-50 text-left w-full sm:max-w-md">
                <span className="w-11 h-11 rounded-lg flex items-center justify-center text-white flex-shrink-0" style={{ background: DONE_COLOR }}><Icon name="factory" size={24} /></span>
                <span className="min-w-0">
                  <span className="block font-bold text-sm text-gray-800">【出来高】</span>
                  <span className="block text-xs text-gray-600 break-all">製作済みの製品に色を付けて表示</span>
                  <span className="block text-[11px] text-gray-500 break-all">最新のIFC：{newest.file_name}（{formatDateTimeJst(newest.created_at)}）</span>
                </span>
              </button>
            )}
            {childFolders.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-x-3 gap-y-5">
                {childFolders.map(c => (
                  <div key={c.full} className="relative group">
                    <button onClick={() => goSub(c.name)} className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-blue-50 w-full transition-colors" title={c.name}>
                      <div className="relative">
                        <FolderGlyph size={56} />
                        {c.count > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">{c.count}</span>}
                      </div>
                      <span className="text-xs text-gray-700 text-center leading-tight line-clamp-2 break-all w-full">{c.name}</span>
                      <AddedAt at={c.at} />
                    </button>
                    {canEdit && (
                      <button onClick={() => deleteFolder(c.full, c.name)} title="フォルダを削除" className="absolute right-0 top-0 w-5 h-5 rounded-full bg-white border border-gray-300 text-gray-400 hover:text-red-500 text-xs leading-none opacity-0 group-hover:opacity-100">×</button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {empty ? (
              <div className="text-gray-400 text-center py-10">
                <FolderGlyph size={48} className="mx-auto mb-2 opacity-60" />
                <div className="text-sm">このフォルダは空です</div>
                {canEdit && <div className="text-xs mt-1">右上の「新しいフォルダ」や「資料を追加」から登録できます</div>}
              </div>
            ) : currentFiles.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {currentFiles.map(d => (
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
        )}
      </div>

      {progressDoc && (
        <IfcViewer
          url={progressDoc.file_path} name={progressDoc.file_name} docId={progressDoc.id}
          progress={{ project: progressDoc.project_name ?? '', canEdit }}
          onClose={() => setProgressDoc(null)}
        />
      )}

      {viewDoc && (
        viewDoc.kind === 'dxf' ? (
          <DxfCadViewer docId={viewDoc.id} url={viewDoc.file_path} name={viewDoc.file_name} onClose={() => setViewDoc(null)} />
        ) : viewDoc.kind === 'ifc' ? (
          <IfcViewer url={viewDoc.file_path} name={viewDoc.file_name} docId={viewDoc.id} onClose={() => setViewDoc(null)} />
        ) : (
          <MediaViewer
            url={viewDoc.file_path}
            name={viewDoc.file_name}
            isPdf={viewDoc.kind === 'pdf'}
            onClose={() => setViewDoc(null)}
            onAnnotate={
              viewDoc.kind === 'pdf' || viewDoc.kind === 'jpg' || viewDoc.kind === 'png'
                ? () => setAnnotateDoc(viewDoc)
                : undefined
            }
          />
        )
      )}

      {/* 資料への「自分用の書き込み」（共有資料の原本には反映しない） */}
      {annotateDoc && (
        <DocumentAnnotator
          docId={annotateDoc.id}
          url={annotateDoc.file_path}
          name={annotateDoc.file_name}
          onClose={() => setAnnotateDoc(null)}
        />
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

/** フォルダの下の小さな日時（中に最後に追加された日時） */
function AddedAt({ at }: { at: string | null }) {
  if (!at) return null;
  return <span className="text-[10px] text-gray-500 leading-tight text-center tabular-nums">{formatDateTimeJst(at)}</span>;
}

function SortSelect({ value, onChange, withKind }: { value: SortKey; onChange: (key: SortKey) => void; withKind: boolean }) {
  return (
    <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-gray-600">
      <Icon name="sort" size={15} className="text-gray-500" /> 並び順
      <select value={value} onChange={e => onChange(e.target.value as SortKey)} className="px-2 py-1 rounded-lg border border-gray-300 bg-white text-sm text-gray-800">
        {SORTS.filter(o => withKind || o.key !== 'kind').map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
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
      <div className="flex items-start gap-2 px-3 py-2 border-b border-gray-100">
        {selectMode && (
          <input type="checkbox" checked={checked} onChange={onToggleSelect} className="w-4 h-4 flex-shrink-0" />
        )}
        <Icon name={doc.kind === 'ifc' ? 'building' : 'document'} size={18} className="flex-shrink-0 text-gray-500 mt-0.5" />
        <span className="flex-1 min-w-0" title={doc.file_name}>
          <span className="block text-sm font-medium text-gray-800 leading-snug line-clamp-2 break-all">{doc.file_name}</span>
          <span className="block text-xs text-gray-500 mt-0.5 tabular-nums">{formatDateTimeJst(doc.created_at)}{doc.uploaded_by && `　${doc.uploaded_by}`}</span>
        </span>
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
            {doc.kind === 'ifc'
              ? <><Icon name="building" size={13} /> 3Dで開く</>
              : <><Icon name="search" size={13} /> 開く（拡大）</>}
          </button>
        )}
        <a href={doc.file_path} download={doc.file_name} className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">
          <Icon name="download" size={13} /> 保存
        </a>
      </div>
    </div>
  );
}
