import { promises as fs } from 'fs';
import path from 'path';

// 伝票画像のローカル保存・配信。Supabase Storage の置き換え。
// 画像の保存先。既定は ./data/slips（.gitignore 済み）。Dockerでは IMAGE_DIR=/data/slips。
const IMAGE_DIR = process.env.IMAGE_DIR || path.join(process.cwd(), 'data', 'slips');

// 拡張子→Content-Type（upload/route.ts の既存表を流用。公開配信でのHTML/スクリプト混入を防ぐ）。
// DXF等の未知の拡張子は contentTypeOf の既定 application/octet-stream になり、ブラウザはダウンロードする。
const CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  glb: 'model/gltf-binary',
};

// ファイル名規則: order_/slip_/recv_/doc_/ink_/note_/mine_ で始まり、英数と . _ - のみ。
// doc_ は【ファイル】（物件別/共通のPDF・DXF・JPG等）用、ink_ は書き込みに貼った写真、
// note_<持ち主のID>_ は「ノート」に取り込んだPDF・写真、
// mine_<持ち主のID>_ は【ファイル】の「個人ファイル」（どちらも本人だけが見られる）。
const NAME_RE = /^(order_|slip_|recv_|doc_|ink_|note_|mine_)[A-Za-z0-9._-]+$/;

/** 本人だけが見られるファイル（ノートのPDF・写真、個人ファイル）か */
export const isPrivate = (filename: string) => /^(note|mine)_/.test(filename);
/** このファイルを、この人に見せてよいか。ノートと個人ファイルは持ち主だけ、ほかはログインしていれば誰でも */
export const mayOpen = (filename: string, userId: number) => !isPrivate(filename) || /^(?:note|mine)_(\d+)_/.exec(filename)?.[1] === String(userId);

/**
 * 画像ファイル名を検証する。規則に合えばそのまま返し、合わなければ null。
 * パストラバーサル（..）・スラッシュ・バックスラッシュ・空文字は拒否。
 */
export function safeName(name: string): string | null {
  if (!name) return null;
  if (name.includes('..')) return null;
  if (name.includes('/') || name.includes('\\')) return null;
  if (!NAME_RE.test(name)) return null;
  return name;
}

/** 配信URL（/slips/<filename>）を返す。DB保存用の相対パス。 */
export function publicPath(filename: string): string {
  return `/slips/${filename}`;
}

/** IMAGE_DIR 配下のファイルの絶対パス。別プロセス（資料の準備）に渡す用。不正名は null。 */
export function fsPath(filename: string): string | null {
  const name = safeName(filename);
  if (!name) return null;
  return path.join(IMAGE_DIR, name);
}

function contentTypeOf(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return CONTENT_TYPE[ext] ?? 'application/octet-stream';
}

/** 画像を IMAGE_DIR 配下に保存する。ディレクトリが無ければ作成。 */
export async function saveFile(filename: string, data: Buffer): Promise<void> {
  const name = safeName(filename);
  if (!name) throw new Error('不正なファイル名です');
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  await fs.writeFile(path.join(IMAGE_DIR, name), data);
}

/** 画像を読み出す。存在しなければ null。 */
export async function readFile(
  filename: string,
): Promise<{ buffer: Buffer; contentType: string; gzip: boolean } | null> {
  const name = safeName(filename);
  if (!name) return null;
  try {
    const buffer = await fs.readFile(path.join(IMAGE_DIR, name));
    return { buffer, contentType: contentTypeOf(name), gzip: name.endsWith('.cad') }; // 準備した図面は、縮めて置いてある
  } catch {
    return null;
  }
}

/** ファイルの版（サイズと更新時刻から作る）。差し替わったかどうかの判定用。存在しなければ null。 */
export async function fileVersion(filename: string): Promise<string | null> {
  const name = safeName(filename);
  if (!name) return null;
  try {
    const st = await fs.stat(path.join(IMAGE_DIR, name));
    return `${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}`;
  } catch {
    return null;
  }
}

/** ファイルの大きさ（byte）。存在しなければ null。 */
export async function fileSize(filename: string): Promise<number | null> {
  const name = safeName(filename);
  if (!name) return null;
  try { return (await fs.stat(path.join(IMAGE_DIR, name))).size; } catch { return null; }
}

/** IMAGE_DIR 配下のファイル名一覧。ディレクトリが無ければ空配列。 */
export async function listFiles(): Promise<string[]> {
  try {
    const entries = await fs.readdir(IMAGE_DIR, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

/** IMAGE_DIR 配下のファイル名とサイズ(byte)の一覧。容量確認・再圧縮ツール用。 */
export async function listFileStats(): Promise<{ name: string; size: number }[]> {
  try {
    const entries = await fs.readdir(IMAGE_DIR, { withFileTypes: true });
    const out: { name: string; size: number }[] = [];
    for (const e of entries) {
      if (!e.isFile()) continue;
      const st = await fs.stat(path.join(IMAGE_DIR, e.name));
      out.push({ name: e.name, size: st.size });
    }
    return out;
  } catch {
    return [];
  }
}

/** 画像を削除する。存在しなくてもエラーにしない。 */
export async function deleteFile(filename: string): Promise<void> {
  const name = safeName(filename);
  if (!name) return;
  try {
    await fs.unlink(path.join(IMAGE_DIR, name));
  } catch {
    // 既に無い場合などは無視
  }
}
