import type { Ledger, LedgerRow } from './ledger.ts';
import { column, type PartTable, type Product } from './ifcParts.ts';

// 出来高：製作台帳とIFCの製品を、製品符号で突き合わせる（純関数）。

/** 全角・半角、空白、ハイフンの書き方の違いを揃える */
export const markKey = (s: string | number | undefined) => String(s ?? '').normalize('NFKC').replace(/\s/g, '').replace(/[‐‑‒–—―−]/g, '-');

const PRODUCT = new Set(['柱', '大梁', '小梁', '梁', '間柱', '軽量', '胴縁', '母屋', 'ブレス', 'ブレース', '方杖']);

/**
 * 台帳の1行が何を表すか。
 * done: 製品が仕上がった / rework: 仕上がった製品か保留だった製品に、後から手を入れた（これも仕上がり）
 * held: 保留が残っている / part: 部品や途中の工程（サイコロ・仕口・BK・大組など）
 */
export function stageOf(r: Pick<LedgerRow, 'dept' | 'work' | 'note'>): 'done' | 'rework' | 'held' | 'part' {
  const [, base, how = ''] = /^([^(]*)(?:\((.*)\))?$/.exec(r.work.normalize('NFKC').replace(/\s/g, '')) ?? [];
  if (!PRODUCT.has(base) || r.dept === '一次加工') return 'part';
  if (how.includes('保留') || r.note.includes('保留')) return 'held';
  return how === '改造' ? 'rework' : how === '' || how === '仕上げ' ? 'done' : 'part';
}

interface Tally { mark: string; work: string; made: number; held: number; date: string }
/** 符号ごとの台数。改造は同じ製品をもう一度書いた行なので、足さずに多いほうを採る */
function tally(rows: LedgerRow[]): Map<string, Tally> {
  const all = new Map<string, Tally & { done: number; rework: number }>();
  for (const r of rows) {
    const stage = stageOf(r);
    if (stage === 'part') continue;
    const key = markKey(r.mark);
    let t = all.get(key);
    if (!t) all.set(key, t = { mark: r.mark, work: r.work, made: 0, held: 0, date: '', done: 0, rework: 0 });
    t[stage] += r.n;
    t.made = Math.max(t.done, t.rework);
    if (stage !== 'held' && r.d > t.date) t.date = r.d;
  }
  return all;
}

/** 製品の符号。製品に符号が無ければ（小梁・ブレースなど）、いちばん長い主材の符号 */
export function marksOf(t: PartTable, ps: Product[]): string[] {
  const [name, length, type, cls] = ['@name', 'Data_Length', 'Data_ComponentType', '@class'].map((k) => column(t, k));
  return ps.map(({ lo, hi }) => {
    const own = markKey(name(lo));
    if (own || lo === hi) return own;
    let best = '', long = -1;
    for (let i = lo + 1; i <= hi; i++) {
      const n = Number(length(i) ?? 0), mark = markKey(name(i));
      if (mark && n > long && cls(i) !== 'IFCPLATE' && cls(i) !== 'IFCMECHANICALFASTENER' && type(i) !== undefined) { best = mark; long = n; }
    }
    return best;
  });
}

export interface Progress {
  /** 製品の先頭の番号（Product.lo）→ 状態。載っていないものは未製作 */
  status: Map<number, { state: 'done' | 'held'; date: string }>;
  /** 仕上がっているのに、IFCに無い符号。n は台数 */
  missing: { mark: string; work: string; n: number }[];
  /** IFCの台数より多く作られている符号 */
  over: { mark: string; made: number; inIfc: number }[];
  /** 製品として数えなかった行（製作内容と行数） */
  parts: [string, number][];
}

/** 台数は、同じ符号の中で番号の若い順に割り当てる（台帳からは、どの1台かまでは分からない） */
export function matchProgress(ps: Product[], marks: string[], rows: LedgerRow[]): Progress {
  const byMark = new Map<string, number[]>();
  ps.forEach((p, i) => { if (p.kind && marks[i]) { const a = byMark.get(marks[i]); if (a) a.push(p.lo); else byMark.set(marks[i], [p.lo]); } });
  const out: Progress = { status: new Map(), missing: [], over: [], parts: [] };
  for (const [key, { mark, work, made, held, date }] of tally(rows)) {
    const los = byMark.get(key);
    if (!los) { if (made) out.missing.push({ mark, work, n: made }); continue; }
    if (made > los.length) out.over.push({ mark, made, inIfc: los.length });
    // 保留の行があっても、その後に仕上がっていれば（同じ台数なら）保留は残っていない
    los.forEach((lo, i) => { if (i < made) out.status.set(lo, { state: 'done', date }); else if (i < held) out.status.set(lo, { state: 'held', date: '' }); });
  }
  const parts = new Map<string, number>();
  for (const r of rows) if (stageOf(r) === 'part') { const k = r.work || '（製作内容なし）'; parts.set(k, (parts.get(k) ?? 0) + 1); }
  out.parts = [...parts].sort((a, b) => b[1] - a[1]);
  return out;
}

/** 着色する部材（番号順に 1=製作済み） */
export function doneParts(size: number, ps: Product[], { status }: Progress): Uint8Array {
  const v = new Uint8Array(size);
  for (const p of ps) if (status.get(p.lo)?.state === 'done') v.fill(1, p.lo, p.hi + 1);
  return v;
}

/**
 * 台帳のどの物件がこのIFCかを、符号の一致で決める（「AB HOTEL」と「エービーホテル」のように名前は合わないため）。
 * 「1-1B」のような短い符号は別の物件にもあるので、3つ以上・3割以上が合うものに限る。
 */
export function pickLedger(ledger: Ledger, marks: string[]): string | null {
  const have = new Set(marks.filter(Boolean));
  let best: string | null = null, most = 2;
  for (const [name, rows] of Object.entries(ledger)) {
    const keys = [...tally(rows).keys()], hit = keys.filter((k) => have.has(k)).length;
    if (hit > most && hit >= keys.length * 0.3) { best = name; most = hit; }
  }
  return best;
}
