import type { Stroke } from './ink.ts';
import type { InkBoard } from './inkBoard.ts';
import { align, unsaved, type Held, type NewPage, type PageRow } from './note.ts';
import { notePaper } from './notePaper.ts';

// 開いている1冊のノート。書き込みの面（board）とサーバーの間に立って、
// 自動保存・別の端末の分の混ぜ込み・ページの追加や並べ替えを受け持つ。
// 「サーバーの今の形に合わせる」のは sync() 1か所だけ（開く・混ぜる・並べ替え、全部これ）。

export type NoteStatus = 'loading' | 'saved' | 'wait' | 'saving' | 'off' | 'gone';
export interface NoteState { status: NoteStatus; title: string; pages: PageRow[]; page: number; error: string }

export interface NoteHandle {
  state(): NoteState;
  subscribe(cb: (s: NoteState) => void): () => void;
  /** 書き込みが変わった（board の onInk から呼ぶ）。少し待ってから保存する */
  touched(): void;
  /** いま見ているページ（何番目か）。保存の控えと「このページの前に足す」に使う */
  setPage(i: number): void;
  goPage(i: number): void;
  addPages(before: number | null, pages: NewPage[], files?: File[]): Promise<void>;
  orderPages(ids: number[]): Promise<void>;
  removePage(id: number): Promise<void>;
  rename(title: string): Promise<void>;
  cover(dataUrl: string): void;
  /** いますぐ保存する（画面を離れる・閉じるとき） */
  flush(): Promise<void>;
  close(): Promise<void>;
}

const SOON = 1200, MOST = 10000;        // 自動保存：最後の書き込みから、遅くとも
const RETRY0 = 3000, RETRYX = 30000;    // 送れなかったときの、やり直しの間
const CHUNK = 40;                       // 書き込みを読むときの、一度に聞くページ数
const editorId = () => Math.random().toString(36).slice(2, 10);

export function openNote(id: number, board: InkBoard, net: typeof fetch = fetch): NoteHandle {
  const me = editorId();
  const url = `/api/notebooks/${id}`;
  type Timer = ReturnType<typeof setTimeout> | 0;
  let held: Held[] = [], dead = false, page = 0, retry = RETRY0;
  let soon: Timer = 0, most: Timer = 0, saving = false, pending = false;
  let st: NoteState = { status: 'loading', title: '', pages: [], page: 0, error: '' };
  const subs = new Set<(s: NoteState) => void>();
  const set = (p: Partial<NoteState>) => { st = { ...st, ...p }; for (const cb of subs) cb(st); };
  const rows = () => held.map((h) => h.row);

  async function readInk(ids: number[]): Promise<Map<number, Stroke[]>> {
    const out = new Map<number, Stroke[]>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const r = await net(`${url}/pages?ids=${part.join(',')}`);
      if (!r.ok) throw new Error('ink');
      const { pages } = (await r.json()) as { pages: { id: number; rev: number; strokes: Stroke[] }[] };
      for (const p of pages) out.set(p.id, p.strokes);
    }
    return out;
  }

  /** サーバーの今の形に合わせる。open・別端末の混ぜ込み・ページ操作のあと、全部これを通る */
  async function sync(first = false): Promise<void> {
    try {
      const r = await net(url);
      if (r.status === 401) return set({ status: 'off', error: 'ログインが必要です' });
      if (r.status === 404) return set({ status: 'gone' });
      if (!r.ok) throw new Error('get');
      const { title, pages } = (await r.json()) as { title: string; pages: PageRow[] };
      // 版が、自分の知っているのと違うページだけ、書き込みを読み直す
      const need = pages.filter((p) => { const h = held.find((x) => x.row.id === p.id); return !h || h.row.rev !== p.rev; }).map((p) => p.id);
      const ink = await readInk(need);
      if (dead) return;
      if (board.busy()) { setTimeout(() => void sync(first), 300); return; } // 書いている最中は待つ
      const now = first ? [] : board.peek();
      const a = align(held, pages, ink, now);
      const paper = notePaper(pages);
      if (first) board.load(paper, a.held.flatMap((h) => h.saved), false, Math.min(page, pages.length - 1));
      else board.swap(paper, a.again, { from: a.from });
      held = a.held;
      // 見ていたページが並べ替え・ページ削除で動いたら、その新しい位置に合わせる（盤面は from で追従済み）
      const moved = first ? -1 : a.from.indexOf(page);
      page = moved >= 0 ? moved : Math.min(page, pages.length - 1);
      set({ status: board.dirty() ? 'wait' : 'saved', title, pages: rows(), page });
      if (board.dirty()) schedule();
    } catch {
      if (dead) return;
      set({ status: 'off', error: st.title ? '' : '開けませんでした' });
      if (first) { setTimeout(() => void sync(true), retry); retry = Math.min(RETRYX, retry * 2); }
    }
  }

  function schedule() {
    if (dead || st.status === 'gone') return;
    if (st.status !== 'saving') set({ status: 'wait' });
    clearTimeout(soon);
    soon = setTimeout(() => void save(), SOON);
    if (!most) most = setTimeout(() => void save(), MOST);
  }
  function touched() { schedule(); }

  async function save(): Promise<void> {
    clearTimeout(soon); clearTimeout(most); soon = most = 0;
    if (dead || st.status === 'gone') return;
    if (saving) { pending = true; return; }
    const now = board.peek();
    const changed = unsaved(held, now);
    if (!changed.length) { board.saved(now); set({ status: 'saved' }); return; }
    saving = true;
    set({ status: 'saving' });
    try {
      const r = await net(`${url}/pages`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editor: me, pages: changed.map((c) => ({ id: c.row.id, rev: c.row.rev, strokes: c.strokes })) }),
      });
      saving = false;
      if (r.status === 401) return set({ status: 'off', error: 'ログインが必要です' });
      if (r.status === 404) return set({ status: 'gone' });
      if (!r.ok) throw new Error('put');
      const { saved } = (await r.json()) as { saved: { id: number; rev: number }[] };
      const ok = new Map(saved.map((s) => [s.id, s.rev]));
      let conflict = false;
      for (const c of changed) {
        const rev = ok.get(c.row.id), h = held.find((x) => x.row.id === c.row.id);
        if (rev != null && h) { h.saved = c.list; h.row.rev = rev; } else conflict = true;
      }
      board.saved(now); // now がまだ画面の書き込みなら、未保存の印が消える
      retry = RETRY0;
      if (conflict) return void sync();
      if (pending || board.dirty()) { pending = false; schedule(); } else set({ status: 'saved' });
    } catch {
      saving = false;
      if (!dead) { set({ status: 'off', error: '' }); soon = setTimeout(() => void save(), retry); retry = Math.min(RETRYX, retry * 2); }
    }
  }

  /** ページ操作は、その場でサーバーに頼み、返ってきた並びに画面を合わせる */
  async function act(run: () => Promise<Response>): Promise<void> {
    await save(); // 先に、書いた分を保存しておく
    try {
      const r = await run();
      if (r.status === 401) return set({ status: 'off', error: 'ログインが必要です' });
      if (r.status === 404) return set({ status: 'gone' });
      if (!r.ok) throw new Error('act');
      await sync();
    } catch { if (!dead) set({ status: 'off', error: 'うまくいきませんでした' }); }
  }

  let coverTimer: Timer = 0, coverData = '';
  const handle: NoteHandle = {
    state: () => st,
    subscribe(cb) { subs.add(cb); return () => subs.delete(cb); },
    touched,
    setPage(i) { page = i; if (st.page !== i) set({ page: i }); },
    goPage(i) { page = i; board.goPage(i); set({ page: i }); },
    addPages(before, pages, files = []) {
      return act(() => {
        const body = new FormData();
        if (before != null) body.set('before', String(before));
        body.set('pages', JSON.stringify(pages));
        for (const f of files) body.append('file', f);
        return net(`${url}/pages`, { method: 'POST', body });
      });
    },
    orderPages(ids) { return act(() => net(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order: ids }) })); },
    removePage(pid) { return act(() => net(`${url}/pages?id=${pid}`, { method: 'DELETE' })); },
    async rename(title) {
      const r = await net(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
      if (r.ok) set({ title });
    },
    cover(dataUrl) {
      coverData = dataUrl;
      clearTimeout(coverTimer);
      coverTimer = setTimeout(() => void net(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cover: coverData }) }).catch(() => {}), 2000);
    },
    async flush() { clearTimeout(soon); clearTimeout(most); soon = most = 0; await save(); },
    async close() { dead = true; clearTimeout(soon); clearTimeout(most); clearTimeout(coverTimer); await save().catch(() => {}); subs.clear(); },
  };
  void sync(true); // 読み込み開始
  return handle;
}
