'use client';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import InkMenu from './InkMenu';
import NotePages from './NotePages';
import { optionsSide, PenOptions, PenTools, plainTool, TIPS } from './PenBar';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { createInkBoard, type BoardState, type InkBoard, type Picked } from '@/lib/inkBoard';
import { sendPhoto, type Photo } from '@/lib/inkPhoto';
import { paperSize } from '@/lib/note';
import type { PaperChoice } from './PaperOptions';
import { openNote, type NoteHandle, type NoteState } from '@/lib/noteBook';
import { importFiles } from '@/lib/noteImport';
import { notePaper } from '@/lib/notePaper';
import { makePdfBlob, pageJpegBlob, pageThumb, printPaper, savePdf } from '@/lib/paperOut';
import { pensOr, startPens, styled, toolOf, type Using } from '@/lib/pens';

// ノートを開いて書く画面。書き味・道具・拡大・PDFは資料や伝票と同じ（lib/inkBoard.ts, components/PenBar.tsx）。
// ちがうのは、保存ボタンが無く自動で保存すること（lib/noteBook.ts が受け持つ）と、上でページを切り替えられること。

const PENS = startPens({ c: '#111111', w: 2 });
const START: BoardState = { undo: false, redo: false, dirty: false, empty: true, zoom: 100, page: 1, pages: 1 };
const fingerOr = (saved: unknown): boolean =>
  typeof saved === 'boolean' ? saved : typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;
const BUTTON = 'inline-flex items-center justify-center gap-1 h-9 min-w-9 px-2 sm:px-3 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap flex-shrink-0 disabled:opacity-40';

/** 保存の様子を、ことばで出す */
function SaveState({ ns }: { ns: NoteState }) {
  if (ns.status === 'gone') return <span className="text-xs text-red-600">このノートは消えました</span>;
  if (ns.status === 'off') return <span className="inline-flex items-center gap-1 text-xs text-red-600"><Icon name="warning" size={14} /> {ns.error || 'つながりません'}</span>;
  if (ns.status === 'saving') return <span className="inline-flex items-center gap-1 text-xs text-gray-500"><Icon name="spinner" size={14} className="animate-spin" /> 保存中</span>;
  if (ns.status === 'wait') return <span className="text-xs text-gray-400">保存します…</span>;
  if (ns.status === 'loading') return <span className="inline-flex items-center gap-1 text-xs text-gray-400"><Icon name="spinner" size={14} className="animate-spin" /> 読み込み中</span>;
  return <span className="inline-flex items-center gap-1 text-xs text-gray-400"><Icon name="check" size={14} /> 保存済み</span>;
}

export default function NotebookEditor({ id, visible, canEdit = true, onTitle, onBack }: { id: number; visible: boolean; canEdit?: boolean; onTitle?: (title: string) => void; onBack?: () => void }) {
  const [pens, setPens] = useDeviceSetting('pensNote', useMemo(() => pensOr(PENS), []));
  const [finger, setFinger] = useDeviceSetting('inkFinger', fingerOr);
  const [chosen, setUsing] = useState<Using>('pen');
  const [ruler, setRuler] = useState(false);
  const [board, setBoard] = useState<InkBoard | null>(null);
  const [bs, setBs] = useState(START);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [ns, setNs] = useState<NoteState>({ status: 'loading', title: '', pages: [], page: 0, error: '' });
  const [busy, setBusy] = useState('');
  const [showPages, setShowPages] = useState(false);
  const [hint, setHint] = useState(true);
  const [fresh, setFresh] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareMsg, setShareMsg] = useState('');
  const note = useRef<NoteHandle | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const using = canEdit ? chosen : 'hand', tip = fresh && !picked ? TIPS[using] : undefined;

  // 一覧に出す表紙サムネ。書いたあと・ページが変わったあとに、1ページ目を小さな画像にして覚えさせる
  const coverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coverBusy = useRef(false);
  const scheduleCoverRef = useRef(() => {});
  const snapCover = async () => {
    const h = note.current;
    if (!board || !h || coverBusy.current) return;
    const pages = h.state().pages;
    if (!pages.length) return;
    coverBusy.current = true;
    const paper = notePaper(pages);
    try { h.cover(await pageThumb(paper, board.strokes(), 0)); }
    catch { /* 表紙は作れなくても困らない */ }
    finally { paper.close(); coverBusy.current = false; }
  };
  const scheduleCover = () => {
    if (coverTimer.current) clearTimeout(coverTimer.current);
    coverTimer.current = setTimeout(() => void snapCover(), 3000);
  };
  useEffect(() => { scheduleCoverRef.current = scheduleCover; }); // onInk から最新のものを呼べるようにする
  useEffect(() => () => { if (coverTimer.current) clearTimeout(coverTimer.current); }, []);

  const attach = useCallback((root: HTMLDivElement | null) => {
    if (!root) return;
    const made = createInkBoard(root, {
      onState: setBs,
      onStroke: (s) => { setHint(false); setFresh(false); if (s.t === 's') setUsing('pen'); },
      onPick: (p) => { setPicked(p); if (p) setFresh(false); },
      onInk: () => { note.current?.touched(); scheduleCoverRef.current(); },
    }, canEdit ? optionsSide : undefined, false); // deepUndo=false：ノートの「戻す」は、開いてから書いた分だけ
    setBoard(made);
    return () => { made.destroy(); setBoard(null); setPicked(null); };
  }, [canEdit]);

  useEffect(() => {
    if (!board) return;
    const h = openNote(id, board);
    note.current = h;
    const unsub = h.subscribe(setNs); // 最初の状態（読み込み中）は useState の初期値どおり。更新は subscribe が届ける
    const onHide = () => { if (document.visibilityState === 'hidden') void h.flush(); };
    const onLeave = () => void h.flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onLeave);
    return () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); unsub(); note.current = null; void h.close(); };
  }, [board, id]);

  // 読み込み直後やページが変わったときも表紙を撮り直す（書かないPDF/写真のノートも1ページ目を表紙にできる）
  useEffect(() => { if (board && ns.pages.length) scheduleCoverRef.current(); }, [board, ns.pages]);

  const tool = useMemo(() => toolOf(using, pens), [using, pens]);
  useEffect(() => { board?.setTool(tool); }, [board, tool]);
  useEffect(() => { board?.setFinger(finger && canEdit); }, [board, finger, canEdit]);
  useEffect(() => { board?.setRuler(ruler); }, [board, ruler]);
  useEffect(() => { if (ns.title) onTitle?.(ns.title); }, [ns.title, onTitle]);

  async function addPhotos(list: File[]) {
    if (!board || busy || !list.length) return;
    const sent: Photo[] = [];
    let wrong = '';
    for (const file of list) {
      setBusy(`写真を入れています…${list.length > 1 ? `（${sent.length + 1} / ${list.length}枚）` : ''}`);
      try { sent.push(await sendPhoto(file, true)); } catch (e) { wrong = e instanceof Error ? e.message : `${e}`; }
    }
    setBusy('');
    if (sent.length) { board.addPhotos(sent); setUsing('lasso'); }
    if (wrong) alert(wrong);
  }
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    const images = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (!images.length || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    addPhotos(images);
  });

  useEffect(() => {
    if (!board || !canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && key === 'z' && !e.shiftKey) board.undo();
      else if (ctrl && (key === 'y' || key === 'z')) board.redo();
      else if (!ctrl && (key === 'delete' || key === 'backspace')) board.remove();
      else if (key === 'escape') board.unpick();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste); };
  }, [board, canEdit]);

  async function output(kind: 'PDF' | '印刷') {
    if (!board || busy || !ns.pages.length) return;
    const paper = notePaper(ns.pages);
    const show = (page: number) => setBusy(`${kind}の準備をしています…${paper.pages.length > 1 ? `（${page} / ${paper.pages.length}ページ）` : ''}`);
    show(1);
    try {
      const strokes = board.strokes();
      if (kind === 'PDF') await savePdf(paper, strokes, ns.title || 'ノート', 0, show);
      else await printPaper(paper, strokes, ns.title || 'ノート', null, show);
    } catch (e) {
      console.error(e);
      alert(`${kind}の準備ができませんでした。もう一度お試しください。`);
    } finally {
      paper.close();
      setBusy('');
    }
  }

  // ノートを「資料」タブに共有する。PDFは1件、JPGはページごとに1件ずつ送る。
  async function share(fmt: 'PDF' | 'JPG', projectName: string) {
    if (!board || busy || !ns.pages.length) return;
    setShowShare(false);
    const paper = notePaper(ns.pages);
    const title = ns.title || 'ノート';
    const show = (n: number) => setBusy(`資料に共有しています…${paper.pages.length > 1 ? `（${n} / ${paper.pages.length}ページ）` : ''}`);
    show(1);
    try {
      const strokes = board.strokes();
      const out: { name: string; blob: Blob }[] = [];
      if (fmt === 'PDF') {
        out.push({ name: `${title}.pdf`, blob: await makePdfBlob(paper, strokes, 0, show) });
      } else {
        for (let i = 0; i < paper.pages.length; i++) {
          show(i + 1);
          const suffix = paper.pages.length > 1 ? `_${i + 1}` : '';
          out.push({ name: `${title}${suffix}.jpg`, blob: await pageJpegBlob(paper, strokes, i) });
        }
      }
      for (const f of out) {
        const fd = new FormData();
        fd.append('file', new File([f.blob], f.name, { type: f.blob.type }));
        if (projectName.trim()) fd.append('project_name', projectName.trim());
        const res = await fetch('/api/documents', { method: 'POST', body: fd });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || '共有できませんでした'); }
      }
      setShareMsg(`✅ 資料に共有しました（${fmt}・${out.length}件）`);
      setTimeout(() => setShareMsg(''), 6000);
    } catch (e) {
      alert(e instanceof Error ? e.message : '共有できませんでした。もう一度お試しください。');
    } finally {
      paper.close();
      setBusy('');
    }
  }

  const rename = () => {
    const t = window.prompt('ノートの名前', ns.title)?.trim();
    if (t == null || !t || t === ns.title) return;
    void note.current?.rename(t);
  };
  const addPage = (before: number | null, choice: PaperChoice) => {
    const { w, h } = paperSize(choice.size, choice.wide);
    void note.current?.addPages(before, [{ kind: choice.ruling, w, h, color: choice.color }]);
  };
  async function addFiles(before: number | null, list: File[]) {
    if (!list.length || busy) return;
    setBusy('取り込んでいます…');
    try {
      const { pages, files: send } = await importFiles(list);
      await note.current?.addPages(before, pages, send);
    } catch (e) {
      alert(e instanceof Error ? e.message : '取り込めませんでした');
    } finally {
      setBusy('');
    }
  }
  const removePage = (pid: number) => {
    if (ns.pages.length <= 1) return;
    if (!window.confirm('このページを消します。書いた内容も消えます。よろしいですか？')) return;
    void note.current?.removePage(pid);
  };

  const pill = 'pointer-events-none absolute z-10 bg-gray-800/80 text-white rounded-full';
  return (
    <div
      aria-label={ns.title || 'ノート'}
      className={`absolute inset-0 flex flex-col bg-[#e5e9ef] ${visible ? '' : 'hidden'}`}
      style={{ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
    >
      <header className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-gray-200 bg-white px-2 py-1.5 sm:px-3">
        {onBack && <button type="button" onClick={onBack} className={BUTTON} aria-label="一覧に戻る" title="ノート一覧に戻る"><Icon name="back" size={16} /><span className="hidden sm:inline">戻る</span></button>}
        <button type="button" onClick={() => setShowPages((v) => !v)} className={BUTTON} aria-label="ページ一覧"><Icon name="pages" size={16} /><span className="hidden sm:inline">ページ</span></button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button type="button" onClick={canEdit ? rename : undefined} className="min-w-0 truncate text-sm font-bold text-gray-800" title={ns.title}>{ns.title || '無題'}</button>
          <SaveState ns={ns} />
        </div>
        {canEdit && (
          <div className="order-last basis-full min-w-0 2xl:order-none 2xl:basis-0 2xl:flex-1">
            <PenTools
              using={using} pens={pens} stamp={false} ruler={ruler}
              onUse={(u, k) => { setUsing(u); setFresh(true); if (k && k !== pens.pen) setPens({ ...pens, pen: k }); }}
              onRuler={() => setRuler(!ruler)}
              onPhoto={() => files.current?.click()}
              undo={bs.undo ? () => board?.undo() : null}
              redo={bs.redo ? () => board?.redo() : null}
              zoom={bs.zoom}
              onZoom={(f) => (f ? board?.zoomBy(f) : board?.fit())}
            />
          </div>
        )}
        <div className="flex flex-shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => output('PDF')} disabled={!ns.pages.length || !!busy} className={BUTTON} aria-label="PDFにする" title="書き込み入りのPDFにする"><Icon name="document" size={16} /><span className="hidden sm:inline">PDF</span></button>
          <button type="button" onClick={() => output('印刷')} disabled={!ns.pages.length || !!busy} className={BUTTON} aria-label="印刷"><Icon name="printer" size={16} /><span className="hidden sm:inline">印刷</span></button>
          {canEdit && <button type="button" onClick={() => setShowShare(true)} disabled={!ns.pages.length || !!busy} className={BUTTON} aria-label="資料に共有" title="資料タブに追加する"><Icon name="share" size={16} /><span className="hidden sm:inline">共有</span></button>}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {canEdit && (
          <PenOptions
            using={using} pens={pens} onPens={setPens}
            items={picked?.items ?? null}
            onStyle={(change, picking) => board?.restyle((s) => styled(s, change), picking ? 'color' : undefined)}
            finger={finger} onFinger={setFinger}
            onClear={bs.empty ? null : () => { if (confirm('このページの書き込みを、ぜんぶ消しますか？')) board?.clear(); }}
          />
        )}
        <div className="relative flex min-h-0 flex-1">
          {showPages && (
            <>
              <div className="absolute inset-0 z-20 bg-black/20 md:hidden" onClick={() => setShowPages(false)} />
              <div className="absolute inset-y-0 left-0 z-30 w-64 max-w-[80%] border-r border-gray-200 md:static md:z-auto md:w-56 md:max-w-none">
                <NotePages
                  pages={ns.pages} page={ns.page} canEdit={canEdit}
                  onGo={(i) => { note.current?.goPage(i); setShowPages(false); }}
                  onAdd={addPage} onAddFiles={addFiles} onRemove={removePage} onOrder={(ids) => void note.current?.orderPages(ids)} onClose={() => setShowPages(false)}
                />
              </div>
            </>
          )}
          <div className="relative min-h-0 flex-1">
            <div ref={attach} data-ink className="absolute inset-0 overflow-hidden" />
            {canEdit && <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(Array.from(e.target.files ?? [])); e.target.value = ''; }} />}
            {board && picked && !picked.busy && !picked.typing && <InkMenu picked={picked} board={board} />}
            {bs.pages > 1 && <div className={`${pill} left-2 bottom-2 px-3 py-1 text-xs tabular-nums`}>{bs.page} / {bs.pages}ページ</div>}
            {busy ? (
              <div className={`${pill} left-1/2 -translate-x-1/2 bottom-4 px-4 py-2 text-sm whitespace-nowrap inline-flex items-center gap-2`}><Icon name="spinner" size={16} className="animate-spin" /> {busy}</div>
            ) : canEdit && (tip || (hint && bs.empty && !picked)) && (
              <div className={`${pill} left-1/2 -translate-x-1/2 bottom-12 px-4 py-2 text-xs text-center w-max max-w-[92%] !rounded-2xl leading-5 ${tip && plainTool(using) ? 'max-lg:hidden' : ''}`}>
                {tip || (finger ? '指でもペンでも書けます。動かす・拡大は2本の指で' : 'ペンかマウスで書けます。指1本で動かす、2本で拡大')}
              </div>
            )}
            {shareMsg && <div className={`${pill} left-1/2 -translate-x-1/2 bottom-16 px-4 py-2 text-sm whitespace-nowrap`}>{shareMsg}</div>}
          </div>
        </div>
      </div>
      {showShare && <ShareDialog title={ns.title || 'ノート'} onClose={() => setShowShare(false)} onShare={share} />}
    </div>
  );
}

// ノートを「資料」タブに共有する小さな窓（形式・物件）。
function ShareDialog({ title, onClose, onShare }: { title: string; onClose: () => void; onShare: (fmt: 'PDF' | 'JPG', project: string) => void }) {
  const [fmt, setFmt] = useState<'PDF' | 'JPG'>('PDF');
  const [project, setProject] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  // 物件の候補を読み込む
  useEffect(() => {
    let on = true;
    fetch('/api/deliveries/projects')
      .then((r) => (r.ok ? r.json() : []))
      .then((a) => { if (on && Array.isArray(a)) setProjects(a.filter((x): x is string => typeof x === 'string')); })
      .catch(() => { /* 候補が無くても手入力できる */ });
    return () => { on = false; };
  }, []);
  const FMT = 'flex-1 rounded-lg border px-3 py-2 text-sm font-medium';
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-1 font-bold text-gray-800">資料に共有</h3>
        <p className="mb-4 text-xs text-gray-500">「{title}」を資料タブに追加します。</p>

        <label className="mb-1 block text-xs font-medium text-gray-500">形式</label>
        <div className="mb-4 flex gap-2">
          {(['PDF', 'JPG'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setFmt(k)} className={FMT} style={fmt === k ? { background: '#0d2c66', color: 'white', borderColor: '#0d2c66' } : { borderColor: '#d1d5db', color: '#374151' }}>{k}</button>
          ))}
        </div>

        <label className="mb-1 block text-xs font-medium text-gray-500">物件（空欄＝全物件共通）</label>
        <input list="note-share-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder="物件名を入力または選択" className="mb-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-gray-400 focus:outline-none" />
        <datalist id="note-share-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
        <p className="mb-4 mt-1 text-xs text-gray-400">{fmt === 'JPG' ? '複数ページは、ページごとに1枚ずつ追加します。' : '全ページを1つのPDFにして追加します。'}</p>

        <div className="flex items-center justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">やめる</button>
          <button onClick={() => onShare(fmt, project)} className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: '#0d2c66' }}>共有する</button>
        </div>
      </div>
    </div>
  );
}
