// 図面と原本を照合した結果（lib/dxfCheck.ts）を、画面に出す言葉にする（純関数）。
import type { CadInfo } from './cadDrawing.ts';

const NAMES: Record<string, string> = {
  HATCH: 'ハッチング', MTEXT: '複数行の文字', DIMENSION: '寸法', LEADER: '引出線', MULTILEADER: '引出線', SPLINE: '自由曲線', MLINE: '複線',
  XLINE: '構築線', RAY: '構築線', TOLERANCE: '幾何公差', ACAD_TABLE: '表', INSERT: '部品（ブロック）', IMAGE: '画像', WIPEOUT: '目隠し', VIEWPORT: 'ビューポート',
  OLE2FRAME: '貼り付けた表・画像', REGION: '面', '3DFACE': '3Dの面', '3DSOLID': '3Dの立体', BODY: '3Dの立体',
};
const count = (n: number) => `${n.toLocaleString('ja-JP')}個`;
const list = (kinds: Record<string, number>) => Object.entries(kinds).map(([k, n]) => `${NAMES[k] ?? k} ${count(n)}`).join('、');

export interface CheckText { ok: boolean; title: string; rows: [name: string, text: string][] }

export function checkText({ check: c, blank }: CadInfo): CheckText | null {
  if (!c) return null;
  const lacks = Object.keys(c.missing).length > 0, ok = c.wrong === 0 && !lacks && c.figures > 0;
  const rows: CheckText['rows'] = [
    ['照合した図形', `${count(c.figures)}（数字 ${count(c.numbers)}）`],
    ['原本との違い', c.wrong ? `${count(c.wrong)}（最大 ${c.off}）` : c.off ? '0個（置き換えの計算の端数 0.0000001 未満）' : '0個（差 0）'],
    ['出せない図形', lacks ? list(c.missing) : 'なし'],
  ];
  if (Object.keys(c.loose).length) rows.push(['形を計算して描いた図形', list(c.loose)]);
  if (c.hidden) rows.push(['CADで非表示の図形', `${count(c.hidden)}（ここでも出していません）`]);
  if (c.paper) rows.push(['別の用紙の図形', `${count(c.paper)}（出していません）`]);
  if (blank) rows.push(['字体に無い文字', `「〓」で表示：${blank}`]);
  return { ok, title: ok ? (c.off ? '原本と一致' : '原本と差0') : c.figures ? '原本と違う所があります' : '図形がありません', rows };
}
