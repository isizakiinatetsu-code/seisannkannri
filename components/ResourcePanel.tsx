'use client';
import { useEffect, useMemo, useState } from 'react';
import FileList, { FolderGlyph, type Entry, type FileView } from '@/components/FileList';
import Icon, { type IconName } from '@/components/Icon';
import MediaViewer from '@/components/MediaViewer';
import DxfCadViewer from '@/components/DxfCadViewer';
import IfcViewer from '@/components/IfcViewer';
import DocumentAnnotator from '@/components/DocumentAnnotator';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { COMMON, COMMON_LABEL, PERSONAL, PERSONAL_LABEL, extOf } from '@/lib/fileNames';
import { SORTS, latest, sortItems, sortKeyOr, type SortKey } from '@/lib/docSort';

// 【ファイル】【IFC】タブ。パソコンのファイル表示のように、まず物件（＋全物件共通）の
// 「フォルダ」が並び、フォルダを開くとその物件の関連ファイルが出てくる。
// さらにフォルダの中に「小分類フォルダ（入れ子）」を作って整理できる。
// - 一番上の「個人ファイル」は自分だけに見える。どの人にも最初からあり、閲覧だけの人も使える（【IFC】には無い）。
// - JPG/PNG/PDF/DXF はシステム内で開いて拡大(ズーム)して見られる。
// - 一覧の見た目と操作（選ぶ・名前の変更・右クリックなど）は components/FileList.tsx。
// - 並び順と表示（詳細・大きいアイコン）は端末ごとに覚える。

interface Doc {
  id: number;
  project_name: string | null;
  file_name: string;
  file_path: string;
  kind: string; // pdf | jpg | png | dxf
  subfolder: string | null; // '' = フォルダ直下
  file_size: number | null;
  uploaded_by: string | null;
  created_at: string;
  mine: boolean; // 自分の個人ファイルか
}
interface Folder {
  id: number;
  project_name: string | null;
  path: string;
  created_at: string;
  mine: boolean;
}

const labelOf = (key: string) => (key === COMMON ? COMMON_LABEL : key === PERSONAL ? PERSONAL_LABEL : key);
/** どの大分類フォルダの中の物か */
const keyOf = (x: { project_name: string | null; mine: boolean }) => (x.mine ? PERSONAL : x.project_name || COMMON);
const newestOf = (docs: Doc[]) => docs.reduce<Doc | null>((a, d) => (!a || d.created_at > a.created_at ? d : a), null);
// 物件の一覧は名前で探すので名前順、フォルダの中は新しい物が分かるよう新しい順を最初の並びにする
const rootSortOf = sortKeyOr('name');
const fileSortOf = sortKeyOr('new');
const viewOf = (saved: unknown): FileView => (saved === 'icon' ? 'icon' : 'detail');

// このパネルは「ファイル(docs)」と「IFC(ifc)」の両方で使う。scope で扱うファイル種別を切り替える。
const SCOPE = {
  docs: {
    rootLabel: 'ファイル',
    rootHint: '物件ごと・全物件共通・個人のPDF / DXF / 画像',
    accept: '.pdf,.dxf,.jpg,.jpeg,.png,.webp',
    uploadHint: 'PDF / DXF / JPG / PNG（最大30MB）',
    rootIcon: 'inbox' as const,
    multi: true,
    fixed: [PERSONAL, COMMON],
    addLabel: 'ファイルを追加',
    match: (kind: string) => kind !== 'ifc',
  },
  ifc: {
    rootLabel: 'IFC（3Dモデル）',
    rootHint: '物件ごと・全物件共通のIFC（BIM 3Dモデル）',
    accept: '.ifc',
    uploadHint: 'IFC（最大300MB）',
    rootIcon: 'building' as const,
    multi: false,
    fixed: [COMMON],
    addLabel: 'IFCを追加',
    match: (kind: string) => kind === 'ifc',
  },
};

export default function ResourcePanel({
  canEdit: editor,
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
  const canEdit = editor || openFolder === PERSONAL; // 自分の個人ファイルの中は、閲覧だけの人も追加・変更できる
  const [subPath, setSubPath] = useState(''); // フォルダ内のパス（'' = 直下）
  const [rootSort, setRootSort] = useDeviceSetting('docRootSort', rootSortOf);
  const [fileSort, setFileSort] = useDeviceSetting('docSort', fileSortOf);
  const [viewDoc, setViewDoc] = useState<Doc | null>(null);
  const [progressDoc, setProgressDoc] = useState<Doc | null>(null); // 【出来高】で開いているIFC
  const [annotateDoc, setAnnotateDoc] = useState<Doc | null>(null); // 書き込みを開いているファイル

  // 選択
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set()); // Entry.id
  const [renaming, setRenaming] = useState<string | null>(null);
  const [view, setView] = useDeviceSetting('docView', viewOf);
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

  // ファイルタブを開いている間は、ファイルを画面外へドロップしても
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
  // このパネルは scope（ファイル/IFC）ごとに別インスタンスで、scope は固定。初回マウント時に読み込む。
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  // このパネルの対象（ファイル or IFC）のファイルだけに絞る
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
      const inside = scopedDocs.filter(d => keyOf(d) === key);
      const made = folders.filter(f => keyOf(f) === key);
      return { key, count: inside.length, at: latest(inside.map(d => d.created_at)) ?? latest(made.map(f => f.created_at)) };
    };
    return [...cfg.fixed.map(summary), ...sortItems(projects.map(summary), rootSort, f => ({ name: f.key, at: f.at, size: f.count }))];
  }, [scopedDocs, folders, projects, rootSort, cfg]);

  const proj = openFolder === COMMON ? null : openFolder; // 現在の物件（null=共通、PERSONAL=個人ファイル）

  const docsInScope = useMemo(
    () => openFolder == null ? [] : scopedDocs.filter(d => keyOf(d) === openFolder),
    [scopedDocs, openFolder],
  );

  // 現在パスの小分類フォルダ（直下の子）と、その中のファイル
  const { childFolders, currentFiles } = useMemo(() => {
    if (openFolder == null) return { childFolders: [] as { name: string; full: string; count: number; at: string | null }[], currentFiles: [] as Doc[] };
    const foldersInScope = folders.filter(f => keyOf(f) === openFolder);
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
      childFolders: sortItems(childFolders, fileSort, f => ({ name: f.name, at: f.at, size: f.count })),
      currentFiles: sortItems(currentFiles, fileSort, d => ({ name: d.file_name, at: d.created_at, kind: d.kind, size: d.file_size })),
    };
  }, [folders, docsInScope, openFolder, subPath, fileSort]);

  // 【出来高】: 物件フォルダにIFCがあれば自動で1つ出る。いつも、いちばん新しく追加されたIFCを使う
  const newest = scope === 'ifc' && subPath === '' ? newestOf(docsInScope) : null;
  async function openProgress() {
    // ほかの人が追加した分も含めるため、開くときに一覧を取り直す
    const fresh = await load();
    setProgressDoc(newestOf((fresh ?? []).filter(d => cfg.match(d.kind) && keyOf(d) === openFolder)) ?? newest);
  }

  const crumbs = subPath ? subPath.split('/') : [];

  /** ほかのフォルダへ移るときの片付け */
  function leave() { setSelectMode(false); setSelected(new Set()); setRenaming(null); setShowAdd(false); setShowNewFolder(false); }
  function enterProject(key: string) {
    setOpenFolder(key); setSubPath(''); leave();
  }
  function goSub(name: string) {
    setSubPath(p => (p ? p + '/' : '') + name);
    leave();
  }
  function gotoCrumb(index: number) {
    setSubPath(crumbs.slice(0, index + 1).join('/'));
    leave();
  }
  function goRoot() { setOpenFolder(null); setSubPath(''); leave(); }
  function goFolderTop() { setSubPath(''); leave(); }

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

  async function handleUpload(list: FileList | null) {
    if (!list?.length || uploading) return;
    // このタブで扱わない種類は受け取らない（別のタブに入ってしまい、追加したのに見つからなくなる）
    const allowed = (name: string) => cfg.accept.split(',').includes(extOf(name).toLowerCase());
    const files = Array.from(list).filter(f => allowed(f.name));
    const failed = Array.from(list).filter(f => !allowed(f.name)).map(f => `${f.name}（${cfg.rootLabel}に入れられるのは ${cfg.uploadHint}）`);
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
      for (const file of files) {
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
        } catch (e) {
          failed.push(`${file.name}（${(file.size / 1024 / 1024).toFixed(1)}MB${e instanceof TypeError ? '・通信できませんでした' : e instanceof Error ? `・${e.message}` : ''}）`);
        }
      }
      await load();
      if (ok > 0 && openFolder == null) setOpenFolder(projectName == null ? COMMON : projectName);
      if (failed.length === 0) {
        setShowAdd(false); setAddProject(''); setAddCommon(false);
      } else {
        // 失敗分は画面に残して知らせる（大きいファイルはサイズ上限に当たっている可能性）。
        setShowAdd(true); // ドロップで追加したときは閉じているので、開いて見せる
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

  // 画面に並べるもの。フォルダが先（パソコンと同じ）。id は p:物件 / f:フォルダのパス / d:ファイルの番号
  const entries = useMemo<Entry[]>(() => {
    if (openFolder == null) return projectFolders.map(f => ({ id: `p:${f.key}`, type: 'folder', name: labelOf(f.key), at: f.at, count: f.count, fixed: cfg.fixed.includes(f.key), hint: f.key === PERSONAL ? '自分だけに見えます' : undefined }));
    return [
      ...(newest ? [{ id: 'x:progress', type: 'progress' as const, name: '【出来高】', at: newest.created_at, hint: `製作済みの製品に色を付けて表示（最新のIFC：${newest.file_name}）`, fixed: true }] : []),
      ...childFolders.map(c => ({ id: `f:${c.full}`, type: 'folder' as const, name: c.name, at: c.at, count: c.count })),
      ...currentFiles.map(d => ({ id: `d:${d.id}`, type: 'file' as const, name: d.file_name, at: d.created_at, size: d.file_size, by: d.uploaded_by, image: d.kind === 'jpg' || d.kind === 'png' ? d.file_path : undefined })),
    ];
  }, [openFolder, projectFolders, newest, childFolders, currentFiles, cfg]);
  const chosen = entries.filter(e => selected.has(e.id));
  const docOf = (e: Entry) => currentFiles.find(d => `d:${d.id}` === e.id);

  function openEntry(e: Entry) {
    if (e.type === 'progress') openProgress();
    else if (e.type === 'file') setViewDoc(docOf(e) ?? null);
    else if (openFolder == null) enterProject(e.id.slice(2));
    else goSub(e.name);
  }
  function saveEntries(list: Entry[]) {
    for (const d of list.map(docOf)) {
      if (!d) continue;
      const a = document.createElement('a');
      a.href = d.file_path; a.download = d.file_name;
      a.click();
    }
  }

  const send = (url: string, method: string, body?: unknown) =>
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  /** フォルダの指定（物件フォルダ自身は path が空） */
  const folderRef = (e: Entry) => (e.id.startsWith('p:') ? { project_name: e.id.slice(2), path: '', scope } : { project_name: proj ?? '', path: e.id.slice(2), scope });

  async function renameEntry(e: Entry, name: string): Promise<string | null> {
    try {
      const res = e.type === 'file' ? await send(`/api/documents/${e.id.slice(2)}`, 'PATCH', { name }) : await send('/api/document-folders', 'PATCH', { ...folderRef(e), name });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data?.error || '名前を変えられませんでした';
      await load();
      // 名前が変わっても、選んだままにする
      const id = e.type === 'file' ? e.id : e.id.startsWith('p:') ? `p:${data.name}` : `f:${subPath ? `${subPath}/` : ''}${data.name}`;
      setSelected(new Set([id]));
      return null;
    } catch { return '名前を変えられませんでした。通信環境を確認してください'; }
  }

  async function deleteEntries(all: Entry[]) {
    const list = all.filter(e => !e.fixed);
    if (!list.length) return;
    const what = list.length === 1 ? `「${list[0].name}」` : `選択した ${list.length} 個`;
    const inside = list.some(e => e.type === 'folder') ? '（フォルダは中のファイルごと削除します）' : '';
    if (!confirm(`${what}を削除しますか？${inside}\n元に戻せません。`)) return;
    setDeleting(true);
    try {
      let failed = 0;
      for (const e of list) {
        const res = await (e.type === 'file' ? send(`/api/documents/${e.id.slice(2)}`, 'DELETE') : send('/api/document-folders', 'DELETE', folderRef(e))).catch(() => null);
        if (!res?.ok) failed++;
      }
      await load(); setSelected(new Set()); setSelectMode(false);
      if (failed) alert(`${failed}個を削除できませんでした`);
    } finally { setDeleting(false); }
  }

  // 図面・3D・書き込みなどを上に重ねて開いている間は、下の一覧を操作させない（見えない所で名前の変更や削除が始まるため）
  const covered = !!(viewDoc || progressDoc || annotateDoc);

  // ドラッグ＆ドロップでアップロード
  // 【出来高】を開いている間のドロップは製作台帳なので、ここでは受け取らない（ファイルとして登録しない）
  function onDragOverRoot(e: React.DragEvent) {
    if (!canEdit || covered) return;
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
    if (!canEdit || covered) return;
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;
    if (openFolder == null) {
      alert('先にフォルダを開いてから、その中へドロップしてください。');
      return;
    }
    handleUpload(files);
  }

  const empty = entries.length === 0;
  const free = chosen.length > 0 && chosen.every(e => !e.fixed);
  const allSelected = !empty && chosen.length === entries.length;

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
              <Icon name="plus" size={15} /> {cfg.addLabel}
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
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) createFolder(); }}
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
              <input type="file" multiple={cfg.multi} accept={cfg.accept} className="hidden" disabled={uploading} onChange={e => { handleUpload(e.target.files); e.target.value = ''; }} />
            </label>
            <span className="text-xs text-gray-500">{cfg.uploadHint}</span>
          </div>
          {addError && <div className="text-xs text-red-600">{addError}</div>}
        </div>
      )}

      {/* 操作（パソコンのフォルダの上の帯と同じ並び） */}
      {!loading && !error && !empty && (
        <div className="flex-shrink-0 px-2 py-1 bg-gray-50 border-b flex items-center gap-1 flex-wrap text-sm text-gray-700">
          {canEdit && <Tool icon="edit" label="名前の変更" disabled={chosen.length !== 1 || !free} onClick={() => setRenaming(chosen[0].id)} />}
          <Tool icon="download" label="保存" disabled={!chosen.length || chosen.some(e => e.type !== 'file')} onClick={() => saveEntries(chosen)} />
          {canEdit && <Tool icon={deleting ? 'spinner' : 'trash'} label={deleting ? '削除中...' : '削除'} disabled={!free || deleting} onClick={() => deleteEntries(chosen)} />}
          <span className="w-px h-5 bg-gray-300 mx-1" />
          <Tool icon="check" label="選択" on={selectMode} onClick={() => { setSelectMode(!selectMode); setSelected(new Set()); }} />
          {selectMode && <button type="button" onClick={() => setSelected(new Set(allSelected ? [] : entries.map(e => e.id)))} className="h-9 px-2 rounded text-blue-700 hover:bg-blue-50">{allSelected ? '全解除' : '全選択'}</button>}
          {chosen.length > 0 && <span className="text-xs text-gray-500 px-1">{chosen.length}個を選択</span>}
          <div className="ml-auto flex items-center gap-1">
            <SortSelect value={openFolder == null ? rootSort : fileSort} onChange={openFolder == null ? setRootSort : setFileSort} />
            <Tool icon="menu" label="詳細" on={view === 'detail'} onClick={() => setView('detail')} />
            <Tool icon="pages" label="大アイコン" on={view === 'icon'} onClick={() => setView('icon')} />
          </div>
        </div>
      )}

      {/* 本体 */}
      <div inert={covered} className="flex-1 min-h-0 overflow-y-auto bg-white">
        {loading ? (
          <div className="text-gray-400 flex items-center gap-2 justify-center py-10"><Icon name="spinner" size={24} className="animate-spin" /> 読み込み中...</div>
        ) : error ? (
          <div className="text-red-600 text-center py-10 text-sm">読み込みに失敗しました。通信環境を確認してください。</div>
        ) : empty ? (
          <div className="text-gray-500 text-center py-10">
            <FolderGlyph size={48} className="mx-auto mb-2 opacity-60" />
            <div className="text-sm">このフォルダは空です</div>
            {canEdit && <div className="text-xs mt-1">右上の「新しいフォルダ」や「{cfg.addLabel}」から登録できます</div>}
          </div>
        ) : (
          <FileList
            entries={entries} view={view} canEdit={canEdit} checking={selectMode}
            sort={openFolder == null ? rootSort : fileSort} onSort={openFolder == null ? setRootSort : setFileSort}
            selected={selected} onSelect={setSelected}
            renaming={renaming} onRenaming={setRenaming} onRename={renameEntry}
            onOpen={openEntry} onSave={saveEntries} onDelete={deleteEntries}
          />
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

      {/* 書き込み（元のファイルには反映しない） */}
      {annotateDoc && (
        <DocumentAnnotator
          docId={annotateDoc.id}
          url={annotateDoc.file_path}
          name={annotateDoc.file_name}
          mine={annotateDoc.mine}
          canEdit={editor}
          onClose={() => setAnnotateDoc(null)}
        />
      )}
    </div>
  );
}

function Tool({ icon, label, on, disabled, onClick }: { icon: IconName; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={on} title={label}
      className={`h-9 px-2 inline-flex items-center gap-1.5 rounded whitespace-nowrap disabled:opacity-35 ${on ? 'bg-blue-100 text-blue-800' : 'enabled:hover:bg-gray-200'}`}>
      <Icon name={icon} size={17} className={icon === 'spinner' ? 'animate-spin' : ''} /><span className="hidden lg:inline">{label}</span>
    </button>
  );
}

function SortSelect({ value, onChange }: { value: SortKey; onChange: (key: SortKey) => void }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
      <Icon name="sort" size={16} className="text-gray-500" /><span className="hidden lg:inline">並べ替え</span>
      <select aria-label="並べ替え" value={value} onChange={e => onChange(e.target.value as SortKey)} className="h-9 px-1.5 rounded border border-gray-300 bg-white text-sm text-gray-800">
        {SORTS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
  );
}
