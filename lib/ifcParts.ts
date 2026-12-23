// IFCの部材情報を、画面に出す形へ整える（純関数）。
// 元の表は変換時に scripts/ifc-to-glb.cjs がGLBへ入れる。ここでは見せ方だけを決めるので、
// 項目名や並びを変えてもGLBの作り直しは要らない。

/**
 * s: 文字・数値の一覧。
 * p: 部材ごとの行 [製品の番号(無ければ-1), 項目名の番号, 値の番号, 項目名の番号, 値の番号, …]。
 *    行の位置が部材の番号（頂点の _PART と同じ）で、同じ製品の部材は連続している。
 */
export interface PartTable { s: (string | number)[]; p: number[][] }
export interface PartInfo { title: string; sections: { title: string; rows: [string, string][] }[] }

type Props = Map<string, string | number>;

function propsOf(t: PartTable, i: number): Props {
  const row = t.p[i] ?? [];
  const m: Props = new Map();
  for (let k = 1; k + 1 < row.length; k += 2) m.set(String(t.s[row[k]]), t.s[row[k + 1]]);
  return m;
}

/** 同じ製品に属する部材の範囲 [最初, 最後]。製品に属さなければ自分だけ。 */
export function productRange(t: PartTable, i: number): [number, number] {
  const g = t.p[i]?.[0] ?? -1;
  if (g < 0) return [i, i];
  let lo = i, hi = i;
  while (lo > 0 && t.p[lo - 1][0] === g) lo--;
  while (hi + 1 < t.p.length && t.p[hi + 1][0] === g) hi++;
  return [lo, hi];
}

const CLASS_NAME: Record<string, string> = {
  IFCCOLUMN: '柱', IFCBEAM: '梁', IFCPLATE: '板', IFCMEMBER: '部材', IFCMECHANICALFASTENER: 'ボルト', IFCFASTENER: '接合部品',
  IFCDISCRETEACCESSORY: '付属金物', IFCELEMENTASSEMBLY: '製品', IFCSLAB: '床', IFCWALL: '壁', IFCWALLSTANDARDCASE: '壁',
  IFCFOOTING: '基礎', IFCPILE: '杭', IFCREINFORCINGBAR: '鉄筋', IFCSTAIR: '階段', IFCSTAIRFLIGHT: '階段', IFCRAILING: '手すり',
  IFCROOF: '屋根', IFCCOVERING: '仕上げ', IFCDOOR: 'ドア', IFCWINDOW: '窓',
};
// REAL4 が書き出す項目の日本語名。ここに無い項目は元の名前のまま出す。
const LABEL: Record<string, string> = { Data_Floor: '階', Data_Stanza: '節', Data_Area: '工区', Data_Paint: '塗装' };
// 専用の行で出すので、「場所・製作」には並べない項目
const SHOWN = new Set(['Data_ComponentType', 'Data_Length', 'Data_Width', 'Data_Height', '製品符号']);

const num = (v: string | number) => (typeof v === 'number' ? Number(v.toFixed(1)).toLocaleString('ja-JP') : v);
const text = (v: string | number | undefined) => (v === undefined ? '' : String(v).trim());

export function describePart(t: PartTable, i: number): PartInfo {
  const own = propsOf(t, i);
  const g = t.p[i]?.[0] ?? -1;
  const product = g >= 0 ? propsOf(t, g) : null;
  const cls = text(own.get('@class'));
  const name = text(own.get('@name')), desc = text(own.get('@desc'));

  const part: [string, string][] = [];
  if (name && name !== desc && !/^BoltID=/.test(name)) part.push(['符号', name]);
  if (desc) part.push([own.has('Data_ComponentType') ? '断面' : '説明', desc]);
  if (text(own.get('@mat'))) part.push(['材質', text(own.get('@mat'))]);
  const len = own.get('Data_Length'), w = own.get('Data_Width'), h = own.get('Data_Height');
  if (len !== undefined) part.push(['長さ', `${num(len)} mm`]);
  if (w !== undefined && h !== undefined) part.push(['大きさ', `${num(w)} × ${num(h)} mm`]);

  const prod: [string, string][] = [];
  const mark = text(product?.get('@name')) || text(own.get('製品符号'));
  if (mark && mark !== '-') prod.push(['製品符号', mark]);
  const plen = product?.get('Data_Length');
  if (plen !== undefined) prod.push(['製品の長さ', `${num(plen)} mm`]);

  // 部材に無い項目（ボルトなど）は製品のものを使う。ただし「製作状況」のような製品側の集計値は混ぜない
  const place: [string, string][] = [];
  const rest: Props = new Map([...own].filter(([k]) => !k.startsWith('@')));
  for (const k of Object.keys(LABEL)) if (!rest.has(k) && product?.has(k)) rest.set(k, product.get(k)!);
  const order = [...Object.keys(LABEL).filter((k) => rest.has(k)), ...[...rest.keys()].filter((k) => !(k in LABEL))];
  for (const k of order) {
    const v = text(num(rest.get(k)!));
    if (!SHOWN.has(k) && v && v !== '-') place.push([LABEL[k] ?? k, v]);
  }

  return {
    title: text(own.get('Data_ComponentType')) || text(own.get('@type')) || CLASS_NAME[cls] || '部材',
    sections: [
      { title: '部材', rows: part },
      { title: '製品', rows: prod },
      { title: '場所・製作', rows: place },
    ].filter((x) => x.rows.length > 0),
  };
}
