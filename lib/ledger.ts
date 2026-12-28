import { strFromU8, unzipSync } from 'fflate';

// 製作台帳（Excel）を読む。1行が「いつ・どの物件の・何を・何台作ったか」で、全物件が1枚に入っている。
// 列は位置ではなく見出しの名前で探すので、列を足したり並べ替えたりしても読める。

/** 台帳の1行。d: 製作日(YYYY-MM-DD) / dept: 部門 / work: 製作内容 / mark: 製品符号 / note: 部材（「保留」もここに書かれる） / n: 製作数 */
export interface LedgerRow { d: string; dept: string; work: string; mark: string; note: string; n: number }
/** 物件名 → その物件の行 */
export type Ledger = Record<string, LedgerRow[]>;
/** 利用者にそのまま見せてよい理由 */
export class LedgerError extends Error {}

const NEED = ['物件名', '製作内容', '製品符号'] as const;
const MAX_XML = 200 * 1024 * 1024; // 展開後の大きさの上限（壊れた・悪意のあるファイルで止まらないように）

const unescape = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|amp|quot|apos));/gi, (_, dec, hex, name) =>
  (name ? ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
/** <t> の中身をつなぐ。ふりがな（<rPh>）は除く */
const textOf = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('');
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

/** 1枚のシートを、行ごとの {列名(A,B…): 値} にする */
function* rowsOf(xml: string, shared: string[]): Generator<Record<string, string>> {
  for (const row of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: Record<string, string> = {};
    for (const [, tag, body = ''] of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const type = attr(tag, 't'), v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
      const value = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? textOf(body) : type === 'e' ? '' : unescape(v);
      if (value.trim()) cells[attr(tag, 'r').replace(/\d+$/, '')] = value.trim();
    }
    yield cells;
  }
}

/** Excelの日付（1900年からの日数）か、書かれた日付を YYYY-MM-DD にする。読めなければ空 */
function dateOf(v: string): string {
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v) > 20000 && Number(v) < 90000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 864e5).toISOString().slice(0, 10) : '';
  const m = /^(\d{4})[/.\-年](\d{1,2})[/.\-月](\d{1,2})/.exec(v);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

export function parseLedger(bytes: Uint8Array): Ledger {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => {
      if (!/^xl\/(sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name)) return false;
      if (f.originalSize > MAX_XML) throw new LedgerError('Excelが大きすぎます');
      return true;
    } });
  } catch (e) {
    if (e instanceof LedgerError) throw e;
    throw new LedgerError('Excelとして読めませんでした。パスワードが付いていないか、.xlsx 形式かを確認してください');
  }
  const strings = files['xl/sharedStrings.xml'];
  const shared = strings ? [...strFromU8(strings).matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? '')) : [];

  for (const name of Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort()) {
    const out: Ledger = Object.create(null);
    let col: Record<string, string> | null = null, seen = 0;
    for (const cells of rowsOf(strFromU8(files[name]), shared)) {
      if (!col) {
        const at = Object.fromEntries(Object.entries(cells).map(([c, v]) => [v.replace(/\s/g, ''), c]));
        if (NEED.every((h) => at[h])) col = at;
        else if (++seen >= 20) break; // 見出しは上のほうにある
        continue;
      }
      const get = (h: string) => (col![h] && cells[col![h]]) || '';
      const project = get('物件名'), mark = get('製品符号');
      if (!project || !mark) continue;
      const n = get('製作数');
      (out[project] ??= []).push({ d: dateOf(get('製作日')), dept: get('部門'), work: get('製作内容'), mark, note: get('部材'), n: n === '' ? 1 : Math.max(0, Math.floor(Number(n)) || 0) });
    }
    if (col && Object.keys(out).length) return { ...out };
  }
  throw new LedgerError(`「${NEED.join('」「')}」の見出しがあるシートが見つかりませんでした`);
}
