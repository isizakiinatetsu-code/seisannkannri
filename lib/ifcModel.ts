// IFCの表示用GLBに関する取り決め（純関数）。
//
// GLBのファイル名に変換方式の版を入れる。/slips は1年キャッシュ(immutable)なので、同じ名前で
// 作り直しても端末には古いモデルが残ってしまう。変換方式を変えたら版を上げれば、
// 登録済みのIFCも次に一覧が開かれたときに自動で作り直される。
// v3: 部材情報（タップで名前や寸法を出す）を追加
export const MODEL_VERSION = 'v3';

export interface IfcModelRow {
  kind: string;
  file_path: string;
  model_status: string | null;
  model_path: string | null;
}

/** 配信パス（/slips/doc_x.ifc）→ ファイル名（doc_x.ifc） */
export function fileNameOf(publicPath: string): string {
  return publicPath.split('/').pop() ?? '';
}

/** doc_x.ifc → doc_x.v3.glb */
export function glbNameFor(ifcName: string): string {
  return ifcName.replace(/\.ifc$/i, '') + `.${MODEL_VERSION}.glb`;
}

/** 現在の版のGLBがまだ無く、変換が必要か。 */
export function needsConversion(row: IfcModelRow): boolean {
  if (row.kind !== 'ifc') return false;
  return !(row.model_status === 'ready' && fileNameOf(row.model_path ?? '') === glbNameFor(fileNameOf(row.file_path)));
}

/** 資料を消すときに一緒に消すファイル名（本体と、変換済みGLB）。 */
export function filesOf(row: { kind: string; file_path: string; model_path: string | null }): string[] {
  const own = fileNameOf(row.file_path);
  const names = [own, fileNameOf(row.model_path ?? '')];
  if (row.kind === 'ifc') names.push(glbNameFor(own));
  return [...new Set(names.filter(Boolean))];
}
