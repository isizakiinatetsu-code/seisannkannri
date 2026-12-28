// 重い資料を、開く前にサーバーで「すぐ開ける形」に準備しておく仕組みの取り決め（純関数）。
//   IFC → 軽くした3Dモデル(.glb)   DXF → 原本の数字をそのまま並べた図面(.cad)
//
// 準備したファイルの名前には、作り方の版を入れる。作り方を変えたら版を上げれば、登録済みのものも
// 次に一覧が開かれたときに自動で作り直され、端末に残っている古い写しと取り違えることもない。
const MADE = {
  ifc: { version: 'v5', ext: 'glb' }, // v3: 部材情報（タップで名前や寸法を出す） / v4: 通り芯 / v5: 階の高さ
  dxf: { version: 'd1', ext: 'cad' },
} as const;
export type PreparedKind = keyof typeof MADE;
const isPrepared = (kind: string): kind is PreparedKind => Object.hasOwn(MADE, kind);

export interface PreparedRow {
  kind: string;
  file_path: string;
  model_status: string | null;
  model_path: string | null;
}

/** 配信パス（/slips/doc_x.ifc）→ ファイル名（doc_x.ifc） */
export function fileNameOf(publicPath: string): string {
  return publicPath.split('/').pop() ?? '';
}

/** doc_x.ifc → doc_x.v5.glb、doc_x.dxf → doc_x.d1.cad。準備の要らない種類は null。 */
export function preparedName(kind: string, fileName: string): string | null {
  if (!isPrepared(kind)) return null;
  const { version, ext } = MADE[kind];
  return `${fileName.replace(/\.\w+$/, '')}.${version}.${ext}`;
}

/** 準備したファイルが現在の版か（古ければ、サーバーで作り直している最中のことがある）。 */
export const isCurrent = (path: string): boolean => Object.values(MADE).some((m) => path.endsWith(`.${m.version}.${m.ext}`));

/** 現在の版がまだ無く、準備が必要か。 */
export function needsPreparing(row: PreparedRow): row is PreparedRow & { kind: PreparedKind } {
  if (!isPrepared(row.kind)) return false;
  return !(row.model_status === 'ready' && fileNameOf(row.model_path ?? '') === preparedName(row.kind, fileNameOf(row.file_path)));
}

/** /api/documents/[id]/status の応答 */
export interface PreparedStatus {
  model_status?: string | null;
  model_path?: string | null;
  progress?: number; // 準備中・順番待ちのときだけ入る
  waiting?: number;
}

export type RebuildState =
  | { kind: 'running'; progress: number; waiting: number }
  | { kind: 'ready'; path: string }
  | { kind: 'stopped' };

/** 旧版のモデル(currentUrl)を開いている間に、サーバーでの作り直しがどうなっているか。 */
export function rebuildState(currentUrl: string, s: PreparedStatus): RebuildState {
  if (s.model_status === 'ready' && s.model_path && s.model_path !== currentUrl) return { kind: 'ready', path: s.model_path };
  if (s.progress !== undefined) return { kind: 'running', progress: s.progress, waiting: s.waiting ?? 0 };
  return { kind: 'stopped' };
}

/** 資料を消すときに一緒に消すファイル名（本体と、準備したファイル）。 */
export function filesOf(row: { kind: string; file_path: string; model_path: string | null }): string[] {
  const own = fileNameOf(row.file_path);
  return [...new Set([own, fileNameOf(row.model_path ?? ''), preparedName(row.kind, own) ?? ''].filter(Boolean))];
}
