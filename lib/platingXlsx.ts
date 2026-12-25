// xlsx（中身はzip＋XML）を軽量に読む純ロジック。解凍は呼び出し側（fflate）が済ませ、
// ここには sharedStrings.xml と worksheet XML の「文字列」を渡す。書式(styles.xml)は見ない
// ——日付列は位置で分かるので、数値シリアルを呼び出し側が日付へ変換する。

export type Cell = string | number | null;

// XMLの実体参照を戻す。&amp; は最後（二重変換を避ける）。
function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&amp;/g, '&');
}

/** 列名 'A' 'E' 'AA' → 0始まりの番号。 */
export function colToIndex(col: string): number {
  let n = 0;
  for (let i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
  return n - 1;
}

function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return null;
  return { col: colToIndex(m[1]), row: parseInt(m[2], 10) - 1 };
}

/** Excelのシリアル値 → 'YYYY-MM-DD'（時刻は切り捨て）。1900方式が既定、date1904=true で1904方式。 */
export function excelSerialToYmd(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial <= 0) return null;
  // 1900方式は基点を1899-12-30にすると、Excelの「1900/2/29」バグ込みで最近の日付が正しく出る。
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + Math.floor(serial) * 86400000);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

/** sharedStrings.xml → 文字列の配列（<si> ごとに1つ。<r> ランは連結）。 */
export function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    let text = '';
    const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let t: RegExpExecArray | null;
    while ((t = tRe.exec(m[1]))) text += t[1];
    out.push(unescapeXml(text));
  }
  return out;
}

/** worksheet XML → 2次元グリッド（行×列）。shared は parseSharedStrings の結果。 */
export function parseSheetGrid(sheetXml: string, shared: string[]): Cell[][] {
  const grid: Cell[][] = [];
  const rowRe = /<row([^>]*)>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(sheetXml))) {
    const rNum = /\br="(\d+)"/.exec(rm[1]);
    const rowIdx = rNum ? parseInt(rNum[1], 10) - 1 : grid.length;
    const cells: Cell[] = [];
    const cellRe = /<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[1];
      const body = cm[2] ?? '';
      const refM = /\br="([A-Z]+\d+)"/.exec(attrs);
      const ref = refM ? parseRef(refM[1]) : null;
      const col = ref ? ref.col : cells.length;
      const tM = /\bt="([^"]+)"/.exec(attrs);
      const type = tM ? tM[1] : '';
      let val: Cell = null;
      if (type === 's') {
        const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vM) val = shared[parseInt(vM[1], 10)] ?? null;
      } else if (type === 'inlineStr') {
        let text = '';
        const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
        let t: RegExpExecArray | null;
        while ((t = tRe.exec(body))) text += t[1];
        val = unescapeXml(text);
      } else if (type === 'str') {
        const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
        val = vM ? unescapeXml(vM[1]) : null;
      } else {
        // 数値・日付シリアル・真偽
        const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vM) {
          const num = Number(vM[1]);
          val = Number.isNaN(num) ? unescapeXml(vM[1]) : num;
        }
      }
      while (cells.length < col) cells.push(null);
      cells[col] = val;
    }
    while (grid.length < rowIdx) grid.push([]);
    grid[rowIdx] = cells;
  }
  return grid;
}

function decode(bytes?: Uint8Array): string {
  return bytes ? new TextDecoder().decode(bytes) : '';
}

export interface SheetRead { grid: Cell[][]; date1904: boolean }

/** 解凍済みxlsx（ファイル名→バイト）から、シート名でグリッドを取り出す。見つからなければ null。
 *  files は fflate の unzipSync の結果など。文字列化は TextDecoder（外部依存なし）。 */
export function readSheetGrid(files: Record<string, Uint8Array>, sheetName: string): SheetRead | null {
  const workbook = decode(files['xl/workbook.xml']);
  if (!workbook) return null;

  // workbook.xml：シート名 → r:id
  let rid: string | null = null;
  const sheetRe = /<sheet\b[^>]*\/>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbook))) {
    const tag = sm[0];
    const nameM = /\bname="([^"]*)"/.exec(tag);
    const ridM = /\br:id="([^"]*)"/.exec(tag);
    if (nameM && ridM && unescapeXml(nameM[1]) === sheetName) { rid = ridM[1]; break; }
  }
  if (!rid) return null;

  // workbook.xml.rels：r:id → ターゲットファイル
  const rels = decode(files['xl/_rels/workbook.xml.rels']);
  let target: string | null = null;
  const relRe = /<Relationship\b[^>]*\/>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(rels))) {
    if (new RegExp('\\bId="' + rid + '"').test(rm[0])) {
      target = /\bTarget="([^"]*)"/.exec(rm[0])?.[1] ?? null;
      break;
    }
  }
  if (!target) return null;
  // Target は "worksheets/sheet1.xml"（xl相対）か "/xl/..."（絶対）。
  target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');

  const sheetXml = decode(files[target]);
  if (!sheetXml) return null;
  const shared = files['xl/sharedStrings.xml'] ? parseSharedStrings(decode(files['xl/sharedStrings.xml'])) : [];
  const date1904 = /\bdate1904="(1|true)"/.test(workbook);
  return { grid: parseSheetGrid(sheetXml, shared), date1904 };
}
