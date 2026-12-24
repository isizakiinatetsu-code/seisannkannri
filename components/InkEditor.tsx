'use client';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import Icon from '@/components/Icon';
import InkMenu from '@/components/InkMenu';
import { optionsSide, PenOptions, PenTools, plainTool, TIPS } from '@/components/PenBar';
import { useDeviceSetting } from '@/lib/deviceSetting';
import { formatDateTimeJst } from '@/lib/format';
import type { Stroke } from '@/lib/ink';
import { createInkBoard, type BoardState, type InkBoard, type Picked } from '@/lib/inkBoard';
import { sendPhoto, type Photo } from '@/lib/inkPhoto';
import type { Paper } from '@/lib/paper';
import { printPaper, savePdf } from '@/lib/paperOut';
import { pensOr, styled, toolOf, type Pens, type Using } from '@/lib/pens';

// 書き込み画面の共通の枠（資料・伝票・チェックシート）。
// 描く・消す・動かす・拡大するのは lib/inkBoard.ts、ここは道具の選択・保存・PDF・印刷を受け持つ。

export interface Opened {
  paper: Paper;
  strokes: Stroke[];
  savedAt: string | null;
  /** まだ保存していない内容か（様式を切り替えた直後など） */
  changed?: boolean;
}

interface Props {
  title: string;
  badge?: string;
  note?: string;
  /** 重なりの順（z-[60] など） */
  layer: string;
  canEdit: boolean;
  /** ペンの設定を端末に覚える名前と、最初の設定 */
  setting: string;
  base: Pens;
  stamp?: boolean;
  clearAsk: string;
  /** 題名の横に置くもの（様式の切り替え）。empty は、まだ何も書いていないか */
  extra?: (empty: boolean) => ReactNode;
  /** 紙と書き込みを開く。関数が変わったら開き直す */
  open: () => Promise<Opened>;
  /** 保存して、保存した日時を返す */
  save: (strokes: Stroke[]) => Promise<string>;
  file: string;
  /** PDFの余白(mm)と、印刷の用紙の指定 */
  margin?: number;
  printCss?: string;
  onClose: () => void;
}

const START: BoardState = { undo: false, redo: false, dirty: false, empty: true, zoom: 100, page: 1, pages: 1 };
/** 指でも書くか。決めていなければ、ペンを使わないスマホだけ「書く」にする */
const fingerOr = (saved: unknown): boolean =>
  typeof saved === 'boolean' ? saved : typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;

const BUTTON = 'inline-flex items-center justify-center gap-1 h-9 min-w-9 px-2 sm:px-3 rounded-lg border border-gray-300 text-sm bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap flex-shrink-0 disabled:opacity-40';

export default function InkEditor({
  title, badge, note, layer, canEdit, setting, base, stamp = false, clearAsk, extra, open, save, file, margin = 0, printCss, onClose,
}: Props) {
  const [pens, setPens] = useDeviceSetting(setting, useMemo(() => pensOr(base), [base]));
  const [finger, setFinger] = useDeviceSetting('inkFinger', fingerOr);
  const [chosen, setUsing] = useState<Using>('pen');
  const [ruler, setRuler] = useState(false);
  const [board, setBoard] = useState<InkBoard | null>(null);
  const [state, setState] = useState(START);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');
  const [hint, setHint] = useState(true);
  const [fresh, setFresh] = useState(false); // 道具を選んだところ（使い始めるまで、使い方を出しておく）
  const files = useRef<HTMLInputElement>(null);
  const using = canEdit ? chosen : 'hand', tip = fresh && !picked ? TIPS[using] : undefined;

  const attach = useCallback((root: HTMLDivElement | null) => {
    if (!root) return;
    const made = createInkBoard(root, {
      onState: setState,
      onStroke: (s) => { setHint(false); setFresh(false); if (s.t === 's') setUsing('pen'); }, // 印は1回押したらペンに戻る
      onPick: (p) => { setPicked(p); if (p) setFresh(false); },
    }, canEdit ? optionsSide : undefined);
    setBoard(made);
    return () => { made.destroy(); setBoard(null); setPicked(null); };
  }, [canEdit]);

  useEffect(() => {
    if (!board) return;
    let alive = true, mine: Paper | null = null;
    open().then((o) => {
      if (!alive) { o.paper.close(); return; }
      mine = o.paper;
      board.load(o.paper, o.strokes, o.changed);
      setPaper(o.paper);
      setSavedAt(o.savedAt);
    }, (e) => { if (alive) setError(e instanceof Error ? e.message : `${e}`); });
    return () => { alive = false; mine?.close(); };
  }, [board, open]);

  const tool = useMemo(() => toolOf(using, pens), [using, pens]);
  useEffect(() => { board?.setTool(tool); }, [board, tool]);
  useEffect(() => { board?.setFinger(finger && canEdit); }, [board, finger, canEdit]);
  useEffect(() => { board?.setRuler(ruler); }, [board, ruler]);

  /** 写真を小さくして送り、見えている所の真ん中に置く */
  async function addPhotos(list: File[]) {
    if (!board || !paper || busy || !list.length) return;
    const sent: Photo[] = [];
    let wrong = '';
    for (const file of list) { // 大きな写真を一度に開くとiPadのメモリが足りなくなるので、1枚ずつ
      setBusy(`写真を入れています…${list.length > 1 ? `（${sent.length + 1} / ${list.length}枚）` : ''}`);
      try { sent.push(await sendPhoto(file)); } catch (e) { wrong = e instanceof Error ? e.message : `${e}`; }
    }
    setBusy('');
    if (sent.length) {
      board.addPhotos(sent);
      setUsing('lasso');
    }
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

  useEffect(() => {
    if (!state.dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault(); // 保存前に画面を閉じようとしたら、ブラウザに確かめてもらう
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [state.dirty]);

  async function keep() {
    if (!board || saving) return;
    const sent = board.strokes();
    setSaving(true);
    try {
      setSavedAt(await save(sent));
      board.saved(sent);
    } catch (e) {
      alert(e instanceof Error && !(e instanceof TypeError) ? e.message : '保存に失敗しました。通信環境を確認してください。');
    } finally {
      setSaving(false);
    }
  }

  async function output(kind: 'PDF' | '印刷') {
    if (!board || !paper || busy) return;
    const show = (page: number) => setBusy(`${kind}の準備をしています…${paper.pages.length > 1 ? `（${page} / ${paper.pages.length}ページ）` : ''}`);
    show(1);
    try {
      if (kind === 'PDF') await savePdf(paper, board.strokes(), file, margin, show);
      else await printPaper(paper, board.strokes(), title, printCss ?? null, show);
    } catch (e) {
      console.error(e);
      alert(`${kind}の準備ができませんでした。もう一度お試しください。`);
    } finally {
      setBusy('');
    }
  }

  function close() {
    if (board?.dirty() && !confirm('保存していない書き込みがあります。保存せずに戻りますか？')) return;
    onClose();
  }

  const pill = 'pointer-events-none absolute z-10 bg-gray-800/80 text-white rounded-full';
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`fixed inset-0 ${layer} bg-[#e5e9ef] flex flex-col`}
      style={{ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
    >
      <header className="flex-shrink-0 bg-white border-b border-gray-200 px-2 sm:px-3 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" onClick={close} className={BUTTON}><Icon name="chevron-left" size={16} /> 戻る</button>
        <div className={`flex-1 min-w-0 flex items-center gap-2 ${canEdit ? '2xl:flex-none 2xl:w-[230px]' : ''}`}>
          <span className={`font-bold text-sm text-gray-800 truncate ${extra ? 'hidden sm:block 2xl:hidden' : ''}`} title={title}>{title}</span>
          {badge && <span className="text-[11px] text-white px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0" style={{ background: 'var(--accent-blue)' }}>{badge}</span>}
          {extra?.(state.empty)}
        </div>
        {canEdit && (
          <div className="order-last basis-full 2xl:order-none 2xl:basis-0 2xl:flex-1 min-w-0">
            <PenTools
              using={using}
              pens={pens}
              stamp={stamp}
              ruler={ruler}
              onUse={(u, k) => { setUsing(u); setFresh(true); if (k && k !== pens.pen) setPens({ ...pens, pen: k }); }}
              onRuler={() => setRuler(!ruler)}
              onPhoto={() => files.current?.click()}
              undo={state.undo ? () => board?.undo() : null}
              redo={state.redo ? () => board?.redo() : null}
              zoom={state.zoom}
              onZoom={(f) => (f ? board?.zoomBy(f) : board?.fit())}
            />
          </div>
        )}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={keep}
              disabled={saving || !state.dirty}
              title={savedAt ? `最後に保存：${formatDateTimeJst(savedAt)}` : undefined}
              className={`inline-flex items-center justify-center gap-1 h-9 min-w-[72px] sm:min-w-[104px] px-2 sm:px-3 rounded-lg text-sm font-bold whitespace-nowrap ${state.dirty ? 'text-white' : 'text-gray-500 bg-gray-100'}`}
              style={state.dirty ? { background: 'var(--success)' } : undefined}
            >
              <Icon name={saving ? 'spinner' : 'check'} size={16} className={`hidden sm:block ${saving ? 'animate-spin' : ''}`} />
              {saving ? '保存中' : state.dirty || !savedAt ? '保存' : '保存済み'}
            </button>
          )}
          <button type="button" onClick={() => output('PDF')} disabled={!paper || !!busy} className={BUTTON} aria-label="PDFにする" title="書き込み入りのPDFにする"><Icon name="document" size={16} /><span className="hidden sm:inline">PDF</span></button>
          <button type="button" onClick={() => output('印刷')} disabled={!paper || !!busy} className={BUTTON} aria-label="印刷"><Icon name="printer" size={16} /><span className="hidden sm:inline">印刷</span></button>
        </div>
      </header>

      <div className="relative flex-1 min-h-0 flex flex-col">
        {canEdit && (
          <PenOptions
            using={using}
            pens={pens}
            onPens={setPens}
            items={picked?.items ?? null}
            onStyle={(change, picking) => board?.restyle((s) => styled(s, change), picking ? 'color' : undefined)}
            finger={finger}
            onFinger={setFinger}
            onClear={state.empty ? null : () => { if (confirm(clearAsk)) board?.clear(); }}
          />
        )}
        <div className="relative flex-1 min-h-0">
          <div ref={attach} data-ink className="absolute inset-0 overflow-hidden" />
          {canEdit && <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(Array.from(e.target.files ?? [])); e.target.value = ''; }} />}
          {board && picked && !picked.busy && !picked.typing && <InkMenu picked={picked} board={board} />}
          {!paper && (
            <div className="absolute inset-0 grid place-items-center text-sm px-6 text-center pointer-events-none">
              {error ? <span className="text-red-600">{error}</span> : <span className="text-gray-500 inline-flex items-center gap-2"><Icon name="spinner" size={22} className="animate-spin" /> 読み込み中…</span>}
            </div>
          )}
          {state.pages > 1 && <div className={`${pill} left-2 bottom-2 px-3 py-1 text-xs tabular-nums`}>{state.page} / {state.pages}ページ</div>}
          {busy ? (
            <div className={`${pill} left-1/2 -translate-x-1/2 bottom-4 px-4 py-2 text-sm whitespace-nowrap inline-flex items-center gap-2`}><Icon name="spinner" size={16} className="animate-spin" /> {busy}</div>
          ) : paper && canEdit && (tip || (hint && state.empty && !picked)) && (
            <div className={`${pill} left-1/2 -translate-x-1/2 bottom-12 px-4 py-2 text-xs text-center w-max max-w-[92%] !rounded-2xl leading-5 ${tip && plainTool(using) ? 'max-lg:hidden' : ''}`}>
              {tip || (
                <>
                  {note && <div>{note}</div>}
                  <div>{finger ? '指でもペンでも書けます。動かす・拡大は2本の指で' : 'ペンかマウスで書けます。指1本で動かす、2本で拡大'}</div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
