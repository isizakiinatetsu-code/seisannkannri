// 資料・IFCの一覧をパソコンのフォルダと同じ感覚で扱うための決まり（画面とサーバーの両方で使う）。

/** 名前に使えない文字（Windowsと同じ。パソコンに保存したときに困らないように） */
const BAD = /[\\/:*?"<>|\u0000-\u001f]/;

/** 拡張子（点を含む）。無ければ空。「.dxf」のように点で始まるだけの名前は、拡張子とみなさない */
export const extOf = (name: string): string => { const at = name.lastIndexOf('.'); return at > 0 ? name.slice(at) : ''; };

/** 長すぎるファイル名を詰める。拡張子は残す（無くなると、保存したときに開けなくなる） */
export function cutName(name: string, max = 200): string {
  if (name.length <= max) return name;
  const ext = extOf(name).slice(0, 20);
  return name.slice(0, max - ext.length) + ext;
}

/** 物件の付いていない資料を入れる「全物件共通」の、画面での名前と目印。物件名には使えない */
export const COMMON = '__common__', COMMON_LABEL = '全物件共通';
/** 自分だけに見える「個人ファイル」の、画面での名前と目印。どの人の【ファイル】にも最初からある。物件名には使えない */
export const PERSONAL = '__personal__', PERSONAL_LABEL = '個人ファイル';

/**
 * 入力された名前を確かめて整える。だめなら理由を返す。
 * file: ファイル（拡張子は変えられない。消したら元のものを付ける） / folder: フォルダ / project: 物件フォルダ（物件名なので「/」なども使える）
 */
export function checkName(input: string, kind: 'file' | 'folder' | 'project', before = ''): { name: string } | { error: string } {
  let name = input.trim();
  if (!name) return { error: '名前を入力してください' };
  if (kind !== 'project' && BAD.test(name)) return { error: '次の文字は使えません： \\ / : * ? " < > |' };
  if (name === '.' || name === '..' || (kind === 'project' && [COMMON, COMMON_LABEL, PERSONAL, PERSONAL_LABEL].includes(name))) return { error: 'この名前は使えません' };
  if (kind === 'file') {
    const ext = extOf(before);
    if (extOf(name).toLowerCase() !== ext.toLowerCase()) name += ext; // 種類が変わると開けなくなる
  }
  const max = { file: 200, folder: 60, project: 100 }[kind];
  if (name.length > max) return { error: `名前が長すぎます（${max}文字まで）` };
  return { name };
}

/** 「種類」の列 */
export const kindLabel = (name: string): string => { const ext = extOf(name).slice(1).toUpperCase(); return ext ? `${ext} ファイル` : 'ファイル'; };

/** 「サイズ」の列。1MB未満はKB（切り上げ）で出す */
export function sizeLabel(bytes: number | null | undefined): string {
  if (bytes == null) return '';
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024).toLocaleString('ja-JP')} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`;
}

/** クリックした後に選ばれているもの。Ctrl は1つずつ足し引き、Shift は最初に選んだ所（anchor）からそこまで */
export function pick(ids: readonly string[], selected: ReadonlySet<string>, anchor: string | null, id: string, { ctrl = false, shift = false } = {}): Set<string> {
  if (shift && anchor !== null && ids.includes(anchor)) {
    const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
    return new Set([...(ctrl ? selected : []), ...ids.slice(a, b + 1)]);
  }
  if (!ctrl) return new Set([id]);
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next;
}
